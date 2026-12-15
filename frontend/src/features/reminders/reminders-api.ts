import { apiRequest } from '../../services/api';

export type ReminderPreferences = {
  modules: { tasks: boolean; timetable: boolean; water: boolean; sleep: boolean };
  taskMinutes: number; timetableMinutes: number; waterMinutes: number; sleepMinutes: number;
  preferredBedtime: string; quietStart: string; quietEnd: string; timezone: string;
};
export type ReminderPreferencePatch = Partial<Omit<ReminderPreferences, 'modules' | 'timezone'>> & { modules?: Partial<ReminderPreferences['modules']> };
export type ReminderItem = { id: string; type: string; title: string; body: string; createdAt: string; readAt: string | null; dismissedAt: string | null; href: string; active: boolean };

function writablePreferencePatch(preferences: ReminderPreferencePatch): ReminderPreferencePatch {
  return {
    ...(preferences.modules === undefined ? {} : { modules: preferences.modules }),
    ...(['taskMinutes', 'timetableMinutes', 'waterMinutes', 'sleepMinutes', 'preferredBedtime', 'quietStart', 'quietEnd'] as const)
      .reduce((fields, key) => preferences[key] === undefined ? fields : { ...fields, [key]: preferences[key] }, {}),
  };
}

export const reminderApi = {
  preferences: () => apiRequest<{ preferences: ReminderPreferences }>('/notifications/preferences'),
  savePreferences: (preferences: ReminderPreferencePatch) => apiRequest<{ preferences: ReminderPreferences }>('/notifications/preferences', { method: 'PUT', body: JSON.stringify(writablePreferencePatch(preferences)) }),
  evaluate: () => apiRequest<{ created: Array<Pick<ReminderItem, 'id' | 'type' | 'title' | 'body' | 'href'>> }>('/notifications/evaluate', { method: 'POST', body: '{}' }),
  list: () => apiRequest<{ items: ReminderItem[]; nextCursor: string | null }>('/notifications?limit=20'),
  dismiss: (id: string) => apiRequest<void>(`/notifications/${id}/dismiss`, { method: 'POST', body: JSON.stringify({ confirm: true }) }),
};
