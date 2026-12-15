/* eslint-disable @typescript-eslint/no-explicit-any */
import { NotificationType, Prisma, type PrismaClient } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { HttpError } from '../../middleware/errors.js';
import { APPLICATION_TIME_ZONE, addCalendarDays, currentSriLankaDate, dateTimeInZone, sriLankaTimeForInstant } from '../../shared/tracking-time.js';
import { getDailyExecution } from '../timetable/service.js';
import { getWaterDay } from '../water/service.js';
import { isQuietTime, waterSlot } from './rules.js';

const MODULES = {
  tasks: { type: NotificationType.TASK_DEADLINE, title: 'Task deadline approaching', interval: 30, href: '/tasks' },
  timetable: { type: NotificationType.UPCOMING_ACTIVITY, title: 'Upcoming activity', interval: 15, href: '/timetable' },
  water: { type: NotificationType.WATER_REMINDER, title: 'Water reminder', interval: 60, href: '/water' },
  sleep: { type: NotificationType.BEDTIME_REMINDER, title: 'Bedtime reminder', interval: 30, href: '/sleep' },
} as const;
type ModuleKey = keyof typeof MODULES;
const TYPE_TO_MODULE = Object.fromEntries(Object.entries(MODULES).map(([key, value]) => [value.type, key])) as Record<string, ModuleKey | undefined>;
const timeValue = (value: Date | null | undefined, fallback: string) => value ? value.toISOString().slice(11, 16) : fallback;

