/* eslint-disable @typescript-eslint/no-explicit-any */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../services/api';
import { TimetablePage } from './TimetablePage';

const mocks = vi.hoisted(() => ({
  response: null as any,
  summary: null as any,
  current: null as any,
  execution: null as any,
  categories: null as any,
  createMutate: vi.fn(), updateMutate: vi.fn(), removeMutate: vi.fn(), recordMutate: vi.fn(), updateOccurrenceMutate: vi.fn(), refetch: vi.fn(),
}));

vi.mock('./timetable-hooks', () => ({
  useTimetable: () => mocks.response,
  useTimetableSummary: () => mocks.summary,
  useCurrentAndNext: () => mocks.current,
  useDailyExecution: () => mocks.execution,
  useActivityCategories: () => mocks.categories,
  useCreateActivity: () => ({ mutate: mocks.createMutate, isPending: false }),
  useUpdateActivity: () => ({ mutate: mocks.updateMutate, isPending: false }),
  useRemoveActivity: () => ({ mutate: mocks.removeMutate, isPending: false }),
  useRecordExecution: () => ({ mutate: mocks.recordMutate, isPending: false }),
  useUpdateExecution: () => ({ mutate: mocks.updateOccurrenceMutate, isPending: false }),
}));

const activity = {
  id: 'activity-one', versionId: 'version-one', title: 'Focus block', description: 'Quiet work', weekdays: [1, 3] as const,
  startTime: '09:00', endTime: '10:00', category: null, color: '#FBBF24' as const, enabled: true,
  effectiveStart: '2026-11-23', effectiveEnd: null, createdAt: '2026-11-23T00:00:00.000Z', updatedAt: '2026-11-23T00:00:00.000Z',
};
const occurrence = { ...activity, date: '2026-11-26' };

function setLoadedResponse() {
  mocks.response = { isPending: false, isError: false, refetch: mocks.refetch, data: {
    view: 'week', timezone: 'Asia/Colombo', date: '2026-11-26', weekStart: '2026-11-23', weekEnd: '2026-11-29',
    activities: [activity],
    days: [1, 2, 3, 4, 5, 6, 7].map((weekday, index) => ({ date: `2026-11-${String(23 + index).padStart(2, '0')}`, weekday, activities: weekday === 4 ? [occurrence] : [] })),
    day: { date: '2026-11-26', weekday: 4, activities: [occurrence] },
  } };
  mocks.summary = { isPending: false, isError: false, refetch: mocks.refetch, data: { summary: {
    date: '2026-11-26', timezone: 'Asia/Colombo', activitiesToday: 1, activitiesThisWeek: 2, scheduledMinutesToday: 60,
    scheduledMinutesWeek: 120, scheduledHoursToday: 1, scheduledHoursWeek: 2,
  } } };
  mocks.current = { data: { timezone: 'Asia/Colombo', date: '2026-11-26', localTime: '09:30', current: occurrence, next: null } };
  mocks.execution = { isPending: false, isError: false, refetch: mocks.refetch, data: { date: '2026-11-26', timezone: 'Asia/Colombo', activities: [] } };
  mocks.categories = { isError: false, data: { items: [] }, refetch: mocks.refetch };
}

beforeEach(() => {
  setLoadedResponse();
  mocks.createMutate.mockReset(); mocks.updateMutate.mockReset(); mocks.removeMutate.mockReset(); mocks.recordMutate.mockReset(); mocks.updateOccurrenceMutate.mockReset(); mocks.refetch.mockReset();
});

