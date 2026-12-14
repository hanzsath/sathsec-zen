/* eslint-disable @typescript-eslint/no-explicit-any */
import { Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { HttpError } from '../../middleware/errors.js';
import { localToday } from '../tasks/dates.js';
import type { createActivitySchema, recordOccurrenceSchema, timetableQuerySchema, updateActivitySchema, updateOccurrenceSchema } from './schemas.js';
import {
  addLocalDays, dbDate, dateKey, fromDatabaseTime, fromDatabaseWeekdays, isoWeekdayForDate,
  isoWeekdayForInstant, localDateForNow, localTimeForInstant, minutesBetween, mondayOfWeek,
  toDatabaseTime, toDatabaseWeekdays, type IsoWeekday,
} from './time.js';
import type { z } from 'zod';
import { APPLICATION_TIME_ZONE, currentSriLankaDate, dateTimeInZone } from '../../shared/tracking-time.js';

const DEFAULT_TIMEZONE = APPLICATION_TIME_ZONE;
const dateRangeFilter = (start: string, end: string) => ({
  effectiveStart: { lte: dbDate(end) },
  OR: [{ effectiveEnd: null }, { effectiveEnd: { gte: dbDate(start) } }],
});
const categorySelect = { id: true, name: true, color: true, active: true, sortOrder: true } as const;

type CreateInput = z.infer<typeof createActivitySchema>;
type UpdateInput = z.infer<typeof updateActivitySchema>;
type Query = z.infer<typeof timetableQuerySchema>;
type RecordOccurrenceInput = z.infer<typeof recordOccurrenceSchema>;
type UpdateOccurrenceInput = z.infer<typeof updateOccurrenceSchema>;
type RoutineWithVersions = Prisma.RoutineGetPayload<{
  include: { versions: { include: { category: { select: typeof categorySelect } } } };
}>;

async function timezoneFor(_accountId: string): Promise<string> { void _accountId; return DEFAULT_TIMEZONE; }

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

function occurrenceResponse(row: any, routine: any, version: any) {
  const start = fromDatabaseTime(row.startTime);
  const end = fromDatabaseTime(row.endTime);
  return {
    id: row.id ?? null, routineId: routine.id, versionId: version.id,
    occurrenceDate: dateKey(row.occurrenceDate), scheduledDate: dateKey(row.scheduledDate),
    title: row.titleSnapshot ?? routine.title, legacyTitleFallback: row.titleSnapshot == null,
    startTime: start, endTime: end, plannedMinutes: minutesBetween(start, end),
    status: row.status ?? 'PENDING', recorded: Boolean(row.id),
    actualStartAt: row.actualStartAt?.toISOString() ?? null, actualEndAt: row.actualEndAt?.toISOString() ?? null,
    actualMinutes: row.actualStartAt && row.actualEndAt ? Math.round((row.actualEndAt.getTime() - row.actualStartAt.getTime()) / 60000) : null,
    outcomeRecordedAt: row.outcomeRecordedAt?.toISOString() ?? null, notes: row.notes ?? null,
    updatedAt: row.updatedAt?.toISOString() ?? null,
  };
}

/** On-demand daily agenda with persisted outcomes taking precedence over definitions. */
export async function getDailyExecution(accountId: string, selectedDate = currentSriLankaDate()) {
  const db = prisma as any;
  const date = dbDate(selectedDate);
  const definitionQuery = {
    where: { accountId }, orderBy: [{ title: 'asc' }, { id: 'asc' }], take: 500,
    include: { versions: {
      where: { OR: [
        { effectiveStart: { lte: date }, OR: [{ effectiveEnd: null }, { effectiveEnd: { gte: date } }] },
        { exceptions: { some: { replacementDate: date } } },
      ] },
      include: { exceptions: { where: { OR: [{ occurrenceDate: date }, { replacementDate: date }] }, take: 20 } },
      orderBy: { effectiveStart: 'desc' }, take: 20,
    } },
  } satisfies Prisma.RoutineFindManyArgs;
  const savedQuery = {
    where: { scheduledDate: date, routineVersion: { routine: { accountId } } },
    include: { routineVersion: { include: { routine: true } } },
    orderBy: [{ startTime: 'asc' }, { id: 'asc' }], take: 500,
  } satisfies Prisma.RoutineOccurrenceFindManyArgs;
  const [definitions, saved] = await Promise.all([
    db.routine.findMany(definitionQuery),
    db.routineOccurrence.findMany(savedQuery),
  ]);
  const savedKeys = new Set<string>();
  const output: any[] = [];
  for (const row of saved) {
    const key = `${row.routineVersion.routineId}:${dateKey(row.occurrenceDate)}`;
    savedKeys.add(key);
    output.push(occurrenceResponse(row, row.routineVersion.routine, row.routineVersion));
  }
  for (const routine of definitions) {
    if (!routine.active || archivedOnOrBefore(routine, selectedDate, DEFAULT_TIMEZONE)) continue;
    const version = versionOn(routine, selectedDate);
    if (savedKeys.has(`${routine.id}:${selectedDate}`)) continue;
    if (!version || !version.weekdays.includes(isoWeekdayForDate(selectedDate) === 7 ? 0 : isoWeekdayForDate(selectedDate))) continue;
    const exception = (version as any).exceptions?.find((item: any) => dateKey(item.occurrenceDate) === selectedDate);
    if (exception?.kind === 'SKIP') {
      output.push({ ...occurrenceResponse({ id: null, occurrenceDate: date, scheduledDate: date, startTime: version.startTime, endTime: version.endTime, status: 'CANCELLED' }, routine, version), recorded: true, exceptionCancelled: true });
      continue;
    }
    const scheduledDate = exception?.replacementDate ? dateKey(exception.replacementDate) : selectedDate;
    if (scheduledDate !== selectedDate) continue;
    const startTime = exception?.replacementStartTime ? fromDatabaseTime(exception.replacementStartTime) : fromDatabaseTime(version.startTime);
    const endTime = exception?.replacementEndTime ? fromDatabaseTime(exception.replacementEndTime) : fromDatabaseTime(version.endTime);
    const synthetic = { id: null, occurrenceDate: date, scheduledDate: date, startTime: toDatabaseTime(startTime), endTime: toDatabaseTime(endTime), status: 'PENDING' };
    output.push({ ...occurrenceResponse(synthetic, routine, version), id: null, recorded: false });
  }
  // A rescheduled exception can bring a different source day's activity onto this date.
  for (const routine of definitions) for (const version of routine.versions) for (const exception of version.exceptions) {
    if (exception.kind !== 'RESCHEDULE' || !exception.replacementDate || dateKey(exception.replacementDate) !== selectedDate || savedKeys.has(`${routine.id}:${dateKey(exception.occurrenceDate)}`)) continue;
    if (output.some((item) => item.routineId === routine.id && item.occurrenceDate === dateKey(exception.occurrenceDate))) continue;
    if (!routine.active || archivedOnOrBefore(routine, selectedDate, DEFAULT_TIMEZONE)) continue;
    output.push({ ...occurrenceResponse({ id: null, occurrenceDate: exception.occurrenceDate, scheduledDate: date, startTime: exception.replacementStartTime ?? version.startTime, endTime: exception.replacementEndTime ?? version.endTime, status: 'PENDING' }, routine, version), recorded: false });
  }
  output.sort((a, b) => a.startTime.localeCompare(b.startTime) || a.routineId.localeCompare(b.routineId));
  const now = new Date();
  const limited = output.length > 500 || definitions.length >= 500 || saved.length >= 500 || definitions.some((routine: any) => routine.versions.length >= 20 || routine.versions.some((version: any) => version.exceptions.length >= 20));
  return { date: selectedDate, timezone: APPLICATION_TIME_ZONE, limited, activities: output.slice(0, 500).map((item) => ({
    ...item, elapsedUnrecorded: !item.recorded && (selectedDate < currentSriLankaDate(now) || (selectedDate === currentSriLankaDate(now) && dateTimeInZone(selectedDate, item.endTime, APPLICATION_TIME_ZONE) < now)),
  })) };
}

async function resolveOccurrencePlan(tx: any, accountId: string, input: RecordOccurrenceInput) {
  const version = await tx.routineVersion.findFirst({ where: { id: input.versionId, effectiveStart: { lte: dbDate(input.occurrenceDate) }, OR: [{ effectiveEnd: null }, { effectiveEnd: { gte: dbDate(input.occurrenceDate) } }], routine: { accountId } }, include: { routine: true, exceptions: true } });
  if (!version) throw new HttpError(404, 'SCHEDULE_NOT_FOUND', 'The scheduled activity was not found.');
  const routine = version.routine;
  if (!routine.active || archivedOnOrBefore(routine, input.scheduledDate, DEFAULT_TIMEZONE)) throw new HttpError(409, 'ACTIVITY_ARCHIVED', 'Archived activities cannot create new occurrences.');
  const weekday = isoWeekdayForDate(input.occurrenceDate);
  if (!version.weekdays.includes(weekday === 7 ? 0 : weekday)) throw new HttpError(409, 'SCHEDULE_CHANGED', 'The activity is not scheduled for that calendar date.');
  const exception = (version as any).exceptions?.find((item: any) => dateKey(item.occurrenceDate) === input.occurrenceDate);
  if (exception?.kind === 'SKIP') throw new HttpError(409, 'ACTIVITY_SKIPPED', 'This scheduled slot is cancelled by an exception.');
  const expectedDate = exception?.kind === 'RESCHEDULE' && exception.replacementDate ? dateKey(exception.replacementDate) : input.occurrenceDate;
  const expectedStart = exception?.kind === 'RESCHEDULE' && exception.replacementStartTime ? fromDatabaseTime(exception.replacementStartTime) : fromDatabaseTime(version.startTime);
  const expectedEnd = exception?.kind === 'RESCHEDULE' && exception.replacementEndTime ? fromDatabaseTime(exception.replacementEndTime) : fromDatabaseTime(version.endTime);
  if (expectedDate !== input.scheduledDate || expectedStart !== input.startTime || expectedEnd !== input.endTime) throw new HttpError(409, 'SCHEDULE_CHANGED', 'The scheduled activity changed. Refresh the day and retry.');
  return { version, routine };
}

export async function recordOccurrence(accountId: string, input: RecordOccurrenceInput) {
  const db = prisma as any;
  if ([input.actualStartAt, input.actualEndAt].some((value) => value && Date.parse(value) > Date.now())) throw new HttpError(422, 'INVALID_ACTUAL_TIME', 'Actual activity times cannot be in the future.');
  return db.$transaction(async (tx: any) => {
    await lockOwner(tx, accountId);
    const { version, routine } = await resolveOccurrencePlan(tx, accountId, input);
    const existing = await tx.routineOccurrence.findFirst({ where: { routineVersionId: version.id, occurrenceDate: dbDate(input.occurrenceDate) } });
    if (existing) throw new HttpError(409, 'OCCURRENCE_EXISTS', 'This scheduled activity already has a recorded outcome. Refresh it before making a correction.');
    const sibling = await tx.routineOccurrence.findFirst({ where: { scheduledDate: dbDate(input.scheduledDate), startTime: toDatabaseTime(input.startTime), routineVersion: { routineId: routine.id } } });
    if (sibling) throw new HttpError(409, 'OCCURRENCE_EXISTS', 'This activity already has a recorded occurrence for that scheduled slot.');
    const recordedAt = new Date();
    const row = await tx.routineOccurrence.create({ data: {
      routineVersionId: version.id, occurrenceDate: dbDate(input.occurrenceDate), scheduledDate: dbDate(input.scheduledDate),
      startTime: toDatabaseTime(input.startTime), endTime: toDatabaseTime(input.endTime), status: input.status,
      completedAt: input.status === 'COMPLETED' ? recordedAt : null, titleSnapshot: routine.title,
      actualStartAt: input.actualStartAt ? new Date(input.actualStartAt) : null, actualEndAt: input.actualEndAt ? new Date(input.actualEndAt) : null,
      outcomeRecordedAt: recordedAt, notes: input.notes ?? null,
    } });
    return { occurrence: occurrenceResponse(row, routine, version) };
  });
}

export async function updateOccurrence(accountId: string, id: string, input: UpdateOccurrenceInput) {
  const db = prisma as any;
  if ([input.actualStartAt, input.actualEndAt].some((value) => value && Date.parse(value) > Date.now())) throw new HttpError(422, 'INVALID_ACTUAL_TIME', 'Actual activity times cannot be in the future.');
  return db.$transaction(async (tx: any) => {
    await lockOwner(tx, accountId);
    const current = await tx.routineOccurrence.findFirst({ where: { id, routineVersion: { routine: { accountId } } }, include: { routineVersion: { include: { routine: true } } } });
    if (!current) throw new HttpError(404, 'OCCURRENCE_NOT_FOUND', 'Occurrence not found.');
    if (current.updatedAt.toISOString() !== new Date(input.expectedUpdatedAt).toISOString()) throw new HttpError(409, 'OCCURRENCE_CHANGED', 'This outcome changed elsewhere. Refresh and retry.');
    if (current.outcomeRecordedAt && !input.confirmCorrection) throw new HttpError(409, 'OCCURRENCE_CORRECTION_CONFIRMATION_REQUIRED', 'Confirm explicitly to correct the recorded outcome.');
    const recordedAt = new Date();
    const result = await tx.routineOccurrence.updateMany({ where: { id, updatedAt: current.updatedAt }, data: {
      status: input.status, completedAt: input.status === 'COMPLETED' ? recordedAt : null,
      actualStartAt: input.actualStartAt === undefined ? current.actualStartAt : input.actualStartAt ? new Date(input.actualStartAt) : null,
      actualEndAt: input.actualEndAt === undefined ? current.actualEndAt : input.actualEndAt ? new Date(input.actualEndAt) : null,
      outcomeRecordedAt: recordedAt, notes: input.notes === undefined ? current.notes : input.notes,
    } });
    if (result.count !== 1) throw new HttpError(409, 'OCCURRENCE_CHANGED', 'This outcome changed elsewhere. Refresh and retry.');
    const row = await tx.routineOccurrence.findFirst({ where: { id }, include: { routineVersion: { include: { routine: true } } } });
    return { occurrence: occurrenceResponse(row, row.routineVersion.routine, row.routineVersion) };
  });
}
