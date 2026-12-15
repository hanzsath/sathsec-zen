import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useState, type FormEvent } from 'react';
import { Monitor, LogOut, KeyRound, Eye, EyeOff } from 'lucide-react';
import { Alert, Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, LoadingSpinner, SectionHeader, Toast } from '../../components/ui/ui';
import { apiRequest } from '../../services/api';
import './privacy-security.css';

type SessionInfo = {
  id: string;
  createdAt: string;
  lastSeenAt: string | null;
  expiresAt: string;
  absoluteExpiresAt: string;
  browser: string;
  operatingSystem: string;
  current: boolean;
};

type LoginEvent = {
  id: string;
  eventType: 'LOGIN_SUCCEEDED' | 'LOGIN_FAILED' | 'LOGIN_TEMPORARILY_RESTRICTED';
  occurredAt: string;
  browser: string;
  operatingSystem: string;
};

const instant = (value: string | null) => value
  ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' }).format(new Date(value))
  : 'Not recorded';

const eventName: Record<LoginEvent['eventType'], string> = {
  LOGIN_SUCCEEDED: 'Successful sign-in',
  LOGIN_FAILED: 'Failed sign-in',
  LOGIN_TEMPORARILY_RESTRICTED: 'Sign-in temporarily restricted',
};

export function PrivacySecuritySection({ mode = 'all' }: { mode?: 'all' | 'security' | 'password' }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [revokeTarget, setRevokeTarget] = useState<SessionInfo | null>(null);
  const [confirmOthers, setConfirmOthers] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [visiblePasswords, setVisiblePasswords] = useState({ current: false, next: false, confirm: false });
  const [notice, setNotice] = useState('');

  const sessions = useQuery({ queryKey: ['auth-sessions'], queryFn: () => apiRequest<{ sessions: SessionInfo[] }>('/auth/sessions'), enabled: mode !== 'password' });
  const history = useQuery({ queryKey: ['auth-login-history'], queryFn: () => apiRequest<{ events: LoginEvent[] }>('/auth/login-history?limit=30'), enabled: mode !== 'password' });
  const refreshSecurityQueries = async () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ['auth-sessions'] }),
    queryClient.invalidateQueries({ queryKey: ['auth-login-history'] }),
  ]);

  const revokeSession = useMutation({
    mutationFn: (id: string) => apiRequest<void>(`/auth/sessions/${id}`, { method: 'DELETE' }),
    onSuccess: async () => { setRevokeTarget(null); setNotice('Session revoked.'); await refreshSecurityQueries(); },
  });
  const revokeOthers = useMutation({
    mutationFn: () => apiRequest<{ revoked: number }>('/auth/sessions/revoke-others', { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: async ({ revoked }) => { setConfirmOthers(false); setNotice(`${revoked} other session${revoked === 1 ? '' : 's'} revoked.`); await refreshSecurityQueries(); },
  });
  const changePassword = useMutation({
    mutationFn: () => apiRequest<void>('/auth/password/change', {
      method: 'POST', body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
    }),
    onSuccess: () => {
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword('');
      window.dispatchEvent(new Event('zen:unauthorized'));
      navigate('/login', { replace: true });
    },
  });

  function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!changePassword.isPending) changePassword.mutate();
  }

  const sessionsError = sessions.error || history.error;
  const mutationError = revokeSession.error || revokeOthers.error || changePassword.error;

  return <section className="privacy-security" id={mode === 'password' ? 'account-password' : 'security'} aria-label={mode === 'password' ? 'Account password' : undefined} aria-labelledby={mode === 'password' ? undefined : 'privacy-security-title'}>
    {mode !== 'password' && <header className="privacy-security__intro"><h2 id="privacy-security-title">Privacy &amp; Security</h2><p>Review sign-in activity and manage sessions.</p></header>}

    {notice && <Toast message={notice} onDismiss={() => setNotice('')} />}
    {mode !== 'password' && sessionsError && <ErrorState title="Security information unavailable" description="Your session or login history could not be loaded. No missing data is being shown as empty." onRetry={() => { void sessions.refetch(); void history.refetch(); }} />}
    {mutationError && <Alert tone="error" title="Security change failed">{mutationError.message}</Alert>}

    {mode !== 'password' && <>
    <Card className="privacy-security__card">
      <SectionHeader title="Active sessions" description="These are valid authenticated sessions, not a live-device or online-presence indicator." action={sessions.data && sessions.data.sessions.filter((session) => !session.current).length > 0 ? <Button variant="danger" onClick={() => setConfirmOthers(true)} disabled={revokeOthers.isPending}>Sign out other sessions</Button> : undefined} />
      {sessions.isPending ? <LoadingSpinner label="Loading sessions…" /> : sessions.error ? null : sessions.data?.sessions.length ? <ul className="privacy-session-list">
        {sessions.data.sessions.map((session) => <li className="privacy-session" key={session.id}>
          <span className="privacy-session__icon"><Monitor size={18} aria-hidden="true" /></span>
          <div className="privacy-session__details">
            <div className="privacy-session__title"><strong>{session.browser}</strong>{session.current && <Badge tone="success">This session</Badge>}</div>
            <span>{session.operatingSystem}</span>
            <small>Started {instant(session.createdAt)} · Last recorded activity {instant(session.lastSeenAt)}</small>
            <small>Idle expiry {instant(session.expiresAt)} · Absolute expiry {instant(session.absoluteExpiresAt)}</small>
          </div>
          {!session.current && <Button variant="secondary" disabled={revokeSession.isPending} onClick={() => setRevokeTarget(session)}><LogOut size={15} aria-hidden="true" /> Sign out</Button>}
        </li>)}
      </ul> : <EmptyState title="No active sessions" description="There are no valid sessions to display." icon={<Monitor size={18} />} />}
      <p className="privacy-security__note">Browser and operating system labels are approximate. IP addresses and session credentials are not displayed.</p>
    </Card>

    <Card className="privacy-security__card">
      <SectionHeader title="Recent login history" description="A bounded account security history. Failed attempts may not include browser details." />
      {history.isPending ? <LoadingSpinner label="Loading login history…" /> : history.error ? null : history.data?.events.length ? <ol className="privacy-login-list">
        {history.data.events.map((event) => <li key={event.id}>
          <span className={`privacy-login-list__marker privacy-login-list__marker--${event.eventType === 'LOGIN_SUCCEEDED' ? 'success' : event.eventType === 'LOGIN_FAILED' ? 'error' : 'warning'}`} aria-hidden="true" />
          <div><strong>{eventName[event.eventType]}</strong><span>{event.browser} · {event.operatingSystem}</span></div>
          <time dateTime={event.occurredAt}>{instant(event.occurredAt)}</time>
        </li>)}
      </ol> : <EmptyState title="No login history available" description="Recorded sign-in events will appear here." />}
      <p className="privacy-security__note">Events use the recorded security-event timestamp. Attempts for unknown or misspelled usernames cannot be attributed to this account.</p>
    </Card>
    </>}

    {mode !== 'security' && <Card className="privacy-security__card" id="password">
      <SectionHeader title="Change password" description="Changing your password revokes all sessions. You will need to sign in again." />
      <form className="privacy-password-form" onSubmit={submitPassword}>
        <div className="ui-field"><label className="ui-field__label" htmlFor="settings-current-password">Current password</label><span className="settings-password-control"><input className="ui-control" id="settings-current-password" type={visiblePasswords.current ? 'text' : 'password'} autoComplete="current-password" required maxLength={1024} value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} /><button className="settings-password-toggle" type="button" aria-label={visiblePasswords.current ? 'Hide current password' : 'Show current password'} onClick={() => setVisiblePasswords((value) => ({ ...value, current: !value.current }))}>{visiblePasswords.current ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}</button></span></div>
        <div className="ui-field"><label className="ui-field__label" htmlFor="settings-new-password">New password</label><span className="settings-password-control"><input className="ui-control" id="settings-new-password" type={visiblePasswords.next ? 'text' : 'password'} autoComplete="new-password" required minLength={12} maxLength={1024} aria-describedby="new-password-hint" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /><button className="settings-password-toggle" type="button" aria-label={visiblePasswords.next ? 'Hide new password' : 'Show new password'} onClick={() => setVisiblePasswords((value) => ({ ...value, next: !value.next }))}>{visiblePasswords.next ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}</button></span><small className="ui-field__hint" id="new-password-hint">Use at least 12 characters.</small></div>
        <div className="ui-field"><label className="ui-field__label" htmlFor="settings-confirm-password">Confirm new password</label><span className="settings-password-control"><input className="ui-control" id="settings-confirm-password" type={visiblePasswords.confirm ? 'text' : 'password'} autoComplete="new-password" required minLength={12} maxLength={1024} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} /><button className="settings-password-toggle" type="button" aria-label={visiblePasswords.confirm ? 'Hide confirmation password' : 'Show confirmation password'} onClick={() => setVisiblePasswords((value) => ({ ...value, confirm: !value.confirm }))}>{visiblePasswords.confirm ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}</button></span></div>
        <Button type="submit" loading={changePassword.isPending}><KeyRound size={16} aria-hidden="true" /> Change password</Button>
      </form>
    </Card>}

    <ConfirmDialog open={!!revokeTarget} title="Sign out this session?" description={revokeTarget ? `${revokeTarget.browser} on ${revokeTarget.operatingSystem} will no longer be able to use this account.` : ''} confirmLabel={revokeSession.isPending ? 'Signing out…' : 'Sign out session'} danger onClose={() => { if (!revokeSession.isPending) setRevokeTarget(null); }} onConfirm={() => { if (revokeTarget && !revokeSession.isPending) revokeSession.mutate(revokeTarget.id); }} />
    <ConfirmDialog open={confirmOthers} title="Sign out other sessions?" description="All other valid sessions will be revoked. This session remains signed in." confirmLabel={revokeOthers.isPending ? 'Signing out…' : 'Sign out other sessions'} danger onClose={() => { if (!revokeOthers.isPending) setConfirmOthers(false); }} onConfirm={() => { if (!revokeOthers.isPending) revokeOthers.mutate(); }} />
  </section>;
}
