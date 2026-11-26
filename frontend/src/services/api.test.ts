import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchHealth } from './api';

describe('fetchHealth', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('returns the minimal liveness response', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: 'ok' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchHealth()).resolves.toEqual({ status: 'ok' });
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/health/live', expect.objectContaining({ credentials: 'same-origin' }));
  });

  it('rejects non-success responses without exposing server details', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('internal details', { status: 500 })));
    await expect(fetchHealth()).rejects.toThrow('The request could not be completed.');
  });
});
