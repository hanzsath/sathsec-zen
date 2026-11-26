export interface Account {
  id: string;
  username: string;
  displayName?: string;
}

export interface HealthResponse { status: 'ok' }

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return apiRequest<HealthResponse>('/health/live', { signal });
}

export class ApiError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

let csrfToken: string | null = null;
let csrfRefresh: Promise<string> | null = null;

export async function refreshCsrfToken(): Promise<string> {
  if (csrfRefresh) return csrfRefresh;
  csrfRefresh = (async () => {
    const response = await fetch('/api/v1/auth/csrf', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!response.ok) throw new ApiError(response.status, 'CSRF_UNAVAILABLE', 'Could not prepare request verification.');
    const data = await response.json() as { csrfToken: string };
    csrfToken = data.csrfToken;
    return csrfToken;
  })();
  try { return await csrfRefresh; }
  finally { csrfRefresh = null; }
}

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

export async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
  options: { suppressUnauthorized?: boolean } = {},
): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    if (!csrfToken) await refreshCsrfToken();
    headers.set('X-CSRF-Token', csrfToken!);
  }
  const response = await fetch(`/api/v1${path}`, { ...init, method, headers, credentials: 'same-origin' });
  if (response.status === 401 && !options.suppressUnauthorized) window.dispatchEvent(new Event('zen:unauthorized'));
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { code?: string; message?: string } } | null;
    throw new ApiError(response.status, body?.error?.code ?? 'REQUEST_FAILED', body?.error?.message ?? 'The request could not be completed.');
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}
