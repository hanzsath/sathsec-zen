import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { chmod, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { join } from 'node:path';
import type { PrismaClient } from '@prisma/client';
import type { Server } from 'node:http';
import { strToU8, unzipSync, zipSync } from 'fflate';

const expectedHost = 'sathsec-zen-knowledge-it-db';
const expectedDatabase = 'sathsec_zen_knowledge_it';
const expectedRole = 'sathsec_zen_knowledge_it_runtime';
const expectedMarker = 'sathsec-zen-knowledge-integration-only';
const approved = process.env.ZEN_KNOWLEDGE_IT_APPROVED === 'yes' && process.env.NODE_ENV === 'test';
function verifiedUrl(value: string, role: string) {
  const url = new URL(value);
  if (!approved || url.hostname !== expectedHost || url.port !== '5432' || url.pathname !== `/${expectedDatabase}` || decodeURIComponent(url.username) !== role) {
    throw new Error('Refusing Knowledge integration tests outside the exact isolated target.');
  }
  return url;
}
const runtimeUrl = verifiedUrl(process.env.DATABASE_URL ?? '', expectedRole);
const bootstrapUrl = verifiedUrl(process.env.ZEN_KNOWLEDGE_IT_BOOTSTRAP_URL ?? '', 'sathsec_zen_knowledge_it_bootstrap');
const fixtureUrl = verifiedUrl(process.env.ZEN_KNOWLEDGE_IT_FIXTURE_URL ?? '', 'sathsec_zen_knowledge_it_migrator');
const require = createRequire(`${process.cwd()}/package.json`);
const { Pool } = require('pg');
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const origin = 'http://localhost:5174';
function crc32(bytes: Uint8Array): number {
  let value = 0xffffffff;
  for (const byte of bytes) { value ^= byte; for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0); }
  return (value ^ 0xffffffff) >>> 0;
}
function pngChunk(name: string, data: Buffer): Buffer {
  const type = Buffer.from(name); const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4); checksum.writeUInt32BE(crc32(Buffer.concat([type, data])));
  return Buffer.concat([length, type, data, checksum]);
}
function makeLargeValidPng(): Buffer {
  const width = 1400; const height = 1000; const rowBytes = width * 3 + 1; const pixels = randomBytes(width * height * 3); const raster = Buffer.alloc(rowBytes * height);
  for (let row = 0; row < height; row += 1) pixels.copy(raster, row * rowBytes + 1, row * width * 3, (row + 1) * width * 3);
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), pngChunk('IHDR', header), pngChunk('IDAT', deflateSync(raster, { level: 0 })), pngChunk('IEND', Buffer.alloc(0))]);
}
let prisma: PrismaClient;
let runtimePool: InstanceType<typeof Pool>;
let bootstrapPool: InstanceType<typeof Pool>;
let fixturePool: InstanceType<typeof Pool>;
let server: Server;
let api = '';
let accountId = '';
let cookie = '';
let csrf = '';
let storage = '';
let otherAccountId = '';

