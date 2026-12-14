import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SleepPage } from './SleepPage';

const mocks = vi.hoisted(() => ({ overview: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), setGoal: vi.fn() }));
vi.mock('../../features/sleep/sleep-api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../features/sleep/sleep-api')>()), sleepApi: { overview: mocks.overview, create: mocks.create, update: mocks.update, remove: mocks.remove, setGoal: mocks.setGoal } }));

const summary = { date: '2026-12-14', timezone: 'Asia/Colombo', today: { date: '2026-12-14', entries: [], hasRecords: false, overlapCount: 0, totalMinutes: 0, mainMinutes: 0, napMinutes: 0, goal: { minutes: 480, effectiveDate: null, source: 'default' }, progressPercent: null }, lastMain: null, latestQuality: null, goalMinutes: 480, history: Array.from({ length: 7 }, (_, index) => ({ date: `2026-12-${String(8 + index).padStart(2, '0')}`, mainMinutes: 0, napMinutes: 0, totalMinutes: 0, hasRecords: false, overlapCount: 0 })), entries: [], weeklyAverageMinutes: null, recordedDays: 0 };
function renderPage() { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render(<QueryClientProvider client={client}><MemoryRouter><SleepPage /></MemoryRouter></QueryClientProvider>); }
afterEach(cleanup);
describe('Sleep Tracker page', () => {
  it('shows truthful empty data, Colombo goal and accessible seven-day history', async () => {
    mocks.overview.mockResolvedValue(summary);
    renderPage();
    expect(await screen.findByText('No main sleep recorded yet')).toBeTruthy();
    expect(screen.getByText('0 of 7 days with records')).toBeTruthy();
    expect(screen.getByRole('img', { name: /Sleep duration for seven Colombo dates/ })).toBeTruthy();
    expect(screen.getByText('No sleep entries in the past seven days.')).toBeTruthy();
  });
  it('provides separate main-sleep and nap forms while distinguishing unknown awake time', async () => {
    mocks.overview.mockResolvedValue(summary);
    renderPage();
    await screen.findByText('No main sleep recorded yet');
    await userEvent.click(screen.getByRole('button', { name: 'Log nap' }));
    expect(screen.getByRole('heading', { name: 'Log a nap' })).toBeTruthy();
    expect((screen.getByLabelText('Awake minutes') as HTMLInputElement).value).toBe('');
    expect(screen.getByText('Leave blank if unknown; enter 0 when none.')).toBeTruthy();
  });
});
