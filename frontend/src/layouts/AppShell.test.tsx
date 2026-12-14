import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AppShell } from './AppShell';
import { AuthContext, type AuthContextValue } from '../auth/auth-context';
import { ProtectedRoute } from '../components/ProtectedRoute';

function renderShell({ path = '/dashboard', state = 'authenticated', logout = vi.fn() }: { path?: string; state?: AuthContextValue['state']; logout?: () => Promise<void> } = {}) {
  const auth: AuthContextValue = { account: { id: 'owner', username: 'owner' }, state, login: vi.fn(), logout, initialize: vi.fn() };
  return render(<AuthContext.Provider value={auth}><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/login" element={<h1>Sign in page</h1>} />
    <Route element={<ProtectedRoute />}><Route element={<AppShell />}>
      <Route path="/dashboard" element={<h1>Dashboard content</h1>} /><Route path="/tasks" element={<h1>Tasks content</h1>} />
      <Route path="/timetable" element={<h1>Timetable content</h1>} /><Route path="/water" element={<h1>Water content</h1>} />
      <Route path="/sleep" element={<h1>Sleep content</h1>} /><Route path="/settings" element={<h1>Settings content</h1>} />
      <Route path="/knowledge" element={<h1>Knowledge content</h1>} />
    </Route></Route>
  </Routes></MemoryRouter></AuthContext.Provider>);
}

describe('authenticated application shell', () => {
  beforeEach(() => localStorage.clear());

  it('shows navigation and a notification empty state', async () => {
    const user = userEvent.setup(); renderShell();
    expect(screen.getByRole('heading', { name: 'Dashboard content' })).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Workspace' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Tasks' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Knowledge Base' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Notifications' }));
    expect(screen.getByText('Your notification center will appear here in a later milestone.')).toBeTruthy();
  });

  it('collapses the sidebar, persists preference, and retains accessible link names', async () => {
    const user = userEvent.setup(); renderShell();
    await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expect(localStorage.getItem('sathsec-zen-sidebar-collapsed')).toBe('true');
    expect(screen.getByRole('link', { name: 'Tasks' }).getAttribute('title')).toBe('Tasks');
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeTruthy();
  });

  it('restores the saved collapsed preference and can expand again', async () => {
    localStorage.setItem('sathsec-zen-sidebar-collapsed', 'true');
    const user = userEvent.setup(); const { container } = renderShell();
    expect(container.querySelector('.app-shell')?.className).toContain('app-shell--collapsed');
    await user.click(screen.getByRole('button', { name: 'Expand sidebar' }));
    expect(container.querySelector('.app-shell')?.className).not.toContain('app-shell--collapsed');
    expect(localStorage.getItem('sathsec-zen-sidebar-collapsed')).toBe('false');
  });

  it('navigates to the selected page and indicates the active route', async () => {
    const user = userEvent.setup(); renderShell();
    await user.click(screen.getByRole('link', { name: 'Tasks' }));
    expect(screen.getByRole('heading', { name: 'Tasks content' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Tasks' }).className).toContain('is-active');
  });

  it('opens the mobile drawer and closes it with Escape, restoring focus', async () => {
    const user = userEvent.setup(); const { container } = renderShell();
    const toggle = container.querySelector<HTMLButtonElement>('.app-mobile-toggle')!;
    toggle.style.display = 'inline-flex';
    await user.click(toggle);
    expect(screen.getByRole('navigation', { name: 'Workspace' }).closest('aside')?.className).toContain('app-sidebar--mobile-open');
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });
    expect(document.activeElement?.className).toContain('app-signout');
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(document.activeElement?.textContent).toContain('Dashboard');
    await user.keyboard('{Escape}');
    expect(toggle.getAttribute('aria-label')).toBe('Open navigation');
    expect(document.activeElement).toBe(toggle);
  });

  it('closes the mobile drawer after navigation and when the backdrop is clicked', async () => {
    const user = userEvent.setup(); const { container } = renderShell();
    const toggle = container.querySelector<HTMLButtonElement>('.app-mobile-toggle')!;
    toggle.style.display = 'inline-flex';
    await user.click(toggle);
    await user.click(screen.getByRole('link', { name: 'Tasks' }));
    expect(screen.getByRole('heading', { name: 'Tasks content' })).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Workspace' }).closest('aside')?.className).not.toContain('app-sidebar--mobile-open');
    await user.click(toggle);
    fireEvent.click(container.querySelector('.app-drawer-backdrop')!);
    await waitFor(() => expect(screen.getByRole('navigation', { name: 'Workspace' }).closest('aside')?.className).not.toContain('app-sidebar--mobile-open'));
  });

  it('uses the authenticated logout flow when signing out', async () => {
    const logout = vi.fn().mockResolvedValue(undefined); const user = userEvent.setup(); renderShell({ logout });
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(logout).toHaveBeenCalledOnce();
    expect(await screen.findByRole('heading', { name: 'Sign in page' })).toBeTruthy();
  });

  it('does not reveal protected content before authentication resolves', () => {
    renderShell({ path: '/tasks', state: 'loading' });
    expect(screen.getByText('Preparing your private space…')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Tasks content' })).toBeNull();
  });

  it('redirects unauthenticated protected routes to sign in', async () => {
    renderShell({ path: '/tasks', state: 'anonymous' });
    expect(await screen.findByRole('heading', { name: 'Sign in page' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Tasks content' })).toBeNull();
  });
});
