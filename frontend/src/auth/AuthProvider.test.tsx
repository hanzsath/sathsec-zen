import { useContext } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from './auth-context';
import { AuthProvider } from './AuthProvider';
import { apiRequest } from '../services/api';

function SessionProbe() {
  const auth = useContext(AuthContext);
  return <div><span>{auth?.state ?? 'missing'}</span><button onClick={() => void apiRequest('/tasks').catch(() => undefined)}>Request protected data</button></div>;
}

describe('authentication expiry handling', () => {
  afterEach(() => vi.restoreAllMocks());

  it('clears the authenticated frontend state after a protected request returns 401', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) return new Response(JSON.stringify({ account: { id: 'owner-id', username: 'owner' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (url.endsWith('/auth/csrf')) return new Response(JSON.stringify({ csrfToken: 'synthetic-csrf' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Authentication required.' } }), { status: 401, headers: { 'Content-Type': 'application/json' } });
    });

    render(<AuthProvider><SessionProbe /></AuthProvider>);
    expect(await screen.findByText('authenticated')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Request protected data' }));
    await waitFor(() => expect(screen.getByText('anonymous')).toBeTruthy());
  });
});
