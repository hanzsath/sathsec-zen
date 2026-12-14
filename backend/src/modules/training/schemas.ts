import { z } from 'zod';
import { isValidCalendarDate } from '../../shared/tracking-time.js';

const uuid = z.uuid();
const dateOnly = z.string().refine(isValidCalendarDate, 'Expected a valid YYYY-MM-DD date.');
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const referenceUrl = z.string().url().max(2048).refine((value) => {
  try { const parsed = new URL(value); return parsed.protocol === 'https:' && !parsed.username && !parsed.password; } catch { return false; }
}, 'Reference links must use HTTPS.').nullable().optional();
const type = z.enum(['CALISTHENICS', 'YOGA']);
const mode = z.enum(['REPETITIONS', 'DURATION']);
const side = z.enum(['LEFT', 'RIGHT', 'BOTH']).nullable().optional();
const repetitions = z.number().int().min(0).max(10_000).nullable().optional();
const plannedSeconds = z.number().int().min(1).max(86_400).nullable().optional();
const actualSeconds = z.number().int().min(0).max(86_400).nullable().optional();
const restSeconds = z.number().int().min(0).max(3_600).nullable().optional();
const failedAttempts = z.number().int().min(0).max(1_000).nullable().optional();
const position = z.number().int().min(1).max(100);
export const exerciseCreateSchema = z.object({
  name: z.string().trim().min(1).max(160), type, trackingMode: mode,
  primaryMuscles: z.array(z.string().trim().min(1).max(80)).max(12).default([]),
  secondaryMuscles: z.array(z.string().trim().min(1).max(80)).max(12).default([]),
  difficulty: z.string().trim().max(40).nullable().optional(), variation: optionalText(160),
  instructions: optionalText(4000), techniqueNotes: optionalText(4000), personalNotes: optionalText(4000), referenceUrl,
}).strict();
export const exerciseUpdateSchema = exerciseCreateSchema.partial().extend({ expectedUpdatedAt: z.iso.datetime({ offset: true }) }).strict()
  .refine((value) => Object.keys(value).some((key) => key !== 'expectedUpdatedAt'), 'At least one exercise field is required.');
export const exerciseListSchema = z.object({ type, includeArchived: z.enum(['true', 'false']).default('false') }).partial().strict();
export const archiveSchema = z.object({ expectedUpdatedAt: z.iso.datetime({ offset: true }) }).strict();

const planSetSchema = z.object({
  position, side, targetRepetitions: repetitions, targetHoldSeconds: plannedSeconds, plannedRestSeconds: restSeconds,
}).strict().refine((value) => value.targetRepetitions !== undefined && value.targetRepetitions !== null || value.targetHoldSeconds !== undefined && value.targetHoldSeconds !== null, 'Each planned set needs a repetition or hold target.');
const planExerciseSchema = z.object({ exerciseId: uuid, position, notes: optionalText(2000), sets: z.array(planSetSchema).min(1).max(100) }).strict()
  .refine((value) => new Set(value.sets.map((set) => set.position)).size === value.sets.length, 'Set positions must be unique.');
const weekdays = z.array(z.number().int().min(1).max(7)).max(7).default([]).refine((days) => new Set(days).size === days.length, 'Weekdays must be unique.');
const planFields = { name: z.string().trim().min(1).max(160), type, weekdays, notes: optionalText(4000), exercises: z.array(planExerciseSchema).max(40) };
export const planCreateSchema = z.object({ ...planFields, weekdays: weekdays.default([]), exercises: planFields.exercises.default([]) }).strict()
  .refine((value) => new Set(value.exercises.map((exercise) => exercise.position)).size === value.exercises.length, 'Exercise positions must be unique.');
export const planUpdateSchema = z.object({ name: planFields.name.optional(), type: type.optional(), weekdays: z.array(z.number().int().min(1).max(7)).max(7).optional().refine((days) => days === undefined || new Set(days).size === days.length, 'Weekdays must be unique.'), notes: optionalText(4000), exercises: planFields.exercises.optional(), expectedUpdatedAt: z.iso.datetime({ offset: true }) }).strict()
  .refine((value) => Object.keys(value).some((key) => key !== 'expectedUpdatedAt'), 'At least one plan field is required.')
  .refine((value) => value.exercises === undefined || new Set(value.exercises.map((exercise) => exercise.position)).size === value.exercises.length, 'Exercise positions must be unique.');
export const planListSchema = z.object({ type, includeArchived: z.enum(['true', 'false']).default('false') }).partial().strict();