describe('TimetablePage', () => {
  it('renders real weekly summary values and the full Monday-to-Sunday schedule view', () => {
    render(<TimetablePage />);
    expect(screen.getByRole('heading', { name: 'My Timetable' })).toBeTruthy();
    expect(screen.getByText('Scheduled this week')).toBeTruthy();
    expect(screen.getByText('2h')).toBeTruthy();
    expect(screen.getByRole('region', { name: /weekly schedule/i })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /focus block/i }).length).toBeGreaterThan(0);
    expect(document.querySelector('.timetable-block')?.getAttribute('style')).toContain('top: 135px');
    expect(document.querySelector('.timetable-block')?.getAttribute('style')).toContain('height: 45px');
    expect(screen.getByText('Monday through Sunday')).toBeTruthy();
    expect(screen.getByText('Showing 06:00–24:00')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Full 24 hours' }));
    expect(screen.getByText('Full 24-hour view')).toBeTruthy();
    expect(screen.getByText('00:00')).toBeTruthy();
  });

  it('switches to the daily agenda and shows current activity status', async () => {
    const user = userEvent.setup();
    render(<TimetablePage />);
    await user.click(screen.getByRole('tab', { name: 'Daily' }));
    expect(screen.getByRole('heading', { name: 'Daily agenda' })).toBeTruthy();
    expect(screen.getAllByText('In progress').length).toBeGreaterThan(0);
    expect(screen.getByText('Quiet work')).toBeTruthy();
  });

  it('records an explicit daily outcome from the execution view', async () => {
    mocks.execution.data.activities = [{ id: null, routineId: activity.id, versionId: activity.versionId, occurrenceDate: '2026-11-26', scheduledDate: '2026-11-26', title: activity.title, legacyTitleFallback: false, startTime: '09:00', endTime: '10:00', plannedMinutes: 60, status: 'PENDING', recorded: false, actualStartAt: null, actualEndAt: null, actualMinutes: null, outcomeRecordedAt: null, notes: null, updatedAt: null, elapsedUnrecorded: true }];
    const user = userEvent.setup(); render(<TimetablePage />);
    await user.click(screen.getByRole('tab', { name: 'Daily' }));
    expect(await screen.findByRole('heading', { name: 'Daily execution' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Record outcome' }));
    expect(mocks.recordMutate).toHaveBeenCalledWith(expect.objectContaining({ versionId: activity.versionId, occurrenceDate: '2026-11-26', scheduledDate: '2026-11-26', status: 'COMPLETED' }), expect.any(Object));
  });

  it('shows an honest empty state when there are no recurring activities', () => {
    mocks.response.data.activities = [];
    mocks.response.data.days = mocks.response.data.days.map((day: any) => ({ ...day, activities: [] }));
    mocks.summary.data.summary.activitiesToday = 0;
    mocks.summary.data.summary.scheduledMinutesToday = 0;
    mocks.summary.data.summary.scheduledMinutesWeek = 0;
    render(<TimetablePage />);
    expect(screen.getByText('Your week is open')).toBeTruthy();
    expect(screen.queryByText('2h')).toBeNull();
  });

  it('validates the activity form before submitting and keeps the dialog open', async () => {
    const user = userEvent.setup();
    render(<TimetablePage />);
    await user.click(screen.getByRole('button', { name: /new activity/i }));
    await user.type(screen.getByLabelText('Activity title'), 'New routine');
    fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '22:00' } });
    fireEvent.change(screen.getByLabelText('End time'), { target: { value: '05:00' } });
    await user.click(screen.getByRole('button', { name: 'Create activity' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Activities cannot cross midnight');
    expect(mocks.createMutate).not.toHaveBeenCalled();
  });

  it('surfaces overlap feedback from the API and allows a retry', async () => {
    const user = userEvent.setup();
    mocks.createMutate.mockImplementation((_input: unknown, options: any) => options.onError(new ApiError(409, 'SCHEDULE_OVERLAP', 'conflict')));
    render(<TimetablePage />);
    await user.click(screen.getByRole('button', { name: /new activity/i }));
    await user.type(screen.getByLabelText('Activity title'), 'New routine');
    await user.click(screen.getByRole('button', { name: 'Create activity' }));
    expect((await screen.findByRole('alert')).textContent).toContain('overlaps another enabled activity');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('requires explicit confirmation before removing an activity', async () => {
    const user = userEvent.setup();
    render(<TimetablePage />);
    await user.click(screen.getByRole('button', { name: 'Delete Focus block from the timetable' }));
    expect(screen.getByRole('dialog', { name: 'Delete this activity?' })).toBeTruthy();
    expect(screen.getByText(/historical schedule information will be preserved/i)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Delete activity' }));
    await waitFor(() => expect(mocks.removeMutate).toHaveBeenCalledWith(activity, expect.any(Object)));
  });

  it('renders archived historical entries read-only rather than offering an edit action', () => {
    const archivedOccurrence = { ...occurrence, archived: true };
    mocks.response.data.days[3].activities = [archivedOccurrence];
    mocks.response.data.activities = [{ ...activity, archived: true }];
    mocks.response.data.day.activities = [archivedOccurrence];
    mocks.summary.data.summary.activitiesToday = 0;
    mocks.current.data.current = null;
    render(<TimetablePage />);
    const block = document.querySelector('.timetable-block') as HTMLButtonElement;
    expect(block.disabled).toBe(true);
    expect(screen.getByRole('heading', { name: 'Focus block' })).toBeTruthy();
    expect(screen.getByText('Archived · read-only')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Edit Focus block' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Disable' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Enable' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete Focus block from the timetable' })).toBeNull();
  });

  it('retains management controls for active and disabled non-archived definitions', () => {
    const disabledActivity = { ...activity, id: 'activity-two', title: 'Rest block', enabled: false };
    mocks.response.data.activities = [activity, disabledActivity];
    render(<TimetablePage />);
    const activeRow = screen.getByRole('heading', { name: 'Focus block' }).closest<HTMLElement>('.timetable-activity-row')!;
    const disabledRow = screen.getByRole('heading', { name: 'Rest block' }).closest<HTMLElement>('.timetable-activity-row')!;
    expect(within(activeRow).getByRole('button', { name: 'Disable' })).toBeTruthy();
    expect(within(disabledRow).getByRole('button', { name: 'Enable' })).toBeTruthy();
    expect(within(activeRow).getByRole('button', { name: 'Edit Focus block' })).toBeTruthy();
    expect(within(disabledRow).getByRole('button', { name: 'Edit Rest block' })).toBeTruthy();
    expect(within(activeRow).getByRole('button', { name: 'Delete Focus block from the timetable' })).toBeTruthy();
    expect(within(disabledRow).getByRole('button', { name: 'Delete Rest block from the timetable' })).toBeTruthy();
  });

  it('keeps historical date navigation and weekly/daily views available', async () => {
    const user = userEvent.setup();
    render(<TimetablePage />);
    const dateInput = screen.getByLabelText('Choose date') as HTMLInputElement;
    fireEvent.change(dateInput, { target: { value: '2026-11-12' } });
    expect(dateInput.value).toBe('2026-11-12');
    await user.click(screen.getByRole('button', { name: 'Previous week' }));
    expect(dateInput.value).toBe('2026-11-05');
    expect(screen.getByRole('region', { name: /weekly schedule/i })).toBeTruthy();
    await user.click(screen.getByRole('tab', { name: 'Daily' }));
    expect(screen.getByRole('heading', { name: 'Daily agenda' })).toBeTruthy();
  });

  it('reports session expiry from an authenticated mutation', async () => {
    const user = userEvent.setup();
    mocks.createMutate.mockImplementation((_input: unknown, options: any) => options.onError(new ApiError(401, 'UNAUTHENTICATED', 'no session')));
    render(<TimetablePage />);
    await user.click(screen.getByRole('button', { name: /new activity/i }));
    await user.type(screen.getByLabelText('Activity title'), 'New routine');
    await user.click(screen.getByRole('button', { name: 'Create activity' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Your session has expired');
  });
});
