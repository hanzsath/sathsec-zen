import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthContext, type AuthContextValue } from '../../auth/auth-context';
import { DashboardPage } from '../../features/dashboard/DashboardPage';
import { NotFoundPage } from './NotFoundPage';
import { SettingsPage } from './SettingsPage';
import { SleepPage } from './SleepPage';
import { TimetablePage } from './TimetablePage';
import { WaterPage } from './WaterPage';

vi.mock('../../features/water/water-hooks', () => ({
  useWaterDay: () => ({ isPending: true, isError: false, data: undefined, refetch: vi.fn() }),
  useWaterUnresolved: () => ({ isPending: true, isError: false, data: undefined, refetch: vi.fn() }),
  useCreateWaterEntry: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateWaterEntry: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteWaterEntry: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSetWaterGoal: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useAttributeWaterEntry: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

const auth: AuthContextValue = { account: { id: 'owner', username: 'owner' }, state: 'authenticated', login: async () => {}, logout: async () => {}, initialize: async () => {} };
function withProviders(children: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}><AuthContext.Provider value={auth}><MemoryRouter>{children}</MemoryRouter></AuthContext.Provider></QueryClientProvider>);
}

describe('M3 page foundations', () => {
  it.each([[TimetablePage, 'My Timetable'], [WaterPage, 'Water Tracker'], [SleepPage, 'Sleep Tracker'], [SettingsPage, 'Settings']] as const)('%s presents an honest empty/unavailable state', (Page, heading) => {
    withProviders(<Page />); expect(screen.getByRole('heading', { name: heading, level: 1 })).toBeTruthy();
  });

  it('shows unavailable dashboard summaries instead of invented statistics', () => {
    withProviders(<DashboardPage />);
    expect(screen.getByRole('heading', { name: 'Welcome back, owner' })).toBeTruthy();
    expect(screen.getByText('No task data yet')).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'Water progress not available yet' }).getAttribute('aria-valuenow')).toBeNull();
  });

  it('provides a styled not-found destination', () => {
    withProviders(<NotFoundPage />); expect(screen.getByRole('heading', { name: "This page isn't here" })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to your workspace' })).toBeTruthy();
  });
});
