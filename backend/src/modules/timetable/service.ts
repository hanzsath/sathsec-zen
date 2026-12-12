import { Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { HttpError } from '../../middleware/errors.js';
import { localToday } from '../tasks/dates.js';
import type { createActivitySchema, timetableQuerySchema, updateActivitySchema } from './schemas.js';
import {
  addLocalDays, dbDate, dateKey, fromDatabaseTime, fromDatabaseWeekdays, isoWeekdayForDate,
  isoWeekdayForInstant, localDateForNow, localTimeForInstant, minutesBetween, mondayOfWeek,
  toDatabaseTime, toDatabaseWeekdays, type IsoWeekday,
} from './time.js';
import type { z } from 'zod';

const DEFAULT_TIMEZONE = 'Asia/Colombo';
const dateRangeFilter = (start: string, end: string) => ({
  effectiveStart: { lte: dbDate(end) },
  OR: [{ effectiveEnd: null }, { effectiveEnd: { gte: dbDate(start) } }],
});
const categorySelect = { id: true, name: true, color: true, active: true, sortOrder: true } as const;

type CreateInput = z.infer<typeof createActivitySchema>;
type UpdateInput = z.infer<typeof updateActivitySchema>;
type Query = z.infer<typeof timetableQuerySchema>;
type RoutineWithVersions = Prisma.RoutineGetPayload<{
  include: { versions: { include: { category: { select: typeof categorySelect } } } };
}>;

async function timezoneFor(accountId: string): Promise<string> {
  const setting = await prisma.appSettings.findUnique({ where: { accountId }, select: { timezone: true } });
  if (!setting?.timezone) return DEFAULT_TIMEZONE;
  try { new Intl.DateTimeFormat('en', { timeZone: setting.timezone }); return setting.timezone; }
  catch { return DEFAULT_TIMEZONE; }
}

async function lockOwner(tx: Prisma.TransactionClient, accountId: string): Promise<void> {
  await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT id FROM accounts WHERE id = ${accountId}::uuid FOR UPDATE`);
}

async function lockActiveCategory(tx: Prisma.TransactionClient, accountId: string, categoryId: string | null | undefined): Promise<void> {
  if (!categoryId) return;
  const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM categories WHERE id = ${categoryId}::uuid AND account_id = ${accountId}::uuid FOR SHARE
  `);
  if (locked.length === 0) throw new HttpError(422, 'INVALID_CATEGORY', 'Choose an active category.');
  const category = await tx.category.findFirst({ where: { id: categoryId, accountId, active: true }, select: { id: true } });
  if (!category) throw new HttpError(422, 'INVALID_CATEGORY', 'Choose an active category.');
}

function versionOn(routine: RoutineWithVersions, date: string) {
  return routine.versions.find((version) => dateKey(version.effectiveStart) <= date &&
    (version.effectiveEnd === null || dateKey(version.effectiveEnd) >= date));
}

function activityDto(routine: RoutineWithVersions, version: RoutineWithVersions['versions'][number]) {
  return {
    id: routine.id,
    versionId: version.id,
    title: routine.title,
    description: version.description,
    weekdays: fromDatabaseWeekdays(version.weekdays) as IsoWeekday[],
    startTime: fromDatabaseTime(version.startTime),
    endTime: fromDatabaseTime(version.endTime),
    category: version.category,
    color: version.color,
    enabled: routine.active,
    archived: routine.archivedAt != null,
    effectiveStart: dateKey(version.effectiveStart),
    effectiveEnd: version.effectiveEnd ? dateKey(version.effectiveEnd) : null,
    createdAt: routine.createdAt.toISOString(),
    updatedAt: routine.updatedAt.toISOString(),
  };
}

function archivedOnOrBefore(routine: RoutineWithVersions, date: string, timezone: string): boolean {
  return routine.archivedAt instanceof Date && date >= localDateForNow(routine.archivedAt, timezone);
}

