import { createRequire } from 'node:module';

const require = createRequire(`${process.cwd()}/package.json`);
const { Pool } = require('pg');
const approved = process.env.ZEN_KNOWLEDGE_M9_COMPAT_APPROVED === 'yes' && process.env.NODE_ENV === 'test';
const base = 'http://sathsec-zen-knowledge-it-m9-api:4000/api/v1';
const origin = 'https://zen.sath-holdings.com';
const token = 'synthetic-knowledge-m9-compat-session-token';
const csrf = 'synthetic-knowledge-m9-compat-csrf-token';
const expectedHost = 'sathsec-zen-knowledge-it-db';
const expectedDatabase = 'sathsec_zen_knowledge_it';
const expectedMarker = 'sathsec-zen-knowledge-integration-only';
if (!approved) throw new Error('Refusing M9 compatibility probes outside the approved isolated profile.');
const db = new URL(process.env.ZEN_KNOWLEDGE_IT_FIXTURE_URL ?? '');
if (db.hostname !== expectedHost || db.port !== '5432' || db.pathname !== `/${expectedDatabase}` || decodeURIComponent(db.username) !== 'sathsec_zen_knowledge_it_migrator') throw new Error('Refusing M9 compatibility check: isolated DB identity mismatch.');
const pool = new Pool({ connectionString: db.toString(), max: 2, connectionTimeoutMillis: 5000 });
pool.on('error', (error) => console.error(`Isolated M9 probe connection error (${error.code ?? 'unknown'}).`));
const cookie = `sathsec_zen_session=${token}; sathsec_zen_csrf=${csrf}`;

async function request(path, { auth = true, method = 'GET', headers = {} } = {}) {
  return fetch(`${base}${path}`, { method, headers: { ...(auth ? { Cookie: cookie } : {}), ...headers } });
}
async function retryHealth(path) {
  const deadline = Date.now() + 30_000;
  let latest = 'no response';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${base}/health/${path}`, { signal: AbortSignal.timeout(2000) });
      latest = String(response.status);
      if (response.status === 200) return response;
    } catch (error) { latest = error instanceof Error ? error.name : 'network error'; }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`M9 isolated ${path} readiness timed out (${latest}).`);
}

try {
  const identity = await pool.query(`SELECT current_database() AS database, shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=current_database()`);
  if (identity.rows[0]?.database !== expectedDatabase || identity.rows[0]?.marker !== expectedMarker) throw new Error('M9 probe database marker does not match the disposable target.');
  const before = await pool.query(`SELECT (SELECT count(*)::int FROM knowledge_articles) AS articles, (SELECT count(*)::int FROM knowledge_article_revisions) AS revisions, (SELECT count(*)::int FROM knowledge_attachments) AS attachments`);
  await retryHealth('live');
  await retryHealth('ready');
  const unauth = await request('/tasks', { auth: false });
  if (unauth.status !== 401) throw new Error(`M9 protected Task route returned ${unauth.status} without authentication.`);
  const checks = [
    ['/tasks', 'Task list'],
    ['/tasks/summary', 'Task summary'],
    ['/timetable/execution?date=2026-12-14', 'Timetable daily view'],
    ['/water?date=2026-12-14', 'Water daily summary'],
    ['/training/exercises?type=CALISTHENICS', 'Training exercise list'],
  ];
  for (const [path, label] of checks) {
    const response = await request(path, { headers: { Origin: origin } });
    if (response.status !== 200) throw new Error(`M9 ${label} route returned ${response.status}.`);
    if (!response.headers.get('cache-control')?.includes('no-store')) throw new Error(`M9 ${label} route omitted private no-store headers.`);
  }
  const rejectedOrigin = await request('/tasks', { method: 'POST', headers: { Origin: 'https://untrusted.invalid', 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' } });
  if (rejectedOrigin.status !== 403) throw new Error(`M9 unsafe request with an untrusted Origin returned ${rejectedOrigin.status}.`);
  const after = await pool.query(`SELECT (SELECT count(*)::int FROM knowledge_articles) AS articles, (SELECT count(*)::int FROM knowledge_article_revisions) AS revisions, (SELECT count(*)::int FROM knowledge_attachments) AS attachments`);
  if (JSON.stringify(before.rows[0]) !== JSON.stringify(after.rows[0])) throw new Error('M9 read-only compatibility probes changed Knowledge articles, revisions or attachments.');
  console.log('PASS: immutable M9 API liveness/readiness, synthetic cookie authentication, representative Task/Timetable/Water/Training reads, no-store, Origin rejection, and Knowledge row preservation.');
} finally {
  await pool.end();
}
