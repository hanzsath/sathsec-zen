import { z } from 'zod';
import { parseLocalDate } from '../tasks/dates.js';

export const MAX_WATER_ENTRY_ML = 10_000;
const localDate = z.string().refine((value) => parseLocalDate(value) !== null, 'Expected a valid YYYY-MM-DD date.');
const occurredAt = z.iso.datetime({ offset: true });
const amountMl = z.number().int().min(1).max(MAX_WATER_ENTRY_ML);

export const waterDayQuerySchema = z.object({ date: localDate.optional() }).strict();
export const waterUnresolvedQuerySchema = z.object({ cursor: z.uuid().optional() }).strict();
export const createWaterEntrySchema = z.object({ amountMl, occurredAt: occurredAt.optional() }).strict();
export const updateWaterEntrySchema = z.object({
  expectedUpdatedAt: occurredAt,
  amountMl: amountMl.optional(),
  occurredAt: occurredAt.optional(),
}).strict().refine((value) => value.amountMl !== undefined || value.occurredAt !== undefined, 'Provide an amount or drinking time to update.');
export const deleteWaterEntrySchema = z.object({ expectedUpdatedAt: occurredAt }).strict();
const goalReference = z.object({ id: z.uuid(), effectiveDate: localDate, revision: z.number().int().positive() }).strict();
export const setWaterGoalSchema = z.object({
  effectiveDate: localDate,
  goalMl: amountMl,
  expectedApplicableGoal: goalReference.nullable(),
  confirmReplacement: z.boolean(),
}).strict();
export const attributeWaterEntrySchema = z.object({
  expectedUpdatedAt: occurredAt,
  confirmedLocalDate: localDate,
  confirm: z.literal(true),
}).strict();