export const sessionSetSchema = z.object({
  position, side, plannedRepetitions: repetitions, actualRepetitions: repetitions, failedAttempts,
  plannedHoldSeconds: plannedSeconds, actualHoldSeconds: actualSeconds, plannedRestSeconds: restSeconds,
  actualRestSeconds: restSeconds, outcome: z.enum(['COMPLETED', 'PARTIAL', 'FAILED', 'SKIPPED']).nullable().optional(),
  perceivedDifficulty: z.number().int().min(1).max(10).nullable().optional(), notes: optionalText(2000),
}).strict();
const sessionExerciseSchema = z.object({ exerciseId: uuid.nullable().optional(), position, exerciseName: z.string().trim().min(1).max(160), type, trackingMode: mode, notes: optionalText(2000), sets: z.array(sessionSetSchema).max(100) }).strict()
  .refine((value) => new Set(value.sets.map((set) => set.position)).size === value.sets.length, 'Set positions must be unique.');
const sessionCore = {
  title: z.string().trim().min(1).max(160), type, localDate: dateOnly, planId: uuid.nullable().optional(),
  status: z.enum(['PLANNED', 'IN_PROGRESS']).default('PLANNED'),
  startedAt: z.iso.datetime({ offset: true }).nullable().optional(), finishedAt: z.iso.datetime({ offset: true }).nullable().optional(),
  notes: optionalText(4000), exercises: z.array(sessionExerciseSchema).max(40).default([]),
};
export const sessionCreateSchema = z.object({ ...sessionCore, requestKey: uuid.optional() }).strict()
  .refine((value) => new Set(value.exercises.map((exercise) => exercise.position)).size === value.exercises.length, 'Exercise positions must be unique.')
  .refine((value) => !value.startedAt || !value.finishedAt || Date.parse(value.finishedAt) > Date.parse(value.startedAt), { path: ['finishedAt'], message: 'Session finish must be after its start.' });
export const sessionUpdateSchema = z.object({ ...sessionCore, expectedUpdatedAt: z.iso.datetime({ offset: true }) }).strict()
  .refine((value) => new Set(value.exercises.map((exercise) => exercise.position)).size === value.exercises.length, 'Exercise positions must be unique.')
  .refine((value) => !value.startedAt || !value.finishedAt || Date.parse(value.finishedAt) > Date.parse(value.startedAt), { path: ['finishedAt'], message: 'Session finish must be after its start.' });
export const finalizeSchema = z.object({ expectedUpdatedAt: z.iso.datetime({ offset: true }), status: z.enum(['COMPLETED', 'PARTIAL', 'MISSED', 'SKIPPED', 'CANCELLED']), finishedAt: z.iso.datetime({ offset: true }).nullable().optional() }).strict();
const setCorrectionSchema = z.object({
  id: uuid, actualRepetitions: repetitions, failedAttempts, actualHoldSeconds: actualSeconds,
  actualRestSeconds: restSeconds, outcome: z.enum(['COMPLETED', 'PARTIAL', 'FAILED', 'SKIPPED']).nullable().optional(),
  perceivedDifficulty: z.number().int().min(1).max(10).nullable().optional(), notes: optionalText(2000),
}).strict().refine((value) => Object.keys(value).some((key) => key !== 'id'), 'A set correction must change a recorded value.');
const correctedReplacementSchema = z.object({
  status: z.enum(['COMPLETED', 'PARTIAL', 'MISSED', 'SKIPPED', 'CANCELLED']),
  title: z.string().trim().min(1).max(160).optional(), localDate: dateOnly.optional(),
  startedAt: z.iso.datetime({ offset: true }).nullable().optional(), finishedAt: z.iso.datetime({ offset: true }).nullable().optional(),
  notes: optionalText(4000), setCorrections: z.array(setCorrectionSchema).max(400).default([]),
}).strict().refine((value) => !value.startedAt || !value.finishedAt || Date.parse(value.finishedAt) > Date.parse(value.startedAt), { path: ['finishedAt'], message: 'Session finish must be after its start.' });
export const correctSchema = z.object({ expectedUpdatedAt: z.iso.datetime({ offset: true }), correctionReason: z.string().trim().min(1).max(2000), confirm: z.literal(true), replacement: correctedReplacementSchema }).strict();
export const recoverySchema = z.object({ expectedUpdatedAt: z.iso.datetime({ offset: true }), requestKey: uuid, confirm: z.literal(true), localDate: dateOnly, title: z.string().trim().min(1).max(160) }).strict();
export const historyQuerySchema = z.object({
  from: dateOnly.optional(), to: dateOnly.optional(), type: type.optional(), exerciseId: uuid.optional(), planId: uuid.optional(),
  status: z.enum(['PLANNED', 'IN_PROGRESS', 'COMPLETED', 'PARTIAL', 'MISSED', 'SKIPPED', 'CANCELLED']).optional(),
  cursor: uuid.optional(), limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict().refine((value) => !value.from || !value.to || value.from <= value.to, { path: ['to'], message: 'End date must not precede start date.' });
export const progressQuerySchema = z.object({ from: dateOnly.optional(), to: dateOnly.optional() }).strict().refine((value) => !value.from || !value.to || value.from <= value.to);
export const idParamSchema = uuid;