async function lockAccount(tx: any, accountId: string): Promise<void> {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM accounts WHERE id = ${accountId}::uuid FOR UPDATE`);
}

function parseTime(value: Date | null | undefined, fallback: string): string {
  return timeValue(value, fallback);
}

type PreferenceReader = Pick<PrismaClient, 'notificationPreference' | 'appSettings'>;
export async function getPreferences(accountId: string, database: PreferenceReader = prisma) {
  const [preferences, settings] = await Promise.all([
    database.notificationPreference.findMany({ where: { accountId, type: { in: Object.values(MODULES).map((item) => item.type) } }, select: { type: true, enabled: true, intervalMinutes: true, quietStart: true, quietEnd: true } }),
    database.appSettings.findUnique({ where: { accountId }, select: { preferredBedtime: true, timetableReminderMinutes: true } }),
  ]);
  const byType = new Map(preferences.map((item) => [item.type, item]));
  const get = (key: ModuleKey) => byType.get(MODULES[key].type);
  return {
    modules: { tasks: get('tasks')?.enabled ?? false, timetable: get('timetable')?.enabled ?? false, water: get('water')?.enabled ?? false, sleep: get('sleep')?.enabled ?? false },
    taskMinutes: get('tasks')?.intervalMinutes ?? 30,
    timetableMinutes: settings?.timetableReminderMinutes ?? get('timetable')?.intervalMinutes ?? 15,
    waterMinutes: get('water')?.intervalMinutes ?? 60,
    sleepMinutes: get('sleep')?.intervalMinutes ?? 30,
    preferredBedtime: parseTime(settings?.preferredBedtime, '22:30'),
    quietStart: parseTime(get('tasks')?.quietStart ?? get('timetable')?.quietStart ?? get('water')?.quietStart ?? get('sleep')?.quietStart, '23:00'),
    quietEnd: parseTime(get('tasks')?.quietEnd ?? get('timetable')?.quietEnd ?? get('water')?.quietEnd ?? get('sleep')?.quietEnd, '06:00'),
    timezone: APPLICATION_TIME_ZONE,
  };
}

export async function savePreferences(accountId: string, input: any) {
  await prisma.$transaction(async (tx: any) => {
    await lockAccount(tx, accountId);
    const current = await getPreferences(accountId, tx);
    const values: Record<ModuleKey, number> = {
      tasks: input.taskMinutes ?? current.taskMinutes,
      timetable: input.timetableMinutes ?? current.timetableMinutes,
      water: input.waterMinutes ?? current.waterMinutes,
      sleep: input.sleepMinutes ?? current.sleepMinutes,
    };
    const quietStart = input.quietStart ?? current.quietStart;
    const quietEnd = input.quietEnd ?? current.quietEnd;
    const quietChanged = input.quietStart !== undefined || input.quietEnd !== undefined;
    for (const key of Object.keys(MODULES) as ModuleKey[]) {
      if (input.modules?.[key] === undefined && input[`${key}Minutes`] === undefined && !quietChanged) continue;
      await tx.notificationPreference.upsert({
        where: { accountId_type: { accountId, type: MODULES[key].type } },
        create: { accountId, type: MODULES[key].type, enabled: input.modules?.[key] ?? current.modules[key], intervalMinutes: values[key], quietStart: new Date(`1970-01-01T${quietStart}:00Z`), quietEnd: new Date(`1970-01-01T${quietEnd}:00Z`) },
        update: { ...(input.modules?.[key] === undefined ? {} : { enabled: input.modules[key] }), intervalMinutes: values[key], quietStart: new Date(`1970-01-01T${quietStart}:00Z`), quietEnd: new Date(`1970-01-01T${quietEnd}:00Z`) },
      });
      if (current.modules[key] && input.modules?.[key] === false) {
        const disabledAt = new Date();
        await tx.notification.updateMany({
          where: { accountId, type: MODULES[key].type, dismissedAt: null },
          data: { dismissedAt: disabledAt, readAt: disabledAt },
        });
      }
    }
    if (input.preferredBedtime !== undefined || input.timetableMinutes !== undefined) {
      await tx.appSettings.upsert({
        where: { accountId },
        create: { accountId, ...(input.preferredBedtime === undefined ? {} : { preferredBedtime: new Date(`1970-01-01T${input.preferredBedtime}:00Z`) }), ...(input.timetableMinutes === undefined ? {} : { timetableReminderMinutes: input.timetableMinutes }) },
        update: { ...(input.preferredBedtime === undefined ? {} : { preferredBedtime: new Date(`1970-01-01T${input.preferredBedtime}:00Z`) }), ...(input.timetableMinutes === undefined ? {} : { timetableReminderMinutes: input.timetableMinutes }) },
      });
    }
  });
  return getPreferences(accountId);
}

async function emit(tx: any, accountId: string, type: NotificationType, sourceKey: string, title: string, body: string): Promise<string | null> {
  const dedupeKey = `${accountId}:${type}:${sourceKey}`;
  const result = await tx.notification.createMany({ data: [{ accountId, type, dedupeKey, title, body }], skipDuplicates: true });
  if (!result.count) return null;
  const row = await tx.notification.findUnique({ where: { dedupeKey }, select: { id: true } });
  return row?.id ?? null;
}

export async function evaluateReminders(accountId: string, now = new Date()) {
  return prisma.$transaction(async (tx: any) => {
  await lockAccount(tx, accountId);
  const prefs = await getPreferences(accountId, tx);
  const enabled = (Object.keys(prefs.modules) as ModuleKey[]).filter((key) => prefs.modules[key]);
  if (!enabled.length) return { created: [] as Array<{ id: string; type: NotificationType; title: string; body: string; href: string }> };
  const localDate = currentSriLankaDate(now);
  const localTime = sriLankaTimeForInstant(now);
  const quiet = isQuietTime(localTime, prefs.quietStart, prefs.quietEnd);
  const pending: Array<{ type: NotificationType; sourceKey: string; title: string; body: string; href: string }> = [];

  if (!quiet && prefs.modules.tasks) {
    const tasks = await tx.task.findMany({ where: { accountId, status: 'PENDING', archivedAt: null, deadline: { gt: now, lte: new Date(now.getTime() + 24 * 60 * 60_000) } }, orderBy: [{ deadline: 'asc' }, { id: 'asc' }], take: 100, select: { id: true, title: true, deadline: true } });
    for (const task of tasks) {
      const dueAt = new Date(task.deadline!.getTime() - prefs.taskMinutes * 60_000);
      if (dueAt <= now && now < task.deadline! && !isQuietTime(sriLankaTimeForInstant(dueAt), prefs.quietStart, prefs.quietEnd)) pending.push({ type: MODULES.tasks.type, sourceKey: `task:${task.id}:${task.deadline!.toISOString()}`, title: MODULES.tasks.title, body: `${task.title} is due soon.`, href: MODULES.tasks.href });
    }
  }

  if (!quiet && prefs.modules.timetable) {
    const dates = [localDate, addCalendarDays(localDate, 1)];
    const agendas = await Promise.all(dates.map((date) => getDailyExecution(accountId, date)));
    const versionIds = [...new Set(agendas.flatMap((agenda) => agenda.activities.map((item: any) => item.versionId).filter(Boolean)))];
    const versions = versionIds.length ? await tx.routineVersion.findMany({ where: { id: { in: versionIds }, routine: { accountId } }, select: { id: true, reminderMinutes: true } }) : [];
    const leadByVersion = new Map<string, number>(versions.map((row: { id: string; reminderMinutes: number | null }) => [row.id, row.reminderMinutes ?? prefs.timetableMinutes]));
    for (const agenda of agendas) for (const activity of agenda.activities as any[]) {
      if (activity.recorded || activity.exceptionCancelled || activity.status !== 'PENDING') continue;
      const start = dateTimeInZone(activity.scheduledDate, activity.startTime, APPLICATION_TIME_ZONE);
      const end = dateTimeInZone(activity.scheduledDate, activity.endTime, APPLICATION_TIME_ZONE);
      const lead = leadByVersion.get(activity.versionId) ?? prefs.timetableMinutes;
      const dueAt = new Date(start.getTime() - lead * 60_000);
      if (dueAt <= now && now < start && end > now && !isQuietTime(sriLankaTimeForInstant(dueAt), prefs.quietStart, prefs.quietEnd)) pending.push({ type: MODULES.timetable.type, sourceKey: `timetable:${activity.routineId}:${activity.occurrenceDate}:${activity.scheduledDate}:${activity.startTime}`, title: MODULES.timetable.title, body: `${activity.title} starts at ${activity.startTime}.`, href: MODULES.timetable.href });
    }
  }

  if (!quiet && prefs.modules.water) {
    const slot = waterSlot(localTime, prefs.waterMinutes);
    if (slot) {
      const day = await getWaterDay(accountId, localDate);
      const goal = day.goal?.amountMl ?? null;
      const latest = await tx.waterEntry.findFirst({ where: { accountId, localDate: new Date(`${localDate}T00:00:00Z`) }, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], select: { occurredAt: true } });
      const activeStart = dateTimeInZone(localDate, '06:00', APPLICATION_TIME_ZONE);
      const enoughSinceDrink = latest ? now.getTime() - latest.occurredAt.getTime() >= prefs.waterMinutes * 60_000 : now.getTime() - activeStart.getTime() >= prefs.waterMinutes * 60_000;
      if (goal != null && day.totalMl < goal && enoughSinceDrink) pending.push({ type: MODULES.water.type, sourceKey: `water:${localDate}:${slot.index}`, title: MODULES.water.title, body: 'Your recorded water is below today’s goal.', href: MODULES.water.href });
    }
  }

  if (!quiet && prefs.modules.sleep) {
    const currentClock = localTime;
    const bedtimeDate = prefs.preferredBedtime > currentClock ? localDate : addCalendarDays(localDate, 1);
    const bedtime = dateTimeInZone(bedtimeDate, prefs.preferredBedtime, APPLICATION_TIME_ZONE);
    const reminderAt = new Date(bedtime.getTime() - prefs.sleepMinutes * 60_000);
    if (reminderAt <= now && now < bedtime && !isQuietTime(sriLankaTimeForInstant(reminderAt), prefs.quietStart, prefs.quietEnd)) pending.push({ type: MODULES.sleep.type, sourceKey: `sleep:${bedtimeDate}:${prefs.preferredBedtime}`, title: MODULES.sleep.title, body: `Your preferred bedtime is ${prefs.preferredBedtime}.`, href: MODULES.sleep.href });
  }

    const created: Array<{ id: string; type: NotificationType; title: string; body: string; href: string }> = [];
    for (const item of pending.slice(0, 100)) {
      if (item.type === NotificationType.TASK_DEADLINE) {
        const match = /task:([0-9a-f-]{36}):(.+)$/.exec(item.sourceKey);
        if (!match) continue;
        const lockedTasks: Array<{ id: string }> = await tx.$queryRaw(Prisma.sql`SELECT id FROM tasks WHERE id = ${match[1]}::uuid AND account_id = ${accountId}::uuid AND status = 'PENDING'::"TaskStatus" AND archived_at IS NULL AND deadline = ${new Date(match[2])}::timestamptz AND deadline > ${now}::timestamptz FOR SHARE`);
        if (!lockedTasks.length) continue;
      }
      if (item.type === NotificationType.UPCOMING_ACTIVITY) {
        const match = /timetable:([0-9a-f-]{36}):([0-9-]{10}):([0-9-]{10}):(\d{2}:\d{2})$/.exec(item.sourceKey);
        if (!match) continue;
        const [routineId, occurrenceDate, scheduledDate, startTime] = match.slice(1);
        const dateValue = new Date(`${occurrenceDate}T00:00:00.000Z`);
        const version = await tx.routineVersion.findFirst({ where: { routineId, effectiveStart: { lte: dateValue }, OR: [{ effectiveEnd: null }, { effectiveEnd: { gte: dateValue } }], routine: { accountId, active: true, archivedAt: null } }, orderBy: { effectiveStart: 'desc' }, select: { id: true, weekdays: true, exceptions: { where: { occurrenceDate: dateValue }, select: { kind: true, replacementDate: true, replacementStartTime: true } }, routine: { select: { id: true } } } });
        if (!version) continue;
        const weekday = dateValue.getUTCDay(); const scheduleDay = weekday === 0 ? 7 : weekday;
        if (!version.weekdays.includes(scheduleDay === 7 ? 0 : scheduleDay)) continue;
        const exception = version.exceptions[0];
        const actualDate = exception?.kind === 'RESCHEDULE' && exception.replacementDate ? exception.replacementDate.toISOString().slice(0, 10) : occurrenceDate;
        const actualStart = exception?.kind === 'RESCHEDULE' && exception.replacementStartTime ? exception.replacementStartTime.toISOString().slice(11, 16) : startTime;
        if (exception?.kind === 'SKIP' || actualDate !== scheduledDate || actualStart !== startTime) continue;
        const recorded = await tx.routineOccurrence.findFirst({ where: { routineVersionId: version.id, OR: [{ occurrenceDate: dateValue }, { scheduledDate: new Date(`${scheduledDate}T00:00:00.000Z`), startTime: new Date(`1970-01-01T${startTime}:00.000Z`) }] }, select: { id: true } });
        if (recorded) continue;
      }
      const id = await emit(tx, accountId, item.type, item.sourceKey, item.title, item.body);
      if (id) created.push({ id, type: item.type, title: item.title, body: item.body, href: item.href });
    }
  return { created };
  }, { maxWait: 5_000, timeout: 15_000 });
}

export async function listNotifications(accountId: string, limit: number, cursor?: string) {
  const now = new Date();
  const [items, prefs] = await Promise.all([
    prisma.notification.findMany({ where: { accountId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit + 1, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}), select: { id: true, type: true, dedupeKey: true, title: true, body: true, createdAt: true, readAt: true, dismissedAt: true } }),
    getPreferences(accountId),
  ]);
  const enabledTypes = new Set<string>((Object.keys(prefs.modules) as ModuleKey[]).filter((key) => prefs.modules[key]).map((key) => MODULES[key].type));
  const page = items.slice(0, limit);
  const taskIds = page.filter((item) => item.type === NotificationType.TASK_DEADLINE).flatMap((item) => {
    const match = /:TASK_DEADLINE:task:([0-9a-f-]{36}):(.+)$/.exec(item.dedupeKey);
    return match ? [{ id: match[1]!, deadline: match[2]!, notificationId: item.id }] : [];
  });
  const currentTasks = taskIds.length ? await prisma.task.findMany({ where: { accountId, status: 'PENDING', archivedAt: null, OR: taskIds.map(({ id, deadline }) => ({ id, deadline: { equals: new Date(deadline), gt: now } })) }, select: { id: true, deadline: true } }) : [];
  const validTasks = new Set(currentTasks.map((task) => `${task.id}:${task.deadline?.toISOString()}`));
  const currentClock = sriLankaTimeForInstant(now);
  const quietNow = isQuietTime(currentClock, prefs.quietStart, prefs.quietEnd);
  const currentDate = currentSriLankaDate(now);
  const waterIdentity = waterSlot(currentClock, prefs.waterMinutes);
  const currentWaterDay = page.some((item) => item.type === NotificationType.WATER_REMINDER) ? await getWaterDay(accountId, currentDate) : null;
  const latestWater = currentWaterDay ? await prisma.waterEntry.findFirst({ where: { accountId, localDate: new Date(`${currentDate}T00:00:00Z`) }, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], select: { occurredAt: true } }) : null;
  const waterActiveStart = dateTimeInZone(currentDate, '06:00', APPLICATION_TIME_ZONE);
  const waterIntervalElapsed = latestWater ? now.getTime() - latestWater.occurredAt.getTime() >= prefs.waterMinutes * 60_000 : now.getTime() - waterActiveStart.getTime() >= prefs.waterMinutes * 60_000;
  const agendas = page.some((item) => item.type === NotificationType.UPCOMING_ACTIVITY)
    ? await Promise.all([currentDate, addCalendarDays(currentDate, 1)].map((date) => getDailyExecution(accountId, date)))
    : [];
  const agendaActivities = agendas.flatMap((agenda) => agenda.activities as any[]);
  const versionIds = [...new Set(agendaActivities.map((activity) => activity.versionId).filter(Boolean))];
  const timetableVersions = versionIds.length ? await prisma.routineVersion.findMany({ where: { id: { in: versionIds }, routine: { accountId } }, select: { id: true, reminderMinutes: true } }) : [];
  const timetableLead = new Map<string, number>(timetableVersions.map((row: { id: string; reminderMinutes: number | null }) => [row.id, row.reminderMinutes ?? prefs.timetableMinutes]));
  const currentTimetableDue = new Map(agendas.flatMap((agenda) => agenda.activities.flatMap((activity: any) => {
    if (activity.recorded || activity.exceptionCancelled || activity.status !== 'PENDING') return [];
    const start = dateTimeInZone(activity.scheduledDate, activity.startTime, APPLICATION_TIME_ZONE);
    if (start <= now) return [];
    const key = `${accountId}:${NotificationType.UPCOMING_ACTIVITY}:timetable:${activity.routineId}:${activity.occurrenceDate}:${activity.scheduledDate}:${activity.startTime}`;
    return [[key, new Date(start.getTime() - (timetableLead.get(activity.versionId) ?? prefs.timetableMinutes) * 60_000)] as const];
  })));
  const visible = page.map((item) => {
    const module = TYPE_TO_MODULE[item.type];
    const keyMatch = item.type === NotificationType.TASK_DEADLINE ? /:TASK_DEADLINE:task:([0-9a-f-]{36}):(.+)$/.exec(item.dedupeKey) : null;
    const sourceStillValid = !keyMatch || validTasks.has(`${keyMatch[1]}:${keyMatch[2]}`);
    let withinDeliveryWindow = !quietNow;
    if (item.type === NotificationType.TASK_DEADLINE && keyMatch) {
      const deadline = new Date(keyMatch[2]!);
      const configuredDue = new Date(deadline.getTime() - prefs.taskMinutes * 60_000);
      withinDeliveryWindow &&= item.createdAt >= configuredDue && now < deadline;
    }
    if (item.type === NotificationType.UPCOMING_ACTIVITY) {
      const currentDue = currentTimetableDue.get(item.dedupeKey);
      withinDeliveryWindow &&= currentDue !== undefined && item.createdAt >= currentDue;
    }
    if (item.type === NotificationType.WATER_REMINDER) {
      const match = /:WATER_REMINDER:water:(\d{4}-\d{2}-\d{2}):(\d+)$/.exec(item.dedupeKey);
      withinDeliveryWindow &&= !!match && match[1] === currentDate && waterIdentity?.index === Number(match[2]) && currentWaterDay?.goal != null && currentWaterDay.totalMl < currentWaterDay.goal.amountMl && waterIntervalElapsed;
    }
    if (item.type === NotificationType.BEDTIME_REMINDER) {
      const match = /:BEDTIME_REMINDER:sleep:(\d{4}-\d{2}-\d{2}):(\d{2}:\d{2})$/.exec(item.dedupeKey);
      if (!match) withinDeliveryWindow = false;
      else {
        const bedtime = dateTimeInZone(match[1]!, match[2]!, APPLICATION_TIME_ZONE);
        const remindAt = new Date(bedtime.getTime() - prefs.sleepMinutes * 60_000);
        withinDeliveryWindow &&= remindAt <= now && now < bedtime;
      }
    }
    const publicItem = { id: item.id, type: item.type, title: item.title, body: item.body, createdAt: item.createdAt, readAt: item.readAt, dismissedAt: item.dismissedAt };
    return { ...publicItem, href: MODULES[module ?? 'tasks'].href, active: item.dismissedAt === null && enabledTypes.has(item.type) && sourceStillValid && withinDeliveryWindow };
  });
  return { items: visible, nextCursor: items.length > limit ? items[limit - 1]!.id : null };
}

export async function dismissNotification(accountId: string, id: string) {
  const result = await prisma.notification.updateMany({ where: { id, accountId, dismissedAt: null }, data: { dismissedAt: new Date(), readAt: new Date() } });
  if (!result.count) {
    const exists = await prisma.notification.findFirst({ where: { id, accountId }, select: { id: true } });
    if (!exists) throw new HttpError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found.');
  }
}

export async function markNotificationRead(accountId: string, id: string) {
  const result = await prisma.notification.updateMany({ where: { id, accountId, readAt: null }, data: { readAt: new Date() } });
  if (!result.count) {
    const exists = await prisma.notification.findFirst({ where: { id, accountId }, select: { id: true } });
    if (!exists) throw new HttpError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found.');
  }
}
