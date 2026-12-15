import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RemindersSettings } from './RemindersSettings';

const mocks = vi.hoisted(() => ({ preferences: vi.fn(), savePreferences: vi.fn(), reload: vi.fn(), dismiss: vi.fn() }));
vi.mock('./reminders-api', () => ({ reminderApi: { preferences: mocks.preferences, savePreferences: mocks.savePreferences } }));
vi.mock('./RemindersProvider', () => ({ useReminders: () => ({ items: [], inboxError: false, dismiss: mocks.dismiss, reload: mocks.reload }) }));

const initial = {
  modules: { tasks: false, timetable: false, water: false, sleep: false },
  taskMinutes: 30, timetableMinutes: 15, waterMinutes: 60, sleepMinutes: 30,
  preferredBedtime: '22:30', quietStart: '23:00', quietEnd: '06:00', timezone: 'Asia/Colombo',
};

describe('RemindersSettings controls', () => {
  beforeEach(() => {
    mocks.preferences.mockReset().mockResolvedValue({ preferences: initial });
    mocks.savePreferences.mockReset().mockResolvedValue({ preferences: { ...initial, modules: { ...initial.modules, tasks: true } } });
    mocks.reload.mockReset();
  });

  it('uses accessible toggles and persists changes only after explicit save', async () => {
    const user = userEvent.setup();
    render(<RemindersSettings />);
    const taskSwitch = await screen.findByRole('switch', { name: 'Task deadlines reminders' });
    expect(taskSwitch.getAttribute('aria-checked')).toBe('false');
    await user.click(taskSwitch);
    expect(taskSwitch.getAttribute('aria-checked')).toBe('true');
    expect(mocks.savePreferences).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Save reminder settings' }));
    await waitFor(() => expect(mocks.savePreferences).toHaveBeenCalledWith({ modules: { tasks: true } }));
    expect(mocks.reload).toHaveBeenCalledOnce();
  });
});
