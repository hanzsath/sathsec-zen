import { Prisma, type SleepEntryType, type SleepQuality } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { HttpError } from '../../middleware/errors.js';
import { addCalendarDays, calendarDateValue, currentSriLankaDate, dateTimeInZone, sriLankaDateForInstant, APPLICATION_TIME_ZONE } from '../../shared/tracking-time.js';
import { validateSleepInterval } from './domain.js';

const entrySelect = { id: true, accountId: true, type: true, bedtime: true, wakeTime: true, awakeMinutes: true, quality: true, notes: true, createdAt: true, updatedAt: true } as const;
type Entry = Prisma.SleepEntryGetPayload<{ select: typeof entrySelect }>;
type EntryInput = { type: SleepEntryType; bedtime: string; wakeTime: string; awakeMinutes: number | null; quality?: SleepQuality | null; notes?: string | null };
type UpdateInput = Partial<EntryInput> & { expectedUpdatedAt: string };

function response(entry: Entry) {
  const elapsedMinutes = Math.floor((entry.wakeTime.getTime() - entry.bedtime.getTime()) / 60_000);
  const durationMinutes = elapsedMinutes - (entry.awakeMinutes ?? 0);
  return { id: entry.id, type: entry.type, bedtime: entry.bedtime.toISOString(), wakeTime: entry.wakeTime.toISOString(), awakeMinutes: entry.awakeMinutes, quality: entry.quality, notes: entry.notes, createdAt: entry.createdAt.toISOString(), updatedAt: entry.updatedAt.toISOString(), localWakeDate: sriLankaDateForInstant(entry.wakeTime), elapsedMinutes, durationMinutes, estimated: entry.awakeMinutes === null };
}

function excludeOverlappingLegacyRows(entries: ReturnType<typeof response>[]) {
  const ordered = [...entries].sort((a, b) => a.bedtime.localeCompare(b.bedtime) || a.wakeTime.localeCompare(b.wakeTime) || a.id.localeCompare(b.id));
  const accepted: typeof ordered = []; const overlappingIds = new Set<string>(); let acceptedEnd = Number.NEGATIVE_INFINITY;
  for (const entry of ordered) {
    const start = Date.parse(entry.bedtime); const end = Date.parse(entry.wakeTime);
    if (start < acceptedEnd) overlappingIds.add(entry.id);
    else { accepted.push(entry); acceptedEnd = end; }
  }
  return { accepted, overlappingIds };
}

