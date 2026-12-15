import { z } from 'zod';

const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const preferencesSchema = z.object({
  modules: z.object({ tasks: z.boolean().optional(), timetable: z.boolean().optional(), water: z.boolean().optional(), sleep: z.boolean().optional() }).strict().optional(),
  taskMinutes: z.number().int().min(5).max(1440).optional(),
  timetableMinutes: z.number().int().min(5).max(1440).optional(),
  waterMinutes: z.number().int().min(15).max(360).optional(),
  sleepMinutes: z.number().int().min(5).max(360).optional(),
  preferredBedtime: clock.optional(),
  quietStart: clock.optional(),
  quietEnd: clock.optional(),
}).strict().refine((value) => Object.keys(value).length > 0 && (!value.modules || Object.keys(value.modules).length > 0), 'At least one reminder preference must be changed.');

export const notificationListQuery = z.object({ limit: z.coerce.number().int().min(1).max(50).default(20), cursor: z.string().uuid().optional() }).strict();
export const confirmSchema = z.object({ confirm: z.literal(true) }).strict();
