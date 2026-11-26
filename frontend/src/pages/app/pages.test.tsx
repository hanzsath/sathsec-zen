import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { AuthContext, type AuthContextValue } from '../../auth/auth-context';
import { DashboardPage } from '../../features/dashboard/DashboardPage';
import { NotFoundPage } from './NotFoundPage';
import { SettingsPage } from './SettingsPage';
import { SleepPage } from './SleepPage';
import { TasksPage } from './TasksPage';
import { TimetablePage } from './TimetablePage';
import { WaterPage } from './WaterPage';

const auth: AuthContextValue = { account: { id: 'owner', username: 'owner' }, state: 'authenticated', login: async () => {}, logout: async () => {}, initialize: async () => {} };
function withProviders(children: ReactNode) { return render(<AuthContext.Provider value={auth}><MemoryRouter>{children}</MemoryRouter></AuthContext.Provider>); }

describe('M3 page foundations', () => {
  it.each([[TasksPage, 'Tasks'], [TimetablePage, 'Timetable'], [WaterPage, 'Water Tracker'], [SleepPage, 'Sleep Tracker'], [SettingsPage, 'Settings']] as const)('%s presents an honest empty/unavailable state', (Page, heading) => {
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
