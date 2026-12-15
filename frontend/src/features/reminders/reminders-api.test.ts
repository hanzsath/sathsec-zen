import { describe, expect, it, vi } from 'vitest';
import { apiRequest } from '../../services/api';
import { reminderApi } from './reminders-api';

vi.mock('../../services/api', () => ({ apiRequest: vi.fn() }));

describe('reminder preferences API serialization', () => {
  it('sends only writable preference fields and leaves response metadata out', async () => {
    const preferences = { modules: { tasks: false, timetable: false, water: false, sleep: false }, taskMinutes: 30, timetableMinutes: 15, waterMinutes: 60, sleepMinutes: 30, preferredBedtime: '22:30', quietStart: '23:00', quietEnd: '06:00', timezone: 'Asia/Colombo' };
    vi.mocked(apiRequest).mockResolvedValue({ preferences });
    await reminderApi.savePreferences(preferences);
    const init = vi.mocked(apiRequest).mock.calls[0]?.[1];
    expect(init?.method).toBe('PUT');
    expect(JSON.parse(String(init?.body))).toEqual({ modules: preferences.modules, taskMinutes: 30, timetableMinutes: 15, waterMinutes: 60, sleepMinutes: 30, preferredBedtime: '22:30', quietStart: '23:00', quietEnd: '06:00' });
  });
});
