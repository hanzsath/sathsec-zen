import { createContext, useContext } from 'react';
import type { Account } from '../services/api';

export type AuthState = 'loading' | 'authenticated' | 'anonymous';
export interface AuthContextValue {
  account: Account | null;
  state: AuthState;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  initialize: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used within AuthProvider.');
  return value;
}
