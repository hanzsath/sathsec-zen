import { Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { HttpError } from '../../middleware/errors.js';
import { waterDateValue, waterLocalDate, waterToday, WATER_TIMEZONE } from './dates.js';
import type { z } from 'zod';
import type { createWaterEntrySchema, setWaterGoalSchema, updateWaterEntrySchema } from './schemas.js';

type CreateInput = z.infer<typeof createWaterEntrySchema>;
type UpdateInput = z.infer<typeof updateWaterEntrySchema>;
type GoalInput = z.infer<typeof setWaterGoalSchema>;

type EntryRecord = { id: string; accountId: string; amountMl: number; occurredAt: Date; localDate: Date | null; createdAt: Date; updatedAt: Date };
const entrySelect = { id: true, accountId: true, amountMl: true, occurredAt: true, localDate: true, createdAt: true, updatedAt: true } as const;
const goalSelect = { id: true, goalMl: true, effectiveDate: true, revision: true } as const;

function dateLabel(value: Date): string { return value.toISOString().slice(0, 10); }

function entryResponse(entry: EntryRecord) {
  return {
    id: entry.id,
    amountMl: entry.amountMl,
    occurredAt: entry.occurredAt.toISOString(),
    localDate: entry.localDate ? dateLabel(entry.localDate) : null,
    createdAt: entry.createdAt.toISOString(),
    updatedAt: entry.updatedAt.toISOString(),
  };
}

function isUniqueConflict(error: unknown): boolean {
  return !!error && typeof error === 'object' && 'code' in error && error.code === 'P2002';
}

async function lockOwner(tx: Prisma.TransactionClient, accountId: string): Promise<void> {
  await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT id FROM accounts WHERE id = ${accountId}::uuid FOR UPDATE`);
}

function ensureNotFuture(instant: Date, now = new Date()): void {
  if (!Number.isFinite(instant.getTime()) || instant.getTime() > now.getTime()) {
    throw new HttpError(422, 'WATER_FUTURE_ENTRY', 'Drinking time cannot be in the future.');
  }
}

export async function getWaterDay(accountId: string, requestedDate?: string) {
  const date = requestedDate ?? waterToday();
  const localDate = waterDateValue(date);
  const [entries, goal] = await Promise.all([
    prisma.waterEntry.findMany({
      where: { accountId, localDate },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      select: entrySelect,
    }),
    prisma.waterGoalHistory.findFirst({
      where: { accountId, effectiveDate: { lte: localDate } },
      orderBy: { effectiveDate: 'desc' },
      select: goalSelect,
    }),
  ]);
  const totalMl = entries.reduce((total, entry) => total + entry.amountMl, 0);
  const goalValue = goal ? {
    id: goal.id,
    amountMl: goal.goalMl,
    effectiveDate: dateLabel(goal.effectiveDate),
    revision: goal.revision,
  } : null;
  return {
    date,
    timezone: WATER_TIMEZONE,
    entries: entries.map(entryResponse),
    totalMl,
    entryCount: entries.length,
    goal: goalValue,
    progressPercent: goalValue ? totalMl / goalValue.amountMl * 100 : null,
    remainingMl: goalValue ? Math.max(0, goalValue.amountMl - totalMl) : null,
    noGoal: goalValue === null,
  };
}

export async function listUnresolvedWaterEntries(accountId: string, cursor?: string) {
  const rows = await prisma.waterEntry.findMany({
    where: { accountId, localDate: null },
    orderBy: [{ occurredAt: 'desc' }, { id: 'asc' }],
    take: 101,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: entrySelect,
  });
  const hasMore = rows.length > 100;
  const page = hasMore ? rows.slice(0, 100) : rows;
  return { entries: page.map(entryResponse), nextCursor: hasMore ? page.at(-1)?.id ?? null : null };
}

export async function createWaterEntry(accountId: string, input: CreateInput) {
  const now = new Date();
  const occurredAt = input.occurredAt ? new Date(input.occurredAt) : now;
  ensureNotFuture(occurredAt, now);
  const localDate = waterDateValue(waterLocalDate(occurredAt));
  const entry = await prisma.$transaction(async (tx) => {
    await lockOwner(tx, accountId);
    return tx.waterEntry.create({ data: { accountId, amountMl: input.amountMl, occurredAt, localDate }, select: entrySelect });
  });
  return entryResponse(entry);
}

export async function updateWaterEntry(accountId: string, id: string, input: UpdateInput) {
  const entry = await prisma.$transaction(async (tx) => {
  await lockOwner(tx, accountId);
  const current = await tx.waterEntry.findFirst({ where: { id, accountId }, select: entrySelect });
  if (!current) throw new HttpError(404, 'WATER_ENTRY_NOT_FOUND', 'Water entry not found.');
  if (current.updatedAt.toISOString() !== new Date(input.expectedUpdatedAt).toISOString()) {
    throw new HttpError(409, 'WATER_ENTRY_CHANGED', 'This water entry changed elsewhere. Refresh and try again.');
  }
  if (current.localDate === null && input.occurredAt !== undefined) {
    throw new HttpError(409, 'WATER_ENTRY_ATTRIBUTION_REQUIRED', 'Confirm the unresolved entry attribution before changing its drinking time.');
  }

  const occurredAt = input.occurredAt === undefined ? undefined : new Date(input.occurredAt);
  if (occurredAt) ensureNotFuture(occurredAt);
  const localDate = occurredAt ? waterDateValue(waterLocalDate(occurredAt)) : undefined;
  const expected = new Date(input.expectedUpdatedAt);
  const changed = await tx.waterEntry.updateMany({
    where: { id, accountId, updatedAt: expected, localDate: current.localDate },
    data: {
      ...(input.amountMl === undefined ? {} : { amountMl: input.amountMl }),
      ...(occurredAt === undefined ? {} : { occurredAt, localDate }),
      updatedAt: new Date(Math.max(Date.now(), expected.getTime() + 1)),
    },
  });
  if (changed.count !== 1) throw new HttpError(409, 'WATER_ENTRY_CHANGED', 'This water entry changed elsewhere. Refresh and try again.');
  const updated = await tx.waterEntry.findFirst({ where: { id, accountId }, select: entrySelect });
  if (!updated) throw new HttpError(404, 'WATER_ENTRY_NOT_FOUND', 'Water entry not found.');
  return updated;
  });
  return entryResponse(entry);
}

export async function deleteWaterEntry(accountId: string, id: string, expectedUpdatedAt: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockOwner(tx, accountId);
    const deleted = await tx.waterEntry.deleteMany({ where: { id, accountId, updatedAt: new Date(expectedUpdatedAt) } });
    if (deleted.count === 1) return;
    const exists = await tx.waterEntry.findFirst({ where: { id, accountId }, select: { id: true } });
    if (!exists) throw new HttpError(404, 'WATER_ENTRY_NOT_FOUND', 'Water entry not found.');
    throw new HttpError(409, 'WATER_ENTRY_CHANGED', 'This water entry changed elsewhere. Refresh and try again.');
  });
}

export async function attributeLegacyWaterEntry(accountId: string, id: string, expectedUpdatedAt: string, confirmedLocalDate: string) {
  const entry = await prisma.$transaction(async (tx) => {
  await lockOwner(tx, accountId);
  const current = await tx.waterEntry.findFirst({ where: { id, accountId }, select: entrySelect });
  if (!current) throw new HttpError(404, 'WATER_ENTRY_NOT_FOUND', 'Water entry not found.');
  if (current.localDate !== null) throw new HttpError(409, 'WATER_ENTRY_ALREADY_ATTRIBUTED', 'This water entry has already been attributed.');
  if (current.updatedAt.toISOString() !== new Date(expectedUpdatedAt).toISOString()) {
    throw new HttpError(409, 'WATER_ENTRY_CHANGED', 'This water entry changed elsewhere. Refresh and try again.');
  }
  const derivedLocalDate = waterLocalDate(current.occurredAt);
  if (confirmedLocalDate !== derivedLocalDate) {
    throw new HttpError(409, 'WATER_ATTRIBUTION_PREVIEW_CHANGED', 'The attribution preview changed. Refresh and confirm again.');
  }
  const changed = await tx.waterEntry.updateMany({
    where: { id, accountId, updatedAt: new Date(expectedUpdatedAt), localDate: null },
    data: { localDate: waterDateValue(derivedLocalDate), updatedAt: new Date(Math.max(Date.now(), current.updatedAt.getTime() + 1)) },
  });
  if (changed.count !== 1) throw new HttpError(409, 'WATER_ENTRY_CHANGED', 'This water entry changed elsewhere. Refresh and try again.');
  const updated = await tx.waterEntry.findFirst({ where: { id, accountId }, select: entrySelect });
  if (!updated) throw new HttpError(404, 'WATER_ENTRY_NOT_FOUND', 'Water entry not found.');
  return updated;
  });
  return entryResponse(entry);
}

function sameGoal(a: { id: string; effectiveDate: Date; revision: number } | null, b: GoalInput['expectedApplicableGoal']): boolean {
  if (a === null || b === null) return a === null && b === null;
  return a.id === b.id && dateLabel(a.effectiveDate) === b.effectiveDate && a.revision === b.revision;
}

export async function setWaterGoalToday(accountId: string, input: GoalInput) {
  const today = waterToday();
  await prisma.$transaction(async (tx) => {
  await lockOwner(tx, accountId);
  if (input.effectiveDate !== today) throw new HttpError(409, 'WATER_GOAL_DATE_CHANGED', 'The selected goal date is no longer today. Refresh and try again.');
  const todayValue = waterDateValue(today);
  const applicable = await tx.waterGoalHistory.findFirst({
    where: { accountId, effectiveDate: { lte: todayValue } },
    orderBy: { effectiveDate: 'desc' },
    select: goalSelect,
  });
  if (!sameGoal(applicable, input.expectedApplicableGoal)) {
    throw new HttpError(409, 'WATER_GOAL_CHANGED', 'The applicable goal changed. Refresh and try again.');
  }

  if (applicable && dateLabel(applicable.effectiveDate) === today) {
    if (!input.confirmReplacement) throw new HttpError(409, 'WATER_GOAL_CONFIRMATION_REQUIRED', 'Confirm replacing today’s existing goal.');
    if (applicable.revision >= 2_147_483_647) throw new HttpError(409, 'WATER_GOAL_REVISION_EXHAUSTED', 'This goal can no longer be changed safely.');
    const changed = await tx.waterGoalHistory.updateMany({
      where: { id: applicable.id, accountId, effectiveDate: todayValue, revision: applicable.revision },
      data: { goalMl: input.goalMl, revision: { increment: 1 } },
    });
    if (changed.count !== 1) throw new HttpError(409, 'WATER_GOAL_CHANGED', 'The goal changed elsewhere. Refresh and try again.');
  } else {
    try {
      await tx.waterGoalHistory.create({
        data: { accountId, effectiveDate: todayValue, goalMl: input.goalMl, revision: 1 },
        select: goalSelect,
      });
    } catch (error) {
      if (isUniqueConflict(error)) throw new HttpError(409, 'WATER_GOAL_CONFLICT', 'A goal was created for today. Refresh and try again.');
      throw error;
    }
  }
  });
  return getWaterDay(accountId, today);
}
