import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { AuthContext, type AuthContextValue } from './auth/auth-context';
import { createAppRoutes } from './router';

function renderAt(path: string, state: AuthContextValue['state']) {
  const auth: AuthContextValue = { account: state === 'authenticated' ? { id: 'owner', username: 'owner' } : null, state, login: async () => {}, logout: async () => {}, initialize: async () => {} };
  const router = createMemoryRouter(createAppRoutes(), { initialEntries: [path] });
  return render(<AuthContext.Provider value={auth}><RouterProvider router={router} /></AuthContext.Provider>);
}

describe('application route behavior', () => {
  it('redirects authenticated root visits to the dashboard', async () => {
    renderAt('/', 'authenticated'); expect(await screen.findByRole('heading', { name: 'Welcome back, owner' })).toBeTruthy();
  });

  it('redirects anonymous protected routes to login', async () => {
    renderAt('/tasks', 'anonymous'); expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeTruthy();
    expect(screen.queryByText('Task lists, categories and filters will be available in the task management milestone.')).toBeNull();
  });

  it('redirects authenticated visits away from login', async () => {
    renderAt('/login', 'authenticated'); expect(await screen.findByRole('heading', { name: 'Welcome back, owner' })).toBeTruthy();
  });

  it('shows the not-found page for unknown locations', async () => {
    renderAt('/something-else', 'anonymous'); expect(await screen.findByRole('heading', { name: "This page isn't here" })).toBeTruthy();
  });
});