async function loadRoutines(accountId: string, start: string, end: string, includeDisabled = true): Promise<RoutineWithVersions[]> {
  return prisma.routine.findMany({
    where: { accountId, ...(includeDisabled ? {} : { active: true }) },
    include: {
      versions: {
        where: dateRangeFilter(start, end),
        orderBy: { effectiveStart: 'asc' },
        include: { category: { select: categorySelect } },
      },
    },
    orderBy: [{ active: 'desc' }, { title: 'asc' }, { id: 'asc' }],
    take: 500,
  });
}

function overlaps(start: string, end: string, otherStart: string, otherEnd: string): boolean {
  return start < otherEnd && end > otherStart;
}

function nextUpdatedAt(previous: Date): Date {
  return new Date(Math.max(Date.now(), previous.getTime() + 1));
}

async function ensureNoOverlap(
  tx: Prisma.TransactionClient,
  accountId: string,
  date: string,
  candidate: { weekdays: readonly IsoWeekday[]; startTime: string; endTime: string; enabled: boolean },
  excludeId?: string,
): Promise<void> {
  if (!candidate.enabled) return;
  const definitions = await tx.routine.findMany({
    where: { accountId, active: true, archivedAt: null, ...(excludeId ? { id: { not: excludeId } } : {}) },
    include: {
      versions: {
        where: { effectiveStart: { lte: dbDate(date) }, OR: [{ effectiveEnd: null }, { effectiveEnd: { gte: dbDate(date) } }] },
        orderBy: { effectiveStart: 'desc' }, take: 1,
      },
    },
  });
  for (const routine of definitions) {
    const current = routine.versions[0];
    if (!current) continue;
    const otherStart = fromDatabaseTime(current.startTime);
    const otherEnd = fromDatabaseTime(current.endTime);
    const sameDay = candidate.weekdays.some((day) => current.weekdays.includes(day === 7 ? 0 : day));
    if (sameDay && overlaps(candidate.startTime, candidate.endTime, otherStart, otherEnd)) {
      throw new HttpError(409, 'SCHEDULE_OVERLAP', 'This time overlaps another enabled activity on a selected weekday.');
    }
  }
}

function versionData(input: { weekdays: readonly IsoWeekday[]; startTime: string; endTime: string; description?: string | null; categoryId?: string | null; color: string }) {
  return {
    weekdays: toDatabaseWeekdays(input.weekdays),
    startTime: toDatabaseTime(input.startTime),
    endTime: toDatabaseTime(input.endTime),
    description: input.description?.trim() || null,
    categoryId: input.categoryId ?? null,
    color: input.color,
  };
}

export async function createActivity(accountId: string, input: CreateInput) {
  const timezone = await timezoneFor(accountId);
  const effectiveStart = localToday(timezone);
  const created = await prisma.$transaction(async (tx) => {
    await lockOwner(tx, accountId);
    await lockActiveCategory(tx, accountId, input.categoryId);
    await ensureNoOverlap(tx, accountId, effectiveStart, input);
    return tx.routine.create({
      data: {
        accountId,
        title: input.title,
        active: input.enabled,
        versions: { create: { version: 1, effectiveStart: dbDate(effectiveStart), ...versionData(input) } },
      },
      include: { versions: { include: { category: { select: categorySelect } } } },
    });
  });
  const version = versionOn(created, effectiveStart) ?? created.versions[0]!;
  return activityDto(created, version);
}

async function findRoutine(accountId: string, id: string) {
  const routine = await prisma.routine.findFirst({
    where: { id, accountId, archivedAt: null },
    include: { versions: { orderBy: { effectiveStart: 'desc' }, include: { category: { select: categorySelect } } } },
  });
  if (!routine) throw new HttpError(404, 'ACTIVITY_NOT_FOUND', 'Activity not found.');
  return routine;
}

