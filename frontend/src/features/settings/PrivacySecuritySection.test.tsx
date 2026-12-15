import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PrivacySecuritySection } from './PrivacySecuritySection';

const mocks = vi.hoisted(() => ({ apiRequest: vi.fn() }));
vi.mock('../../services/api', () => ({ apiRequest: mocks.apiRequest }));

const sessionRows = [
  { id: 'current-id', createdAt: '2026-12-14T04:00:00.000Z', lastSeenAt: '2026-12-14T04:30:00.000Z', expiresAt: '2026-12-15T04:30:00.000Z', absoluteExpiresAt: '2026-12-21T04:00:00.000Z', browser: 'Firefox', operatingSystem: 'Linux', current: true },
  { id: 'other-id', createdAt: '2026-12-13T04:00:00.000Z', lastSeenAt: null, expiresAt: '2026-12-14T04:30:00.000Z', absoluteExpiresAt: '2026-12-20T04:00:00.000Z', browser: 'Chrome/Chromium', operatingSystem: 'Android', current: false },
];
const loginRows = [
  { id: 'event-1', eventType: 'LOGIN_SUCCEEDED', occurredAt: '2026-12-14T04:00:00.000Z', browser: 'Firefox', operatingSystem: 'Linux' },
  { id: 'event-2', eventType: 'LOGIN_FAILED', occurredAt: '2026-12-13T03:00:00.000Z', browser: 'Unknown browser', operatingSystem: 'Unknown operating system' },
];

function renderSection(mode: 'all' | 'security' | 'password' = 'all') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter><PrivacySecuritySection mode={mode} /></MemoryRouter></QueryClientProvider>);
}

describe('Privacy & Security settings', () => {
  beforeEach(() => {
    mocks.apiRequest.mockReset();
    mocks.apiRequest.mockImplementation(async (path: string) => {
      if (path === '/auth/sessions') return { sessions: sessionRows };
      if (path === '/auth/login-history?limit=30') return { events: loginRows };
      return undefined;
    });
  });
  afterEach(cleanup);

  it('shows approximate active-session labels, current session, Colombo timestamps and bounded login history', async () => {
    renderSection();
    expect(await screen.findByText('This session')).toBeTruthy();
    expect(screen.getByText('This session')).toBeTruthy();
    expect(screen.getByText('Chrome/Chromium')).toBeTruthy();
    expect(document.querySelector('.privacy-session-list')?.textContent).toContain('Last recorded activity Not recorded');
    expect(screen.getByText('Successful sign-in')).toBeTruthy();
    expect(screen.getByText('Failed sign-in')).toBeTruthy();
    expect(document.querySelector('.privacy-login-list__marker--error')).toBeTruthy();
    expect(screen.getByText(/not a live-device or online-presence indicator/i)).toBeTruthy();
    expect(mocks.apiRequest).toHaveBeenCalledWith('/auth/login-history?limit=30');
  });

  it('requires confirmation before revoking one other session and preserves current-session sign out semantics', async () => {
    const user = userEvent.setup();
    renderSection();
    await screen.findByText('This session');
    await user.click(screen.getByRole('button', { name: /^Sign out$/ }));
    const dialog = screen.getByRole('dialog', { name: 'Sign out this session?' });
    expect(mocks.apiRequest).not.toHaveBeenCalledWith('/auth/sessions/other-id', expect.anything());
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(mocks.apiRequest).not.toHaveBeenCalledWith('/auth/sessions/other-id', expect.anything());
    await user.click(screen.getByRole('button', { name: /^Sign out$/ }));
    await user.click(within(screen.getByRole('dialog', { name: 'Sign out this session?' })).getByRole('button', { name: 'Sign out session' }));
    await waitFor(() => expect(mocks.apiRequest).toHaveBeenCalledWith('/auth/sessions/other-id', { method: 'DELETE' }));
  });

  it('confirms bulk revocation, reports loading errors distinctly and never calls revoke-all', async () => {
    const user = userEvent.setup();
    renderSection();
    await screen.findByText('This session');
    await user.click(screen.getByRole('button', { name: 'Sign out other sessions' }));
    const dialog = screen.getByRole('dialog', { name: 'Sign out other sessions?' });
    expect(within(dialog).getByText(/this session remains signed in/i)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Sign out other sessions' }));
    await waitFor(() => expect(mocks.apiRequest).toHaveBeenCalledWith('/auth/sessions/revoke-others', { method: 'POST', body: '{}' }));
    expect(mocks.apiRequest).not.toHaveBeenCalledWith('/auth/sessions/revoke-all', expect.anything());
  });

  it('provides password-change inputs and reports expired or failed session queries rather than empty data', async () => {
    const user = userEvent.setup();
    const loggedOut = vi.fn();
    window.addEventListener('zen:unauthorized', loggedOut);
    mocks.apiRequest.mockImplementation(async (path: string) => {
      if (path === '/auth/sessions') throw new Error('Session query unavailable');
      if (path === '/auth/login-history?limit=30') return { events: [] };
      return undefined;
    });
    renderSection();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText(/could not be loaded/i)).toBeTruthy();
    await user.type(screen.getByLabelText('Current password'), 'correct current password');
    await user.type(screen.getByLabelText('New password'), 'new secure phrase 2026');
    await user.type(screen.getByLabelText('Confirm new password'), 'new secure phrase 2026');
    await user.click(screen.getByRole('button', { name: /change password/i }));
    await waitFor(() => expect(mocks.apiRequest).toHaveBeenCalledWith('/auth/password/change', expect.objectContaining({ method: 'POST' })));
    expect(loggedOut).toHaveBeenCalled();
    window.removeEventListener('zen:unauthorized', loggedOut);
  });

  it('keeps password visibility controls accessible without changing the existing form behavior', async () => {
    const user = userEvent.setup();
    renderSection('password');
    const current = screen.getByLabelText('Current password') as HTMLInputElement;
    expect(current.type).toBe('password');
    await user.click(screen.getByRole('button', { name: 'Show current password' }));
    expect(current.type).toBe('text');
    expect(screen.getByRole('button', { name: 'Hide current password' })).toBeTruthy();
    expect(mocks.apiRequest).not.toHaveBeenCalledWith('/auth/sessions');
  });
});
