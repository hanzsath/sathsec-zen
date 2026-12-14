import { z } from 'zod';

const instant = z.iso.datetime({ offset: true });
const quality = z.enum(['POOR', 'FAIR', 'GOOD', 'GREAT']);
const entryType = z.enum(['MAIN', 'NAP']);
const fields = {
  type: entryType,
  bedtime: instant,
  wakeTime: instant,
  awakeMinutes: z.number().int().min(0).max(1440).nullable(),
  quality: quality.nullable().optional(),
  notes: z.string().max(4000).nullable().optional(),
};

export const sleepDateQuery = z.object({ date: z.iso.date().optional() }).strict();
export const createSleepEntry = z.object(fields).strict();
export const updateSleepEntry = z.object({ expectedUpdatedAt: instant, type: entryType.optional(), bedtime: instant.optional(), wakeTime: instant.optional(), awakeMinutes: z.number().int().min(0).max(1440).nullable().optional(), quality: quality.nullable().optional(), notes: z.string().max(4000).nullable().optional() }).strict()
  .refine((value) => Object.keys(value).some((key) => key !== 'expectedUpdatedAt'), 'Provide at least one field to update.');
export const deleteSleepEntry = z.object({ expectedUpdatedAt: instant, confirm: z.literal(true) }).strict();
export const setSleepGoal = z.object({ goalMinutes: z.number().int().min(180).max(900) }).strict();
