import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, Leaf, LoaderCircle } from 'lucide-react';
import { Navigate } from 'react-router-dom';
import { ApiError } from '../../services/api';
import { useAuth } from '../../auth/auth-context';
import '../../styles/auth/login.css';

export function LoginPage() {
  const { login, state } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (state === 'loading') return <main className="auth-loading" aria-live="polite">Preparing your private space…</main>;
  if (state === 'authenticated') return <Navigate to="/dashboard" replace />;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError('');
    try {
      await login(username, password);
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 429) setError('Too many sign-in attempts. Please wait a little before trying again.');
      else if (failure instanceof ApiError && failure.status === 401) setError('Invalid username or password.');
      else setError('Sign in could not be completed. Check your connection and try again.');
    } finally {
      setSubmitting(false);
      setPassword('');
    }
  }

  return (
    <main className="login-page">
      <section className="login-card" aria-labelledby="login-title">
        <div className="login-brand" aria-label="SatHSec-Zen">
          <span className="login-brand__icon"><Leaf size={20} strokeWidth={1.8} aria-hidden="true" /></span>
          <span>SatHSec-Zen</span>
        </div>
        <p className="login-tagline">Plan. Focus. Live.</p>
        <div className="login-heading">
          <h1 id="login-title">Welcome back</h1>
          <p>Sign in to your private space.</p>
        </div>
        <form onSubmit={submit} noValidate>
          <label className="login-field">
            <span>Username</span>
            <input autoComplete="username" name="username" value={username} onChange={(event) => setUsername(event.target.value)} required minLength={3} maxLength={80} autoCapitalize="none" autoCorrect="off" />
          </label>
          <label className="login-field">
            <span>Password</span>
            <span className="login-password-wrap">
              <input autoComplete="current-password" name="password" type={visible ? 'text' : 'password'} value={password} onChange={(event) => setPassword(event.target.value)} required maxLength={1024} />
              <button className="login-password-toggle" type="button" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible((value) => !value)}>
                {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
              </button>
            </span>
          </label>
          <div className="login-feedback" aria-live="polite" role={error ? 'alert' : undefined}>{error}</div>
          <button className="login-submit" type="submit" disabled={submitting || !username || !password}>
            {submitting ? <><LoaderCircle size={17} className="login-spinner" aria-hidden="true" /> Signing in…</> : 'Sign In'}
          </button>
        </form>
      </section>
    </main>
  );
}
