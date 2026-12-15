/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  notificationPreference: { findMany: vi.fn(), upsert: vi.fn() },
  appSettings: { findUnique: vi.fn(), upsert: vi.fn() },
  task: { findMany: vi.fn(), findFirst: vi.fn() },
  notification: { createMany: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  waterEntry: { findFirst: vi.fn() },
  routineVersion: { findMany: vi.fn(), findFirst: vi.fn() },
  routineOccurrence: { findFirst: vi.fn() },
  transaction: vi.fn(),
}));
vi.mock('../../db/prisma.js', () => ({ prisma: {
  notificationPreference: db.notificationPreference, appSettings: db.appSettings, task: db.task,
  notification: db.notification, waterEntry: db.waterEntry, routineVersion: db.routineVersion,
  routineOccurrence: db.routineOccurrence, $transaction: db.transaction,
} }));
vi.mock('../timetable/service.js', () => ({ getDailyExecution: vi.fn() }));
vi.mock('../water/service.js', () => ({ getWaterDay: vi.fn() }));

import { NotificationType } from '@prisma/client';
import { getWaterDay } from '../water/service.js';
import { evaluateReminders, getPreferences, savePreferences } from './service.js';

describe('reminder persistence service with mocked storage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.notificationPreference.findMany.mockResolvedValue([]);
    db.appSettings.findUnique.mockResolvedValue(null);
    db.transaction.mockImplementation((callback: (transaction: any) => unknown) => callback({
      $queryRaw: vi.fn(), notificationPreference: db.notificationPreference, appSettings: db.appSettings,
      task: db.task, waterEntry: db.waterEntry, routineVersion: db.routineVersion,
      routineOccurrence: db.routineOccurrence, notification: db.notification,
    }));
  });

  it('treats missing rows as disabled and does not create preferences on read or evaluation', async () => {
    const prefs = await getPreferences('account-1');
    expect(prefs.modules).toEqual({ tasks: false, timetable: false, water: false, sleep: false });
    const result = await evaluateReminders('account-1', new Date('2026-12-14T05:30:00Z'));
    expect(result.created).toEqual([]);
    expect(db.notificationPreference.upsert).not.toHaveBeenCalled();
    expect(db.transaction).toHaveBeenCalledOnce();
  });

  it('rechecks an eligible task under the account lock and relies on unique-key insert deduplication', async () => {
    db.notificationPreference.findMany.mockResolvedValue([{ type: NotificationType.TASK_DEADLINE, enabled: true, intervalMinutes: 30, quietStart: null, quietEnd: null }]);
    const deadline = new Date('2026-12-14T06:00:00Z');
    db.task.findMany.mockResolvedValue([{ id: '00000000-0000-4000-8000-000000000001', title: 'Review notes', deadline }]);
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'task-1' }]),
      notificationPreference: db.notificationPreference, appSettings: db.appSettings,
      task: { findMany: db.task.findMany },
      notification: { createMany: vi.fn().mockResolvedValue({ count: 1 }), findUnique: vi.fn().mockResolvedValue({ id: 'notification-1' }) },
    };
    db.transaction.mockImplementation((callback: (transaction: typeof tx) => unknown) => callback(tx));
    const result = await evaluateReminders('account-1', new Date('2026-12-14T05:30:00Z'));
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(tx.notification.createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true }));
    expect(result.created).toHaveLength(1);
    expect(result.created[0]?.href).toBe('/tasks');
  });

  it('does not present an item when its unique reminder identity already exists', async () => {
    db.notificationPreference.findMany.mockResolvedValue([{ type: NotificationType.TASK_DEADLINE, enabled: true, intervalMinutes: 30, quietStart: null, quietEnd: null }]);
    const deadline = new Date('2026-12-14T06:00:00Z');
    db.task.findMany.mockResolvedValue([{ id: '00000000-0000-4000-8000-000000000001', title: 'Review notes', deadline }]);
    const tx = { $queryRaw: vi.fn().mockResolvedValue([{ id: 'task-1' }]), notificationPreference: db.notificationPreference, appSettings: db.appSettings, task: { findMany: db.task.findMany }, notification: { createMany: vi.fn().mockResolvedValue({ count: 0 }), findUnique: vi.fn() } };
    db.transaction.mockImplementation((callback: (transaction: typeof tx) => unknown) => callback(tx));
    const result = await evaluateReminders('account-1', new Date('2026-12-14T05:30:00Z'));
    expect(result.created).toEqual([]);
    expect(tx.notification.findUnique).not.toHaveBeenCalled();
  });

  it('persists preferences only after explicit save and scopes each module row to the owner', async () => {
    const tx = { $queryRaw: vi.fn(), notificationPreference: { findMany: vi.fn().mockResolvedValue([]), upsert: vi.fn() }, appSettings: { findUnique: vi.fn().mockResolvedValue(null), upsert: vi.fn() } };
    db.transaction.mockImplementation((callback: (transaction: typeof tx) => unknown) => callback(tx));
    await savePreferences('account-1', { modules: { tasks: false, timetable: true, water: false, sleep: true }, taskMinutes: 30, timetableMinutes: 15, waterMinutes: 60, sleepMinutes: 30, preferredBedtime: '22:30', quietStart: '23:00', quietEnd: '06:00' });
    expect(tx.notificationPreference.upsert).toHaveBeenCalledTimes(4);
    expect(tx.notificationPreference.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { accountId_type: { accountId: 'account-1', type: NotificationType.TASK_DEADLINE } }, create: expect.objectContaining({ accountId: 'account-1', enabled: false }) }));
    expect(tx.appSettings.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { accountId: 'account-1' } }));
  });

  it('dismisses pending module notifications when reminders are explicitly disabled without deleting history', async () => {
    db.notificationPreference.findMany.mockResolvedValue([{ type: NotificationType.TASK_DEADLINE, enabled: true, intervalMinutes: 30, quietStart: null, quietEnd: null }]);
    const tx = { $queryRaw: vi.fn(), notificationPreference: db.notificationPreference, appSettings: db.appSettings, notification: db.notification };
    db.transaction.mockImplementation((callback: (transaction: typeof tx) => unknown) => callback(tx));
    await savePreferences('account-1', { modules: { tasks: false } });
    expect(tx.notification.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { accountId: 'account-1', type: NotificationType.TASK_DEADLINE, dismissedAt: null }, data: expect.objectContaining({ dismissedAt: expect.any(Date), readAt: expect.any(Date) }) }));
  });

  it('uses the active-window anchor and creates only the current Water slot after 60 minutes', async () => {
    db.notificationPreference.findMany.mockResolvedValue([{ type: NotificationType.WATER_REMINDER, enabled: true, intervalMinutes: 60, quietStart: null, quietEnd: null }]);
    vi.mocked(getWaterDay).mockResolvedValue({ goal: { amountMl: 2000 }, totalMl: 0 } as any);
    db.waterEntry.findFirst.mockResolvedValue(null);
    const tx = { $queryRaw: vi.fn(), notificationPreference: db.notificationPreference, appSettings: db.appSettings, waterEntry: db.waterEntry, notification: { createMany: vi.fn().mockResolvedValue({ count: 1 }), findUnique: vi.fn().mockResolvedValue({ id: 'water-notification' }) } };
    db.transaction.mockImplementation((callback: (transaction: typeof tx) => unknown) => callback(tx));
    expect((await evaluateReminders('account-1', new Date('2026-12-14T01:00:00Z'))).created).toHaveLength(0); // 06:30 Colombo; still within the first hour.
    const result = await evaluateReminders('account-1', new Date('2026-12-14T01:30:00Z')); // 07:00 Colombo; slot 1 is current.
    expect(result.created).toHaveLength(1);
    expect(result.created[0]?.href).toBe('/water');
  });
});
