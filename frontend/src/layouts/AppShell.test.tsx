import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AppShell } from './AppShell';
import { AuthContext, type AuthContextValue } from '../auth/auth-context';
import { ProtectedRoute } from '../components/ProtectedRoute';

function renderShell({ path = '/dashboard', state = 'authenticated', logout = vi.fn(), username = 'sathadmin' }: { path?: string; state?: AuthContextValue['state']; logout?: () => Promise<void>; username?: string } = {}) {
  const auth: AuthContextValue = { account: { id: 'owner', username, displayName: 'Friendly Display' }, state, login: vi.fn(), logout, initialize: vi.fn() };
  return render(<AuthContext.Provider value={auth}><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/login" element={<h1>Sign in page</h1>} />
    <Route element={<ProtectedRoute />}><Route element={<AppShell />}>
      <Route path="/dashboard" element={<h1>Dashboard content</h1>} /><Route path="/tasks" element={<h1>Tasks content</h1>} />
      <Route path="/timetable" element={<h1>Timetable content</h1>} /><Route path="/water" element={<h1>Water content</h1>} />
      <Route path="/sleep" element={<h1>Sleep content</h1>} /><Route path="/settings" element={<h1>Settings content</h1>} />
      <Route path="/training" element={<h1>Training content</h1>} /><Route path="/knowledge" element={<h1>Knowledge content</h1>} />
    </Route></Route>
  </Routes></MemoryRouter></AuthContext.Provider>);
}

describe('authenticated application shell', () => {
  beforeEach(() => localStorage.clear());

  it('uses the sidebar as the only global shell and exposes the reactivated Sleep module', () => {
    renderShell();
    expect(screen.getByRole('heading', { name: 'Dashboard content' })).toBeTruthy();
    expect(document.querySelector('.app-header')).toBeNull();
    expect(screen.getByRole('link', { name: 'Training' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Knowledge Base' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sleep Tracker' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Settings' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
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

  it('shows the authenticated username and provides settings, notification and logout actions', async () => {
    const user = userEvent.setup(); const logout = vi.fn().mockResolvedValue(undefined); renderShell({ logout, username: 'real.owner' });
    expect(screen.getByRole('button', { name: /real.owner/ })).toBeTruthy();
    expect(screen.queryByText('Friendly Display')).toBeNull();
    await user.click(screen.getByRole('button', { name: /real.owner/ }));
    expect(screen.getByRole('menu', { name: 'Profile menu' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Account settings' }));
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Sign out' }));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Notifications' }));
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent?.trim())).toEqual(expect.arrayContaining(['Account settings', 'Settings', 'Privacy & Security', 'Notifications', 'Sign out']));
    await user.click(screen.getByRole('menuitem', { name: 'Notifications' }));
    expect(screen.getByRole('heading', { name: 'Settings content' })).toBeTruthy();
  });

  it('supports Escape, outside click, and the existing logout flow', async () => {
    const user = userEvent.setup(); const logout = vi.fn().mockResolvedValue(undefined); renderShell({ logout });
    const trigger = screen.getByRole('button', { name: /sathadmin/ });
    await user.click(trigger);
    await user.keyboard('{Escape}');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    await user.click(trigger);
    fireEvent.mouseDown(document.body);
    await waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe('false'));
    await user.click(trigger); await user.click(screen.getByRole('menuitem', { name: 'Sign out' }));
    expect(logout).toHaveBeenCalledOnce();
    expect(await screen.findByRole('heading', { name: 'Sign in page' })).toBeTruthy();
  });

  it('opens the mobile drawer, closes it with Escape, and restores focus', async () => {
    const user = userEvent.setup(); const { container } = renderShell();
    const toggle = document.querySelector<HTMLButtonElement>('.app-mobile-toggle')!;
    toggle.style.display = 'inline-flex';
    await user.click(toggle);
    expect(screen.getByRole('navigation', { name: 'Workspace' }).closest('aside')?.className).toContain('app-sidebar--mobile-open');
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(toggle);
    await user.click(toggle);
    fireEvent.click(document.querySelector('.app-drawer-backdrop')!);
    expect(container.querySelector('.app-sidebar')?.className).not.toContain('app-sidebar--mobile-open');
    await user.click(toggle); await user.click(screen.getByRole('link', { name: 'Tasks' }));
    expect(screen.getByRole('heading', { name: 'Tasks content' })).toBeTruthy();
    expect(container.querySelector('.app-sidebar')?.className).not.toContain('app-sidebar--mobile-open');
  });

  it('does not reveal protected content before authentication resolves', () => {
    renderShell({ path: '/tasks', state: 'loading' });
    expect(screen.getByText('Preparing your private space…')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Tasks content' })).toBeNull();
  });
});
