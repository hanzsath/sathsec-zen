import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '../../auth/auth-context';
import { reminderApi } from './reminders-api';
import { RemindersProvider } from './RemindersProvider';

vi.mock('./reminders-api', () => ({ reminderApi: { preferences: vi.fn(), savePreferences: vi.fn(), evaluate: vi.fn(), list: vi.fn(), dismiss: vi.fn() } }));
const prefs = (enabled: boolean) => ({ preferences: { modules: { tasks: enabled, timetable: false, water: false, sleep: false }, taskMinutes: 30, timetableMinutes: 15, waterMinutes: 60, sleepMinutes: 30, preferredBedtime: '22:30', quietStart: '23:00', quietEnd: '06:00', timezone: 'Asia/Colombo' } });
const auth = (state: AuthContextValue['state'] = 'authenticated'): AuthContextValue => ({ account: state === 'authenticated' ? { id: 'owner', username: 'owner' } : null, state, login: vi.fn(), logout: vi.fn(), initialize: vi.fn() });

describe('reminder shell provider', () => {
  beforeEach(() => { vi.clearAllMocks(); vi.mocked(reminderApi.preferences).mockResolvedValue(prefs(false)); vi.mocked(reminderApi.evaluate).mockResolvedValue({ created: [] }); vi.mocked(reminderApi.list).mockResolvedValue({ items: [], nextCursor: null }); });

  it('does not evaluate when all modules are disabled', async () => {
    render(<AuthContext.Provider value={auth()}><RemindersProvider><h1>Workspace</h1></RemindersProvider></AuthContext.Provider>);
    await screen.findByRole('heading', { name: 'Workspace' });
    await waitFor(() => expect(reminderApi.preferences).toHaveBeenCalledOnce());
    expect(reminderApi.evaluate).not.toHaveBeenCalled();
  });

  it('evaluates enabled preferences and presents a returned reminder once', async () => {
    vi.mocked(reminderApi.preferences).mockResolvedValue(prefs(true));
    vi.mocked(reminderApi.evaluate).mockResolvedValue({ created: [{ id: 'n1', type: 'TASK_DEADLINE', title: 'Task deadline approaching', body: 'Prepare notes is due soon.', href: '/tasks' }] });
    render(<AuthContext.Provider value={auth()}><RemindersProvider><h1>Workspace</h1></RemindersProvider></AuthContext.Provider>);
    expect(await screen.findByText('Task deadline approaching')).toBeTruthy();
    expect(reminderApi.evaluate).toHaveBeenCalledOnce();
    expect(screen.getByRole('link', { name: 'Open Tasks' }).getAttribute('href')).toBe('/tasks');
  });

  it('dismisses the persisted item and removes its toast', async () => {
    vi.mocked(reminderApi.preferences).mockResolvedValue(prefs(true));
    vi.mocked(reminderApi.evaluate).mockResolvedValue({ created: [{ id: 'n1', type: 'TASK_DEADLINE', title: 'Task deadline approaching', body: 'Prepare notes is due soon.', href: '/tasks' }] });
    vi.mocked(reminderApi.dismiss).mockResolvedValue(undefined);
    render(<AuthContext.Provider value={auth()}><RemindersProvider><h1>Workspace</h1></RemindersProvider></AuthContext.Provider>);
    await screen.findByText('Task deadline approaching');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss reminder' }));
    await waitFor(() => expect(reminderApi.dismiss).toHaveBeenCalledWith('n1'));
    await waitFor(() => expect(screen.queryByText('Task deadline approaching')).toBeNull());
  });

  it('removes a visible toast when its module is disabled in Settings', async () => {
    vi.mocked(reminderApi.preferences).mockResolvedValue(prefs(true));
    vi.mocked(reminderApi.evaluate).mockResolvedValue({ created: [{ id: 'n1', type: 'TASK_DEADLINE', title: 'Task deadline approaching', body: 'Prepare notes is due soon.', href: '/tasks' }] });
    render(<AuthContext.Provider value={auth()}><RemindersProvider><h1>Workspace</h1></RemindersProvider></AuthContext.Provider>);
    await screen.findByText('Task deadline approaching');
    vi.mocked(reminderApi.preferences).mockResolvedValue(prefs(false));
    fireEvent(window, new Event('zen:reminders-preferences-updated'));
    await waitFor(() => expect(screen.queryByText('Task deadline approaching')).toBeNull());
  });
});
