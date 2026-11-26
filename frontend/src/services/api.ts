export interface HealthResponse {
  status: 'ok';
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const response = await fetch('/api/v1/health/live', {
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) throw new Error('API request failed');
  return response.json() as Promise<HealthResponse>;
}