export async function getActivity(accountId: string, id: string) {
  const timezone = await timezoneFor(accountId);
  const date = localToday(timezone);
  const routine = await findRoutine(accountId, id);
  const version = versionOn(routine, date) ?? routine.versions[0];
  if (!version) throw new HttpError(404, 'ACTIVITY_NOT_FOUND', 'Activity not found.');
  return activityDto(routine, version);
}

function latestVersion(routine: RoutineWithVersions, date: string) {
  return versionOn(routine, date) ?? routine.versions
    .filter((version) => dateKey(version.effectiveStart) <= date)
    .sort((a, b) => dateKey(b.effectiveStart).localeCompare(dateKey(a.effectiveStart)))[0];
}

export async function updateActivity(accountId: string, id: string, input: UpdateInput) {
  const timezone = await timezoneFor(accountId);
  const today = localToday(timezone);
  const changed = await prisma.$transaction(async (tx) => {
    await lockOwner(tx, accountId);
    const current = await tx.routine.findFirst({
      where: { id, accountId },
      include: { versions: { orderBy: { effectiveStart: 'desc' }, include: { category: { select: categorySelect } } } },
    });
    if (!current) throw new HttpError(404, 'ACTIVITY_NOT_FOUND', 'Activity not found.');
    if (current.archivedAt) throw new HttpError(409, 'ACTIVITY_ARCHIVED', 'Archived activities cannot be changed.');
    if (current.updatedAt.toISOString() !== new Date(input.expectedUpdatedAt).toISOString()) {
      throw new HttpError(409, 'ACTIVITY_CHANGED', 'This activity changed elsewhere. Refresh it and try again.');
    }
    const activeVersion = latestVersion(current, today);
    if (!activeVersion) throw new HttpError(409, 'ACTIVITY_VERSION_MISSING', 'The current schedule definition is unavailable.');
    const merged = {
      weekdays: input.weekdays ?? fromDatabaseWeekdays(activeVersion.weekdays),
      startTime: input.startTime ?? fromDatabaseTime(activeVersion.startTime),
      endTime: input.endTime ?? fromDatabaseTime(activeVersion.endTime),
      description: input.description === undefined ? activeVersion.description : input.description,
      categoryId: input.categoryId === undefined ? activeVersion.categoryId : input.categoryId,
      color: input.color ?? activeVersion.color,
      enabled: input.enabled ?? current.active,
    };
    if (merged.endTime <= merged.startTime) {
      throw new HttpError(422, 'INVALID_TIME_RANGE', 'End time must be later than start time. Activities cannot cross midnight.');
    }
    await lockActiveCategory(tx, accountId, merged.categoryId);
    await ensureNoOverlap(tx, accountId, today, merged, id);

    const updatedAt = nextUpdatedAt(current.updatedAt);
    const updated = await tx.routine.updateMany({
      where: { id, accountId, updatedAt: current.updatedAt },
      data: { ...(input.title === undefined ? {} : { title: input.title }), active: merged.enabled, updatedAt },
    });
    if (updated.count !== 1) throw new HttpError(409, 'ACTIVITY_CHANGED', 'This activity changed elsewhere. Refresh it and try again.');

    const scheduleChanged = input.weekdays !== undefined || input.startTime !== undefined || input.endTime !== undefined ||
      input.description !== undefined || input.categoryId !== undefined || input.color !== undefined;
    if (scheduleChanged) {
      const start = dbDate(today);
      if (dateKey(activeVersion.effectiveStart) < today) {
        await tx.routineVersion.update({ where: { id: activeVersion.id }, data: { effectiveEnd: dbDate(addLocalDays(today, -1)) } });
        const maxVersion = current.versions.reduce((max, version) => Math.max(max, version.version), 0);
        const nextVersion = await tx.routineVersion.create({
          data: { routineId: id, version: maxVersion + 1, effectiveStart: start, ...versionData(merged) },
          include: { category: { select: categorySelect } },
        });
        return { ...current, title: input.title ?? current.title, active: merged.enabled, updatedAt, versions: [nextVersion, ...current.versions] };
      }
      const nextVersion = await tx.routineVersion.update({
        where: { id: activeVersion.id }, data: versionData(merged), include: { category: { select: categorySelect } },
      });
      return { ...current, title: input.title ?? current.title, active: merged.enabled, updatedAt, versions: current.versions.map((version) => version.id === nextVersion.id ? nextVersion : version) };
    }
    return { ...current, title: input.title ?? current.title, active: merged.enabled, updatedAt };
  });
  const version = latestVersion(changed, today) ?? changed.versions[0];
  if (!version) throw new HttpError(404, 'ACTIVITY_NOT_FOUND', 'Activity not found.');
  return activityDto(changed, version);
}