async function lockOwner(tx: Prisma.TransactionClient, accountId: string) {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM accounts WHERE id = ${accountId}::uuid FOR UPDATE`);
}

async function assertNoOverlap(tx: Prisma.TransactionClient, accountId: string, bedtime: Date, wakeTime: Date, exceptId?: string) {
  const overlap = await tx.sleepEntry.findFirst({ where: { accountId, ...(exceptId ? { id: { not: exceptId } } : {}), bedtime: { lt: wakeTime }, wakeTime: { gt: bedtime } }, select: { id: true } });
  if (overlap) throw new HttpError(409, 'SLEEP_OVERLAP', 'This period overlaps another recorded sleep session.');
}

export async function createSleepEntry(accountId: string, input: EntryInput, now = new Date()) {
  const { bedtime, wakeTime } = validateSleepInterval(input.bedtime, input.wakeTime, input.awakeMinutes, now);
  const created = await prisma.$transaction(async (tx) => {
    await lockOwner(tx, accountId);
    await assertNoOverlap(tx, accountId, bedtime, wakeTime);
    return tx.sleepEntry.create({ data: { accountId, type: input.type, bedtime, wakeTime, awakeMinutes: input.awakeMinutes, quality: input.quality ?? null, notes: input.notes ?? null }, select: entrySelect });
  });
  return response(created);
}

export async function updateSleepEntry(accountId: string, id: string, input: UpdateInput, now = new Date()) {
  const updated = await prisma.$transaction(async (tx) => {
    await lockOwner(tx, accountId);
    const current = await tx.sleepEntry.findFirst({ where: { id, accountId }, select: entrySelect });
    if (!current) throw new HttpError(404, 'SLEEP_ENTRY_NOT_FOUND', 'Sleep entry not found.');
    const expected = new Date(input.expectedUpdatedAt);
    if (current.updatedAt.getTime() !== expected.getTime()) throw new HttpError(409, 'SLEEP_ENTRY_CHANGED', 'This sleep entry changed elsewhere. Refresh and try again.');
    const merged = { type: input.type ?? current.type, bedtime: input.bedtime ?? current.bedtime.toISOString(), wakeTime: input.wakeTime ?? current.wakeTime.toISOString(), awakeMinutes: input.awakeMinutes === undefined ? current.awakeMinutes : input.awakeMinutes, quality: input.quality === undefined ? current.quality : input.quality, notes: input.notes === undefined ? current.notes : input.notes };
    const { bedtime, wakeTime } = validateSleepInterval(merged.bedtime, merged.wakeTime, merged.awakeMinutes, now);
    await assertNoOverlap(tx, accountId, bedtime, wakeTime, id);
    const changed = await tx.sleepEntry.updateMany({ where: { id, accountId, updatedAt: expected }, data: { ...merged, bedtime, wakeTime, updatedAt: new Date(Math.max(Date.now(), expected.getTime() + 1)) } });
    if (changed.count !== 1) throw new HttpError(409, 'SLEEP_ENTRY_CHANGED', 'This sleep entry changed elsewhere. Refresh and try again.');
    return tx.sleepEntry.findFirstOrThrow({ where: { id, accountId }, select: entrySelect });
  });
  return response(updated);
}

export async function deleteSleepEntry(accountId: string, id: string, expectedUpdatedAt: string) {
  const deleted = await prisma.sleepEntry.deleteMany({ where: { id, accountId, updatedAt: new Date(expectedUpdatedAt) } });
  if (!deleted.count) {
    const exists = await prisma.sleepEntry.findFirst({ where: { id, accountId }, select: { id: true } });
    if (!exists) throw new HttpError(404, 'SLEEP_ENTRY_NOT_FOUND', 'Sleep entry not found.');
    throw new HttpError(409, 'SLEEP_ENTRY_CHANGED', 'This sleep entry changed elsewhere. Refresh and try again.');
  }
}

export async function getSleepDay(accountId: string, requestedDate = currentSriLankaDate()) {
  const date = calendarDateValue(requestedDate);
  const start = dateTimeInZone(requestedDate, '00:00', APPLICATION_TIME_ZONE); const end = dateTimeInZone(addCalendarDays(requestedDate, 1), '00:00', APPLICATION_TIME_ZONE);
  const [rows, applicable, settings] = await Promise.all([
    prisma.sleepEntry.findMany({ where: { accountId, wakeTime: { gte: start, lt: end } }, orderBy: [{ wakeTime: 'desc' }, { id: 'asc' }], take: 100, select: entrySelect }),
    prisma.sleepGoalHistory.findFirst({ where: { accountId, effectiveDate: { lte: date } }, orderBy: { effectiveDate: 'desc' }, select: { id: true, goalMinutes: true, effectiveDate: true } }),
    prisma.appSettings.findUnique({ where: { accountId }, select: { defaultSleepGoalMinutes: true } }),
  ]);
  const entries = rows.map(response); const { accepted, overlappingIds } = excludeOverlappingLegacyRows(entries); const main = accepted.filter((entry) => entry.type === 'MAIN'); const naps = accepted.filter((entry) => entry.type === 'NAP');
  const mainMinutes = main.reduce((sum, entry) => sum + entry.durationMinutes, 0); const napMinutes = naps.reduce((sum, entry) => sum + entry.durationMinutes, 0);
  const goalMinutes = applicable?.goalMinutes ?? settings?.defaultSleepGoalMinutes ?? 480;
  const hasRecords = entries.length > 0;
  return { date: requestedDate, timezone: APPLICATION_TIME_ZONE, entries, hasRecords, overlapCount: overlappingIds.size, totalMinutes: mainMinutes + napMinutes, mainMinutes, napMinutes, goal: { minutes: goalMinutes, effectiveDate: applicable?.effectiveDate.toISOString().slice(0, 10) ?? null, source: applicable ? 'history' : settings ? 'default' : 'suggested' }, progressPercent: hasRecords && goalMinutes ? (mainMinutes + napMinutes) / goalMinutes * 100 : null };
}

export async function getSleepOverview(accountId: string, now = new Date()) {
  const today = currentSriLankaDate(now); const from = addCalendarDays(today, -6); const start = dateTimeInZone(from, '00:00', APPLICATION_TIME_ZONE); const end = dateTimeInZone(addCalendarDays(today, 1), '00:00', APPLICATION_TIME_ZONE);
  const [rows, settings, lastMainRow, latestQualityRow] = await Promise.all([
    prisma.sleepEntry.findMany({ where: { accountId, wakeTime: { gte: start, lt: end } }, orderBy: [{ wakeTime: 'desc' }, { id: 'asc' }], take: 300, select: entrySelect }),
    prisma.appSettings.findUnique({ where: { accountId }, select: { defaultSleepGoalMinutes: true } }),
    prisma.sleepEntry.findFirst({ where: { accountId, type: 'MAIN' }, orderBy: [{ wakeTime: 'desc' }, { id: 'asc' }], select: entrySelect }),
    prisma.sleepEntry.findFirst({ where: { accountId, quality: { not: null } }, orderBy: [{ wakeTime: 'desc' }, { id: 'asc' }], select: { quality: true } }),
  ]);
  const days = Array.from({ length: 7 }, (_, index) => addCalendarDays(from, index));
  const grouped = new Map(days.map((day) => [day, [] as ReturnType<typeof response>[]]));
  for (const row of rows) { const item = response(row); grouped.get(item.localWakeDate.slice(0, 10))?.push(item); }
  const history = days.map((date) => { const entries = grouped.get(date) ?? []; const { accepted, overlappingIds } = excludeOverlappingLegacyRows(entries); const mainMinutes = accepted.filter((item) => item.type === 'MAIN').reduce((sum, item) => sum + item.durationMinutes, 0); const napMinutes = accepted.filter((item) => item.type === 'NAP').reduce((sum, item) => sum + item.durationMinutes, 0); return { date, mainMinutes, napMinutes, totalMinutes: mainMinutes + napMinutes, hasRecords: entries.length > 0, overlapCount: overlappingIds.size }; });
  const recordedDays = history.filter((day) => day.hasRecords);
  const goalDate = calendarDateValue(today);
  const [goal, todaySummary] = await Promise.all([
    prisma.sleepGoalHistory.findFirst({ where: { accountId, effectiveDate: { lte: goalDate } }, orderBy: { effectiveDate: 'desc' }, select: { id: true, goalMinutes: true, effectiveDate: true } }),
    getSleepDay(accountId, today),
  ]);
  const lastMain = lastMainRow;
  const latestQuality = latestQualityRow?.quality ?? null;
  const goalMinutes = goal?.goalMinutes ?? settings?.defaultSleepGoalMinutes ?? 480;
  return { date: today, timezone: APPLICATION_TIME_ZONE, today: todaySummary, lastMain: lastMain ? response(lastMain) : null, latestQuality, goalMinutes, history, entries: rows.map(response), weeklyAverageMinutes: recordedDays.length ? Math.round(recordedDays.reduce((sum, day) => sum + day.totalMinutes, 0) / recordedDays.length) : null, recordedDays: recordedDays.length };
}

export async function setSleepGoalToday(accountId: string, goalMinutes: number) {
  const today = currentSriLankaDate(); const effectiveDate = calendarDateValue(today);
  await prisma.$transaction(async (tx) => {
    await lockOwner(tx, accountId);
    const existing = await tx.sleepGoalHistory.findFirst({ where: { accountId, effectiveDate }, select: { id: true } });
    if (existing) await tx.sleepGoalHistory.update({ where: { id: existing.id }, data: { goalMinutes } });
    else await tx.sleepGoalHistory.create({ data: { accountId, effectiveDate, goalMinutes } });
  });
  return getSleepDay(accountId, today);
}
