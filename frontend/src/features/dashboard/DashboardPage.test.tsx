import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardPage } from './DashboardPage';

const { apiRequest } = vi.hoisted(() => ({ apiRequest: vi.fn() }));
vi.mock('../../services/api', () => ({ apiRequest }));

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter><DashboardPage /></MemoryRouter></QueryClientProvider>);
}
const emptySummary = {
  date: '2026-12-14', timezone: 'Asia/Colombo',
  tasks: { counts: { dueToday: 0, completedToday: 0, pendingToday: 0, overdue: 0 }, today: [], actionable: [] },
  timetable: [], water: { today: { totalMl: 0, goalMl: null }, history: Array.from({ length: 7 }, (_, index) => ({ date: `2026-12-${String(8 + index).padStart(2, '0')}`, totalMl: 0, goalMl: null })), unresolvedLegacyEntries: 0, progressPercent: null },
  training: { week: { from: '2026-12-14', to: '2026-12-20' }, total: 0, completed: 0, partial: 0, calisthenics: 0, yoga: 0, latest: null },
  knowledge: { activeArticles: 0, favorites: 0, recent: [] },
  sleep: { lastMain: null, todayHasRecords: false, todayTotalMinutes: 0, goalMinutes: 480, progressPercent: null },
};

describe('DashboardPage', () => {
  beforeEach(() => apiRequest.mockReset());

  it('shows loading and an explicit retryable failure state', async () => {
    let reject!: (reason: Error) => void;
    apiRequest.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    renderPage();
    expect(screen.getByRole('status', { name: 'Loading your dashboard…' })).toBeTruthy();
    reject(new Error('offline'));
    expect(await screen.findByRole('heading', { name: 'Dashboard could not load' })).toBeTruthy();
    apiRequest.mockResolvedValueOnce(emptySummary);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: /Good (morning|afternoon|evening)/ })).toBeTruthy();
  });

  it('renders honest empty states, accessible water history and the Colombo date', async () => {
    apiRequest.mockResolvedValue(emptySummary);
    renderPage();
    expect(await screen.findByRole('heading', { name: /Good (morning|afternoon|evening)/ })).toBeTruthy();
    expect(screen.getByText('No tasks are scheduled for today.')).toBeTruthy();
    expect(screen.getByText('No activities are scheduled for today.')).toBeTruthy();
    expect(screen.getByText('Daily goal not set')).toBeTruthy();
    expect(screen.getByRole('img', { name: /Water intake for the seven days through today/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Notifications/ })).toBeNull();
    expect(screen.getByText('Your Knowledge Base has no active articles yet.')).toBeTruthy();
    expect(apiRequest).toHaveBeenCalledWith('/dashboard/summary');
  });

  it('shows dashboard data without rendering private article bodies', async () => {
    apiRequest.mockResolvedValue({ ...emptySummary,
      tasks: { counts: { dueToday: 3, completedToday: 1, pendingToday: 2, overdue: 1 }, today: [{ id: 't1', title: 'Review notes', status: 'PENDING', scheduledDate: '2026-12-14', deadline: null, priority: 'MEDIUM' }], actionable: [] },
      timetable: [{ id: 'slot', title: 'Yoga', startTime: '18:00', endTime: '19:00', status: 'PENDING', recorded: false, elapsedUnrecorded: false, state: 'UPCOMING' }],
      knowledge: { activeArticles: 7, favorites: 2, recent: [{ id: 'a1', title: 'Colombo notes', updatedAt: '2026-12-14T03:00:00Z', category: { id: 'c1', name: 'Learning' }, markdownBody: 'PRIVATE BODY MUST NOT APPEAR' }] },
    });
    renderPage();
    expect(await screen.findByText('Review notes')).toBeTruthy();
    expect(screen.getByText('Yoga')).toBeTruthy();
    expect(screen.getByText('Colombo notes')).toBeTruthy();
    expect(screen.queryByText('PRIVATE BODY MUST NOT APPEAR')).toBeNull();
    expect(screen.getByRole('link', { name: /Colombo notes/ }).getAttribute('href')).toBe('/knowledge?article=a1');
  });
});