export async function removeActivity(accountId: string, id: string, expectedUpdatedAt: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockOwner(tx, accountId);
    const expected = new Date(expectedUpdatedAt);
    const current = await tx.routine.findFirst({ where: { id, accountId }, select: { updatedAt: true, archivedAt: true } });
    if (!current) throw new HttpError(404, 'ACTIVITY_NOT_FOUND', 'Activity not found.');
    // DELETE is idempotent after the first successful archive, including client retries.
    if (current.archivedAt) return;
    if (current.updatedAt.toISOString() !== expected.toISOString()) {
      throw new HttpError(409, 'ACTIVITY_CHANGED', 'This activity changed elsewhere. Refresh it and try again.');
    }
    const archivedAt = new Date();
    const result = await tx.routine.updateMany({
      where: { id, accountId, updatedAt: expected, archivedAt: null },
      data: { archivedAt, updatedAt: nextUpdatedAt(expected) },
    });
    if (result.count !== 1) throw new HttpError(409, 'ACTIVITY_CHANGED', 'This activity changed elsewhere. Refresh it and try again.');
  });
}

function effectiveActivities(routines: RoutineWithVersions[], date: string, timezone: string, categoryId?: string) {
  return routines.flatMap((routine) => {
    if (archivedOnOrBefore(routine, date, timezone)) return [];
    const version = versionOn(routine, date);
    if (!version || (categoryId && version.categoryId !== categoryId)) return [];
    return [{ routine, version, activity: activityDto(routine, version) }];
  });
}

type ActivityItem = ReturnType<typeof activityDto>;
type ActivityOccurrence = ActivityItem & { date: string };

function occurrenceForDay(entry: ReturnType<typeof effectiveActivities>[number], date: string, weekday: IsoWeekday): ActivityOccurrence | null {
  if (!entry.routine.active || !entry.version.weekdays.includes(weekday === 7 ? 0 : weekday)) return null;
  return { ...entry.activity, date };
}

export async function getTimetable(accountId: string, query: Query) {
  const timezone = await timezoneFor(accountId);
  const date = query.date ?? localToday(timezone);
  const includeDisabled = query.includeDisabled === 'true';
  if (query.view === 'day') {
    const routines = await loadRoutines(accountId, date, date, includeDisabled);
    const entries = effectiveActivities(routines, date, timezone, query.categoryId);
    const day = {
      date,
      weekday: isoWeekdayForDate(date),
      activities: entries.map((entry) => occurrenceForDay(entry, date, isoWeekdayForDate(date)))
        .filter((item): item is ActivityOccurrence => item !== null)
        .sort((a, b) => a.startTime.localeCompare(b.startTime)),
    };
    return { view: 'day' as const, timezone, date, activities: entries
      .filter(({ routine }) => !archivedOnOrBefore(routine, date, timezone))
      .map(({ activity }) => activity), day };
  }

  const weekStart = mondayOfWeek(date);
  const weekEnd = addLocalDays(weekStart, 6);
  const routines = await loadRoutines(accountId, weekStart, weekEnd, includeDisabled);
  const definitions = effectiveActivities(routines, date, timezone, query.categoryId);
  const days = Array.from({ length: 7 }, (_, index) => {
    const dayDate = addLocalDays(weekStart, index);
    const weekday = isoWeekdayForDate(dayDate);
    return {
      date: dayDate,
      weekday,
      activities: effectiveActivities(routines, dayDate, timezone, query.categoryId)
        .map((entry) => occurrenceForDay(entry, dayDate, weekday))
        .filter((item): item is ActivityOccurrence => item !== null)
        .sort((a, b) => a.startTime.localeCompare(b.startTime)),
    };
  });
  return { view: 'week' as const, timezone, date, weekStart, weekEnd, activities: definitions.map(({ activity }) => activity), days };
}

