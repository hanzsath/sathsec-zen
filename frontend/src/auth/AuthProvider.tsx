import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { apiRequest, refreshCsrfToken, setCsrfToken, type Account } from '../services/api';
import { AuthContext, type AuthState } from './auth-context';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<Account | null>(null);
  const [state, setState] = useState<AuthState>('loading');

  const initialize = useCallback(async () => {
    setState('loading');
    let resolvedAccount: Account | null;
    try {
      const result = await apiRequest<{ account: Account }>('/auth/me');
      resolvedAccount = result.account;
    } catch {
      resolvedAccount = null;
    }
    try { await refreshCsrfToken(); } catch { /* Login page shows request failures when submitted. */ }
    setAccount(resolvedAccount);
    setState(resolvedAccount ? 'authenticated' : 'anonymous');
  }, []);

  useEffect(() => {
    void initialize();
    const onUnauthorized = () => { setAccount(null); setState('anonymous'); setCsrfToken(null); };
    window.addEventListener('zen:unauthorized', onUnauthorized);
    return () => window.removeEventListener('zen:unauthorized', onUnauthorized);
  }, [initialize]);

  const login = useCallback(async (username: string, password: string) => {
    const result = await apiRequest<{ account: Account; csrfToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }, { suppressUnauthorized: true });
    setCsrfToken(result.csrfToken);
    setAccount(result.account);
    setState('authenticated');
  }, []);

  const logout = useCallback(async () => {
    try { await apiRequest<void>('/auth/logout', { method: 'POST' }); }
    finally { setAccount(null); setState('anonymous'); setCsrfToken(null); }
  }, []);

  const value = useMemo(() => ({ account, state, login, logout, initialize }), [account, state, login, logout, initialize]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
