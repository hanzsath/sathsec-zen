import { z } from 'zod';
import { isValidCalendarDate, parseCalendarTime } from '../../shared/tracking-time.js';

const uuid = z.uuid();
const dateOnly = z.string().refine(isValidCalendarDate, 'Expected a valid YYYY-MM-DD date.');
const localTime = z.string().refine((value) => parseCalendarTime(value) !== null, 'Use a valid 24-hour local time.');
const weekday = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6), z.literal(7)]);

export const ACTIVITY_COLORS = ['#A78BFA', '#818CF8', '#34D399', '#38BDF8', '#FBBF24', '#F87171', '#F472B6', '#94A3B8'] as const;
const color = z.enum(ACTIVITY_COLORS);

const scheduleFields = {
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(4000).nullable().optional(),
  weekdays: z.array(weekday).min(1).max(7).refine((days) => new Set(days).size === days.length, 'Choose each weekday only once.'),
  startTime: localTime,
  endTime: localTime,
  categoryId: uuid.nullable().optional(),
  color: color.default('#FBBF24'),
  enabled: z.boolean().default(true),
};

export const createActivitySchema = z.object(scheduleFields).strict().refine((value) => value.endTime > value.startTime, {
  path: ['endTime'], message: 'End time must be later than start time. Activities cannot cross midnight.',
});

export const updateActivitySchema = z.object({
  expectedUpdatedAt: z.iso.datetime({ offset: true }),
  title: scheduleFields.title.optional(),
  description: scheduleFields.description,
  weekdays: scheduleFields.weekdays.optional(),
  startTime: scheduleFields.startTime.optional(),
  endTime: scheduleFields.endTime.optional(),
  categoryId: scheduleFields.categoryId,
  color: color.optional(),
  enabled: z.boolean().optional(),
}).strict()
  .refine((value) => Object.keys(value).some((key) => key !== 'expectedUpdatedAt'), 'At least one activity field is required.')
  .refine((value) => value.startTime === undefined || value.endTime === undefined || value.endTime > value.startTime, {
    path: ['endTime'], message: 'End time must be later than start time. Activities cannot cross midnight.',
  });

export const removeActivitySchema = z.object({ expectedUpdatedAt: z.iso.datetime({ offset: true }) }).strict();

export const timetableQuerySchema = z.object({
  date: dateOnly.optional(),
  view: z.enum(['week', 'day']).default('week'),
  categoryId: uuid.optional(),
  includeDisabled: z.enum(['true', 'false']).default('true'),
}).strict();

export const timetableDateQuerySchema = z.object({ date: dateOnly.optional() }).strict();

export const executionDateQuerySchema = z.object({ date: dateOnly.optional() }).strict();
const actualInstant = z.iso.datetime({ offset: true });
export const recordOccurrenceSchema = z.object({
  versionId: uuid,
  occurrenceDate: dateOnly,
  scheduledDate: dateOnly,
  startTime: localTime,
  endTime: localTime,
  status: z.enum(['COMPLETED', 'MISSED', 'SKIPPED']),
  actualStartAt: actualInstant.nullable().optional(),
  actualEndAt: actualInstant.nullable().optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
}).strict().refine((value) => value.endTime > value.startTime, { path: ['endTime'], message: 'Planned end must be later than planned start.' })
  .refine((value) => !value.actualStartAt || !value.actualEndAt || Date.parse(value.actualEndAt) > Date.parse(value.actualStartAt), { path: ['actualEndAt'], message: 'Actual end must be after actual start.' });
export const updateOccurrenceSchema = z.object({
  expectedUpdatedAt: z.iso.datetime({ offset: true }),
  status: z.enum(['COMPLETED', 'MISSED', 'SKIPPED']),
  actualStartAt: actualInstant.nullable().optional(),
  actualEndAt: actualInstant.nullable().optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
  confirmCorrection: z.boolean().default(false),
}).strict().refine((value) => !value.actualStartAt || !value.actualEndAt || Date.parse(value.actualEndAt) > Date.parse(value.actualStartAt), { path: ['actualEndAt'], message: 'Actual end must be after actual start.' });

export const timetableSummaryQuerySchema = z.object({ date: dateOnly.optional(), categoryId: uuid.optional() }).strict();