async function createArticle(title: string, body = '') {
  const response = await post('/knowledge/articles', { title, markdownBody: body });
  expect(response.status, await response.clone().text()).toBe(201);
  return (await response.json() as { article: { id: string; updatedAt: string; markdownBody: string; title: string; tags: Array<{ tag: { name: string } }>; outgoingLinks: Array<{ id: string; targetArticleId: string | null }> } }).article;
}
function headers(unsafe = false): Record<string, string> {
  return { Cookie: cookie, ...(unsafe ? { Origin: origin, 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' } : {}) };
}
function post(path: string, body: unknown, unsafe = true) {
  return fetch(`${api}${path}`, { method: 'POST', headers: headers(unsafe), body: JSON.stringify(body) });
}
function patch(path: string, body: unknown) {
  return fetch(`${api}${path}`, { method: 'PATCH', headers: headers(true), body: JSON.stringify(body) });
}

beforeAll(async () => {
  if (!approved) throw new Error('Knowledge isolated database approval marker is missing.');
  process.env.LOG_LEVEL = 'error'; process.env.TRUSTED_ORIGINS = origin;
  storage = process.env.KNOWLEDGE_STORAGE_DIR ?? '';
  if (!storage) throw new Error('Isolated Knowledge attachment storage path is missing.');
  await mkdir(storage, { recursive: true, mode: 0o700 }); await chmodPrivate(storage);
  const db = await import('../../db/prisma.js'); prisma = db.prisma;
  await prisma.$connect();
  runtimePool = new Pool({ connectionString: runtimeUrl.toString(), max: 8, connectionTimeoutMillis: 5000 });
  bootstrapPool = new Pool({ connectionString: bootstrapUrl.toString(), max: 2, connectionTimeoutMillis: 5000 });
  fixturePool = new Pool({ connectionString: fixtureUrl.toString(), max: 2, connectionTimeoutMillis: 5000 });
  const identity = await runtimePool.query(`SELECT current_database() database, current_user role, shobj_description(oid, 'pg_database') marker,
    (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) superuser,
    has_database_privilege(current_user, current_database(), 'CREATE') db_create,
    has_schema_privilege(current_user, 'public', 'CREATE') schema_create,
    has_table_privilege(current_user, 'public._prisma_migrations', 'SELECT') migration_read,
    has_table_privilege(current_user, 'public.knowledge_article_revisions', 'INSERT') revision_insert,
    has_table_privilege(current_user, 'public.knowledge_article_revisions', 'UPDATE') revision_update,
    has_table_privilege(current_user, 'public.knowledge_article_revisions', 'DELETE') revision_delete,
    has_table_privilege(current_user, 'public.knowledge_attachments', 'DELETE') attachment_delete
    FROM pg_database WHERE datname=current_database()`);
  const row = identity.rows[0];
  if (!row || row.database !== expectedDatabase || row.role !== expectedRole || row.marker !== expectedMarker || row.superuser || row.db_create || row.schema_create || row.migration_read || !row.revision_insert || row.revision_update || row.revision_delete || row.attachment_delete) throw new Error('Runtime identity or Knowledge privilege boundary is invalid.');
  const catalog = await runtimePool.query(`SELECT
    (SELECT count(*)::int FROM pg_class table_row JOIN pg_namespace namespace_row ON namespace_row.oid=table_row.relnamespace WHERE namespace_row.nspname='public' AND table_row.relkind='r' AND table_row.relname IN ('knowledge_categories','knowledge_articles','knowledge_tags','knowledge_article_tags','knowledge_article_links','knowledge_article_revisions','knowledge_attachments')) AS table_count,
    (SELECT count(*)::int FROM pg_trigger trigger_row JOIN pg_class table_row ON table_row.oid=trigger_row.tgrelid JOIN pg_namespace namespace_row ON namespace_row.oid=table_row.relnamespace WHERE namespace_row.nspname='public' AND trigger_row.tgname IN ('knowledge_categories_tree_guard','knowledge_article_revisions_immutable') AND trigger_row.tgenabled='O' AND NOT trigger_row.tgisinternal) AS trigger_count,
    (SELECT count(*)::int FROM pg_indexes WHERE schemaname='public' AND indexname IN ('knowledge_articles_markdown_search_idx','knowledge_article_revisions_article_revision_key','knowledge_categories_account_name_key')) AS index_count,
    has_table_privilege(current_user,'public.knowledge_articles','SELECT') AS article_read,
    has_table_privilege(current_user,'public.knowledge_article_revisions','INSERT') AS revision_insert,
    has_table_privilege(current_user,'public.knowledge_article_revisions','UPDATE') AS revision_update,
    has_table_privilege(current_user,'public.knowledge_attachments','UPDATE') AS attachment_update,
    has_table_privilege(current_user,'public.knowledge_attachments','DELETE') AS attachment_delete,
    has_function_privilege(current_user,'public.knowledge_guard_revision_immutable()','EXECUTE') AS immutable_trigger_execute,
    pg_has_role(current_user,'sathsec_zen_knowledge_it_migrator','MEMBER') AS migrator_member`);
  const migrationState = catalog.rows[0];
  if (!migrationState || migrationState.table_count !== 7 || migrationState.trigger_count !== 2 || migrationState.index_count !== 3 || !migrationState.article_read || !migrationState.revision_insert || migrationState.revision_update || migrationState.attachment_update || migrationState.attachment_delete || !migrationState.immutable_trigger_execute || migrationState.migrator_member) throw new Error('Knowledge migration catalog or effective runtime privilege check failed.');
  const counts = await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint AS count FROM knowledge_articles`;
  if (Number(counts[0]?.count ?? 0) !== 0) throw new Error('Refusing integration test: Knowledge DB is not fresh and has synthetic/pre-existing article rows.');
  const marker = await bootstrapPool.query(`SELECT current_database() database, current_user role, shobj_description(oid, 'pg_database') marker FROM pg_database WHERE datname=current_database()`);
  if (marker.rows[0]?.database !== expectedDatabase || marker.rows[0]?.role !== 'sathsec_zen_knowledge_it_bootstrap' || marker.rows[0]?.marker !== expectedMarker) throw new Error('Bootstrap identity check failed.');
  accountId = randomUUID();
  const token = randomBytes(32).toString('base64url'); csrf = randomBytes(32).toString('base64url');
  const now = new Date();
  await bootstrapPool.query(`INSERT INTO accounts (id, singleton_key, username, display_name, password_hash, created_at, updated_at) VALUES ($1,1,'knowledge-it-owner','Synthetic Knowledge owner','not-a-login-credential',$2,$2)`, [accountId, now]);
  await bootstrapPool.query(`INSERT INTO app_settings (id, account_id, timezone, created_at, updated_at) VALUES ($1,$2,'Asia/Colombo',$3,$3)`, [randomUUID(), accountId, now]);
  await bootstrapPool.query(`INSERT INTO sessions (id, account_id, token_hash, csrf_token_hash, created_at, expires_at, absolute_expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [randomUUID(), accountId, sha256(token), sha256(csrf), now, new Date(now.getTime() + 86400000), new Date(now.getTime() + 604800000)]);
  cookie = `sathsec_zen_session=${token}; sathsec_zen_csrf=${csrf}`;
  otherAccountId = randomUUID();
  const { app } = await import('../../app.js');
  server = await new Promise<Server>((resolve) => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('Knowledge test API did not bind loopback.');
  api = `http://127.0.0.1:${address.port}/api/v1`;
}, 60_000);

async function chmodPrivate(path: string) { await chmod(path, 0o700); }

afterAll(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  if (prisma) await prisma.$disconnect();
  if (runtimePool) await runtimePool.end(); if (bootstrapPool) await bootstrapPool.end(); if (fixturePool) await fixturePool.end();
  if (storage) await rm(storage, { recursive: true, force: true });
});

describe('M14 isolated PostgreSQL API', () => {
  it('requires authentication and sends private no-store headers', async () => {
    const response = await fetch(`${api}/knowledge/articles`);
    expect(response.status, await response.clone().text()).toBe(401); expect(response.headers.get('cache-control')).toContain('no-store');
    expect((await fetch(`${api}/knowledge/articles`, { headers: { Cookie: cookie } })).status).toBe(200);
  });

  it('creates Unicode articles, tags and revisions; supports search, favorite and archive restore', async () => {
    const response = await post('/knowledge/articles', { title: 'සිංහල Colombo', markdownBody: 'මගේ සටහන — **hello**', tags: ['Travel', 'travel'] });
    expect(response.status).toBe(422); // duplicate normalized tags are rejected
    const article = await createArticle('සිංහල Colombo', 'මගේ සටහන — **hello**');
    const saved = await patch(`/knowledge/articles/${article.id}`, { expectedUpdatedAt: article.updatedAt, markdownBody: 'නව සටහන', tags: ['Travel'] });
    expect(saved.status).toBe(200);
    const revisionsResponse = await fetch(`${api}/knowledge/articles/${article.id}/revisions`, { headers: headers() });
    const revisions = (await revisionsResponse.json() as { revisions: Array<{ id: string; markdownBody: string; revision: number }> }).revisions;
    expect(revisions).toHaveLength(2); expect(revisions.some((item) => item.markdownBody === 'මගේ සටහන — **hello**')).toBe(true);
    const same = await patch(`/knowledge/articles/${article.id}`, { expectedUpdatedAt: (await saved.json() as { article: { updatedAt: string } }).article.updatedAt, markdownBody: 'නව සටහන', tags: ['Travel'] });
    expect(same.status).toBe(200);
    expect((await (await fetch(`${api}/knowledge/articles/${article.id}/revisions`, { headers: headers() })).json() as { revisions: unknown[] }).revisions).toHaveLength(2);
    const oldRevision = revisions.find((item) => item.revision === 1)!;
    const restored = await post(`/knowledge/articles/${article.id}/revisions/${oldRevision.id}/restore`, { expectedUpdatedAt: (await same.json() as { article: { updatedAt: string } }).article.updatedAt });
    expect(restored.status).toBe(200);
    const restoredArticle = (await restored.json() as { article: { markdownBody: string; updatedAt: string } }).article;
    expect(restoredArticle.markdownBody).toBe(oldRevision.markdownBody);
    const historyAfterRestore = (await fetch(`${api}/knowledge/articles/${article.id}/revisions`, { headers: headers() }).then((r) => r.json()) as { revisions: Array<{ revision: number; markdownBody: string }> }).revisions;
    expect(historyAfterRestore).toHaveLength(3); expect(historyAfterRestore.some((item) => item.markdownBody === 'නව සටහන')).toBe(true);
    const favorite = await post(`/knowledge/articles/${article.id}/favorite`, { expectedUpdatedAt: restoredArticle.updatedAt, isFavorite: true }); expect(favorite.status).toBe(200);
    const search = await fetch(`${api}/knowledge/articles?q=${encodeURIComponent('සිංහල')}`, { headers: headers() });
    expect((await search.json() as { articles: Array<{ id: string }> }).articles.map((item) => item.id)).toContain(article.id);
    const favArticle = (await favorite.json() as { article: { updatedAt: string } }).article;
    expect((await post(`/knowledge/articles/${article.id}/archive`, { expectedUpdatedAt: favArticle.updatedAt })).status).toBe(200);
    const archived = (await fetch(`${api}/knowledge/articles?archived=true`, { headers: headers() }).then((r) => r.json()) as { articles: Array<{ id: string }> }).articles;
    expect(archived.map((item) => item.id)).toContain(article.id);
    const articleDetail = (await fetch(`${api}/knowledge/articles/${article.id}`, { headers: headers() }).then((r) => r.json()) as { article: { updatedAt: string } }).article;
    expect((await post(`/knowledge/articles/${article.id}/restore`, { expectedUpdatedAt: articleDetail.updatedAt })).status).toBe(200);
  });

  it('rejects stale concurrent saves and preserves revisions', async () => {
    const article = await createArticle('Concurrent article', 'original');
    const results = await Promise.all([
      patch(`/knowledge/articles/${article.id}`, { expectedUpdatedAt: article.updatedAt, markdownBody: 'first' }),
      patch(`/knowledge/articles/${article.id}`, { expectedUpdatedAt: article.updatedAt, markdownBody: 'second' }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    const revisions = (await fetch(`${api}/knowledge/articles/${article.id}/revisions`, { headers: headers() }).then((r) => r.json()) as { revisions: Array<{ markdownBody: string }> }).revisions;
    expect(revisions).toHaveLength(2); expect(revisions.map((revision) => revision.markdownBody)).toContain('original');
  });

  it('creates nested categories, preserves article association on move and prevents hierarchy cycles', async () => {
    const rootResponse = await post('/knowledge/categories', { name: `Root-${randomUUID()}`, sortOrder: 0 }); expect(rootResponse.status).toBe(201);
    const root = (await rootResponse.json() as { category: { id: string; updatedAt: string } }).category;
    const childResponse = await post('/knowledge/categories', { name: `Child-${randomUUID()}`, parentId: root.id, sortOrder: 0 }); expect(childResponse.status).toBe(201);
    const child = (await childResponse.json() as { category: { id: string; updatedAt: string } }).category;
    const article = await createArticle('Categorized', '');
    const assign = await patch(`/knowledge/articles/${article.id}`, { expectedUpdatedAt: article.updatedAt, categoryId: child.id }); expect(assign.status).toBe(200);
    const cycle = await patch(`/knowledge/categories/${root.id}`, { expectedUpdatedAt: root.updatedAt, parentId: child.id }); expect(cycle.status).toBe(422);
    const databaseCycle = await fixturePool.query(`UPDATE knowledge_categories SET parent_id=$1 WHERE id=$2`, [child.id, root.id]).then(() => false, () => true);
    expect(databaseCycle).toBe(true);
    const left = (await (await post('/knowledge/categories', { name: `Left-${randomUUID()}`, sortOrder: 0 })).json() as { category: { id: string; updatedAt: string } }).category;
    const right = (await (await post('/knowledge/categories', { name: `Right-${randomUUID()}`, sortOrder: 0 })).json() as { category: { id: string; updatedAt: string } }).category;
    const competingMoves = await Promise.all([
      patch(`/knowledge/categories/${left.id}`, { expectedUpdatedAt: left.updatedAt, parentId: right.id }),
      patch(`/knowledge/categories/${right.id}`, { expectedUpdatedAt: right.updatedAt, parentId: left.id }),
    ]);
    expect(competingMoves.map((result) => result.status).sort()).toEqual([200, 422]);
    const cycleRows = await fixturePool.query(`SELECT count(*)::int AS count FROM knowledge_categories WHERE (id=$1 AND parent_id=$2) OR (id=$2 AND parent_id=$1)`, [left.id, right.id]);
    expect(cycleRows.rows[0].count).toBe(1);
    const stillAssigned = (await fetch(`${api}/knowledge/articles/${article.id}`, { headers: headers() }).then((r) => r.json()) as { article: { categoryId: string } }).article;
    expect(stillAssigned.categoryId).toBe(child.id);
  });

  it('resolves unique links, keeps ambiguous titles unresolved, and returns backlinks', async () => {
    const target = await createArticle(`Target-${randomUUID()}`);
    const duplicate = await createArticle(target.title);
    const source = await createArticle(`Source-${randomUUID()}`, `[[${target.title}|shown]] and [[unresolved-${randomUUID()}]]`);
    const details = (await fetch(`${api}/knowledge/articles/${source.id}`, { headers: headers() }).then((r) => r.json()) as { article: { outgoingLinks: Array<{ id: string; targetArticleId: string | null; targetTitle: string }> } }).article;
    expect(details.outgoingLinks).toHaveLength(2);
    const ambiguous = details.outgoingLinks.find((link) => link.targetTitle === target.title)!;
    expect(ambiguous.targetArticleId).toBeNull();
    const resolve = await post(`/knowledge/articles/${source.id}/links/${ambiguous.id}/resolve`, { expectedUpdatedAt: source.updatedAt, targetArticleId: target.id, confirm: true });
    expect(resolve.status).toBe(409); // duplicate title is never guessed
    expect(duplicate.id).not.toBe(target.id);
    const uniqueTarget = await createArticle(`Unique-${randomUUID()}`);
    const linkedSource = await createArticle(`Linked-${randomUUID()}`, `[[${uniqueTarget.title}|friendly]]`);
    const linkedDetails = (await fetch(`${api}/knowledge/articles/${linkedSource.id}`, { headers: headers() }).then((r) => r.json()) as { article: { outgoingLinks: Array<{ targetArticleId: string | null }> } }).article;
    expect(linkedDetails.outgoingLinks[0]?.targetArticleId).toBe(uniqueTarget.id);
    const backlinks = (await fetch(`${api}/knowledge/articles/${uniqueTarget.id}/links`, { headers: headers() }).then((r) => r.json()) as { incoming: Array<{ sourceArticleId: string }> }).incoming;
    expect(backlinks.some((link) => link.sourceArticleId === linkedSource.id)).toBe(true);
    const renamed = await patch(`/knowledge/articles/${uniqueTarget.id}`, { expectedUpdatedAt: uniqueTarget.updatedAt, title: 'Renamed target' });
    expect(renamed.status).toBe(200);
    const renamedBacklinks = (await fetch(`${api}/knowledge/articles/${uniqueTarget.id}/links`, { headers: headers() }).then((r) => r.json()) as { incoming: Array<{ source: { title: string } }> }).incoming;
    expect(renamedBacklinks.some((link) => link.source.title === linkedSource.title)).toBe(true);
  });

  it('applies owner scope, revision immutability and schema privilege limits', async () => {
    const article = await createArticle('Protected revision', 'v1');
    const revision = (await fetch(`${api}/knowledge/articles/${article.id}/revisions`, { headers: headers() }).then((r) => r.json()) as { revisions: Array<{ id: string }> }).revisions[0]!;
    const revisionUpdate = await runtimePool.query(`UPDATE knowledge_article_revisions SET title='tamper' WHERE id=$1`, [revision.id]).then(() => false, () => true);
    const revisionDelete = await runtimePool.query(`DELETE FROM knowledge_article_revisions WHERE id=$1`, [revision.id]).then(() => false, () => true);
    expect(revisionUpdate && revisionDelete).toBe(true);
    const tableCreate = await runtimePool.query(`CREATE TABLE knowledge_runtime_forbidden(id int)`).then(() => false, () => true);
    const triggerChange = await runtimePool.query(`ALTER TABLE knowledge_article_revisions DISABLE TRIGGER knowledge_article_revisions_immutable`).then(() => false, () => true);
    expect(tableCreate && triggerChange).toBe(true);
    const foreign = await runtimePool.query(`INSERT INTO knowledge_categories(id, account_id, name) VALUES($1,$2,'foreign')`, [randomUUID(), otherAccountId]).then(() => false, () => true);
    expect(foreign).toBe(true);
  });

  it('validates image signatures, scopes reads, uses private storage, and returns supported media types', async () => {
    const article = await createArticle('Image article');
    const png = readFileSync(new URL('./fixtures/tiny.png', import.meta.url));
    const rejected = await fetch(`${api}/knowledge/articles/${article.id}/attachments`, { method: 'POST', headers: { ...headers(true), 'Content-Type': 'image/png', 'X-Knowledge-Updated-At': article.updatedAt, 'X-File-Name': '../tiny.png' }, body: Buffer.from('<html>') });
    expect(rejected.status).toBe(422);
    const uploaded = await fetch(`${api}/knowledge/articles/${article.id}/attachments`, { method: 'POST', headers: { ...headers(true), 'Content-Type': 'image/png', 'X-Knowledge-Updated-At': article.updatedAt, 'X-File-Name': encodeURIComponent('../tiny.png') }, body: png });
    expect(uploaded.status).toBe(201);
    const attachment = (await uploaded.json() as { attachment: { id: string; url: string; mediaType: string } }).attachment;
    expect(attachment.mediaType).toBe('image/png');
    const stored = (await fixturePool.query(`SELECT storage_key, account_id FROM knowledge_attachments WHERE id=$1`, [attachment.id])).rows[0];
    expect(stored?.account_id).toBe(accountId);
    const retrieved = await fetch(`${api.replace('/api/v1', '')}${attachment.url}`, { headers: headers() });
    expect(retrieved.status, await retrieved.clone().text()).toBe(200); expect(retrieved.headers.get('content-type')).toContain('image/png'); expect(retrieved.headers.get('cache-control')).toContain('no-store');
    expect((await retrieved.arrayBuffer()).byteLength).toBe(png.length);
    const path = stored.storage_key as string;
    expect(path).toMatch(/^[a-f0-9-]{36}$/);
    const metadata = await stat(join(storage, path)); expect(metadata.isFile()).toBe(true); expect(metadata.mode & 0o077).toBe(0);
    const unauth = await fetch(`${api.replace('/api/v1', '')}${attachment.url}`); expect(unauth.status).toBe(401);
    for (const [mediaType, bytes, extension] of [
      ['image/jpeg', readFileSync(new URL('./fixtures/tiny.jpg', import.meta.url)), 'tiny.jpg'],
      ['image/webp', readFileSync(new URL('./fixtures/tiny.webp', import.meta.url)), 'tiny.webp'],
    ] as const) {
      const response = await fetch(`${api}/knowledge/articles/${article.id}/attachments`, { method: 'POST', headers: { ...headers(true), 'Content-Type': mediaType, 'X-Knowledge-Updated-At': article.updatedAt, 'X-File-Name': extension }, body: bytes });
      expect(response.status).toBe(201);
      expect((await response.json() as { attachment: { mediaType: string } }).attachment.mediaType).toBe(mediaType);
    }
    for (const [mediaType, bytes, extension] of [['image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xd9]), 'fake.jpg'], ['image/webp', Buffer.from('RIFF\x04\x00\x00\x00WEBP'), 'fake.webp']] as const) {
      const response = await fetch(`${api}/knowledge/articles/${article.id}/attachments`, { method: 'POST', headers: { ...headers(true), 'Content-Type': mediaType, 'X-Knowledge-Updated-At': article.updatedAt, 'X-File-Name': extension }, body: bytes });
      expect(response.status).toBe(422);
    }
    const imageMarkdown = await patch(`/knowledge/articles/${article.id}`, { expectedUpdatedAt: article.updatedAt, markdownBody: `![tiny](${attachment.url})` });
    expect(imageMarkdown.status).toBe(200);
    const exportedResponse = await post('/knowledge/export', { articleIds: [article.id], includeArchived: 'false' }); expect(exportedResponse.status).toBe(200);
    const exported = new Uint8Array(await exportedResponse.arrayBuffer()); const portable = unzipSync(exported);
    expect(Object.keys(portable).some((name) => name.startsWith('attachments/') && name.endsWith('.png'))).toBe(true);
    const zipPreview = await fetch(`${api}/knowledge/import/zip/preview`, { method: 'POST', headers: { ...headers(true), 'Content-Type': 'application/zip' }, body: exported });
    expect(zipPreview.status).toBe(200);
    const importPlan = await zipPreview.json() as { planHash: string; createCount: number };
    expect(importPlan.createCount).toBe(1);
    const zipCommit = await fetch(`${api}/knowledge/import/zip/commit`, { method: 'POST', headers: { ...headers(true), 'Content-Type': 'application/zip', 'X-Knowledge-Import-Plan': importPlan.planHash }, body: exported });
    expect(zipCommit.status).toBe(201);
    const repeatedZip = await fetch(`${api}/knowledge/import/zip/preview`, { method: 'POST', headers: { ...headers(true), 'Content-Type': 'application/zip' }, body: exported });
    expect((await repeatedZip.json() as { createCount: number }).createCount).toBe(0);
  });

  it('cleans files and metadata after filesystem and database failures', async () => {
    const article = await createArticle('Attachment failure cleanup');
    const png = readFileSync(new URL('./fixtures/tiny.png', import.meta.url));
    const beforeFiles = new Set(await readdir(storage));
    const beforeRows = await fixturePool.query('SELECT count(*)::int AS count FROM knowledge_attachments WHERE account_id=$1', [accountId]);
    const upload = () => fetch(`${api}/knowledge/articles/${article.id}/attachments`, { method: 'POST', headers: { ...headers(true), 'Content-Type': 'image/png', 'X-Knowledge-Updated-At': article.updatedAt, 'X-File-Name': 'failure.png' }, body: Uint8Array.from(png) });
    await chmod(storage, 0o500);
    try { expect((await upload()).status).not.toBe(201); } finally { await chmod(storage, 0o700); }
    await fixturePool.query(`CREATE FUNCTION knowledge_it_reject_attachment() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic attachment insert failure' USING ERRCODE='23514'; END $$`);
    await fixturePool.query(`CREATE TRIGGER knowledge_it_reject_attachment BEFORE INSERT ON knowledge_attachments FOR EACH ROW EXECUTE FUNCTION knowledge_it_reject_attachment()`);
    let response: Response;
    try { response = await upload(); }
    finally {
      await fixturePool.query('DROP TRIGGER IF EXISTS knowledge_it_reject_attachment ON knowledge_attachments');
      await fixturePool.query('DROP FUNCTION IF EXISTS knowledge_it_reject_attachment()');
    }
    expect(response!.status).toBe(500);
    expect(await response!.text()).not.toContain('synthetic attachment insert failure');
    const afterRows = await fixturePool.query('SELECT count(*)::int AS count FROM knowledge_attachments WHERE account_id=$1', [accountId]);
    expect(afterRows.rows[0].count).toBe(beforeRows.rows[0].count);
    expect(new Set(await readdir(storage))).toEqual(beforeFiles);
  });

  it('serializes competing image quota reservations and cleans rejected files', async () => {
    const article = await createArticle('Quota image article');
    const png = makeLargeValidPng(); expect(png.byteLength).toBeGreaterThan(4_000_000);
    const upload = () => fetch(`${api}/knowledge/articles/${article.id}/attachments`, { method: 'POST', headers: { ...headers(true), 'Content-Type': 'image/png', 'X-Knowledge-Updated-At': article.updatedAt, 'X-File-Name': 'large.png' }, body: Uint8Array.from(png) });
    const results = await Promise.all([upload(), upload(), upload()]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 201, 413]);
    const total = await fixturePool.query(`SELECT coalesce(sum(byte_size),0)::int total FROM knowledge_attachments WHERE account_id=$1`, [accountId]);
    expect(total.rows[0].total).toBeLessThanOrEqual(10_000_000);
    const rows = await fixturePool.query(`SELECT storage_key FROM knowledge_attachments WHERE account_id=$1`, [accountId]);
    const files = await readdir(storage); expect(files).toHaveLength(rows.rowCount);
  });

  it('previews, confirms, skips repeat imports and round-trips a synthetic ZIP vault', async () => {
    const files = [{ path: 'Folder/தமிழ் notes.md', content: '---\ntags: [notes]\n---\n\n[[Other]]' }, { path: 'Folder/Other.md', content: '# Other' }];
    const payload = { files, images: [] };
    const importPost = (path: string, body: unknown) => fetch(`${api}${path}`, { method: 'POST', headers: { ...headers(true), 'Content-Type': 'application/vnd.sathsec-zen.knowledge-import+json' }, body: JSON.stringify(body) });
    const preview = await importPost('/knowledge/import/preview', payload);
    expect(preview.status).toBe(200);
    const plan = await preview.json() as { planHash: string; createCount: number; categories: string[] };
    expect(plan.createCount).toBe(2); expect(plan.categories).toContain('Folder');
    expect((await importPost('/knowledge/import/commit', { ...payload, expectedPlanHash: plan.planHash })).status).toBe(201);
    const repeated = await importPost('/knowledge/import/preview', payload); expect((await repeated.json() as { createCount: number }).createCount).toBe(0);
    const source = await createArticle(`Zip-${randomUUID()}`, 'Portable text');
    const exportedResponse = await post('/knowledge/export', { articleIds: [source.id], includeArchived: 'false' }); expect(exportedResponse.status).toBe(200);
    const exported = new Uint8Array(await exportedResponse.arrayBuffer()); const entries = unzipSync(exported);
    expect(Object.keys(entries).some((name) => name.endsWith('.md'))).toBe(true);
    const unsafe = zipSync({ '../escape.md': strToU8('bad'), 'note.md': strToU8('safe') });
    const unsafePreview = await fetch(`${api}/knowledge/import/zip/preview`, { method: 'POST', headers: { ...headers(true), 'Content-Type': 'application/zip' }, body: unsafe });
    expect(unsafePreview.status).toBe(422);
  });

  it('prevents unauthenticated writes, untrusted origins, and malformed pagination', async () => {
    const noOrigin = await fetch(`${api}/knowledge/articles`, { method: 'POST', headers: { ...headers(true), Origin: 'https://untrusted.invalid' }, body: JSON.stringify({ title: 'blocked' }) });
    expect(noOrigin.status).toBe(403);
    const badPage = await fetch(`${api}/knowledge/articles?limit=999`, { headers: headers() }); expect(badPage.status).toBe(422);
    const badReference = await post('/knowledge/articles', { title: 'bad URL', markdownBody: '[bad](javascript:alert(1))' });
    expect(badReference.status).toBe(201); // source is preserved; renderer sanitizes the unsafe URL
    const html = await fetch(`${api}/knowledge/articles`, { headers: headers() }); expect(html.headers.get('cache-control')).toContain('no-store');
  });
});