async function scheduledDays(accountId: string, date: string, timezone: string, categoryId?: string) {
  const weekStart = mondayOfWeek(date);
  const weekEnd = addLocalDays(weekStart, 6);
  const routines = await loadRoutines(accountId, weekStart, weekEnd, false);
  return Array.from({ length: 7 }, (_, index) => {
    const dayDate = addLocalDays(weekStart, index);
    const weekday = isoWeekdayForDate(dayDate);
    const activities = effectiveActivities(routines, dayDate, timezone, categoryId)
      .map((entry) => occurrenceForDay(entry, dayDate, weekday))
      .filter((item): item is ActivityOccurrence => item !== null);
    return { date: dayDate, activities };
  });
}

export async function summarizeTimetable(accountId: string, date?: string, categoryId?: string) {
  const timezone = await timezoneFor(accountId);
  const selectedDate = date ?? localToday(timezone);
  const days = await scheduledDays(accountId, selectedDate, timezone, categoryId);
  const today = days.find((day) => day.date === selectedDate)?.activities ?? [];
  const minutes = (items: typeof today) => items.reduce((sum, item) => sum + minutesBetween(item!.startTime, item!.endTime), 0);
  const activitiesThisWeek = days.reduce((sum, day) => sum + day.activities.length, 0);
  const thisWeekMinutes = days.reduce((sum, day) => sum + minutes(day.activities), 0);
  return {
    date: selectedDate,
    timezone,
    activitiesToday: today.length,
    activitiesThisWeek,
    scheduledMinutesToday: minutes(today),
    scheduledMinutesWeek: thisWeekMinutes,
    scheduledHoursToday: Number((minutes(today) / 60).toFixed(2)),
    scheduledHoursWeek: Number((thisWeekMinutes / 60).toFixed(2)),
  };
}

export async function getCurrentAndNext(accountId: string, now = new Date()) {
  const timezone = await timezoneFor(accountId);
  const today = localDateForNow(now, timezone);
  const todayWeekday = isoWeekdayForInstant(now, timezone);
  const localTime = localTimeForInstant(now, timezone);
  const throughDate = addLocalDays(today, 7);
  const routines = await loadRoutines(accountId, today, throughDate, false);
  const todayEntries = effectiveActivities(routines, today, timezone).filter((entry) => entry.activity.enabled && entry.activity.weekdays.includes(todayWeekday));
  const current = todayEntries.find((entry) => entry.activity.startTime <= localTime && entry.activity.endTime > localTime);
  let next: { activity: ReturnType<typeof activityDto> & { date: string }; date: string } | null = null;
  for (let offset = 0; offset <= 7 && !next; offset += 1) {
    const date = addLocalDays(today, offset);
    const weekday = offset === 0 ? todayWeekday : isoWeekdayForDate(date);
    const entries = effectiveActivities(routines, date, timezone).filter((entry) => entry.routine.active && entry.activity.weekdays.includes(weekday));
    const candidate = entries.filter((entry) => offset > 0 || entry.activity.startTime > localTime)
      .sort((a, b) => a.activity.startTime.localeCompare(b.activity.startTime))[0];
    if (candidate) next = { activity: { ...candidate.activity, date }, date };
  }
  return {
    timezone,
    date: today,
    localTime,
    current: current ? { ...current.activity, date: today } : null,
    next,
  };
}

export function localTodayForTimezone(timezone: string, now = new Date()): string {
  return localDateForNow(now, timezone);
}
