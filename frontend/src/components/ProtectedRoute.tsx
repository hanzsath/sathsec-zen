import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '../auth/auth-context';

export function ProtectedRoute() {
  const { state } = useAuth();
  if (state === 'loading') return <main className="auth-loading" aria-live="polite">Preparing your private space…</main>;
  return state === 'authenticated' ? <Outlet /> : <Navigate to="/login" replace />;
}
