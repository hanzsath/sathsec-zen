import { z } from 'zod';
import { isValidCalendarDate } from '../../shared/tracking-time.js';

const dateOnly = z.string().refine(isValidCalendarDate, 'Expected a valid YYYY-MM-DD date.');
const uuid = z.uuid();

export const createTaskSchema = z.object({
  title: z.string().trim().min(1).max(240),
  description: z.string().trim().max(10000).nullable().optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH']).default('MEDIUM'),
  categoryId: uuid.nullable().optional(),
  scheduledDate: dateOnly.nullable().optional(),
  deadlineDate: dateOnly.nullable().optional(),
}).strict();

export const updateTaskSchema = z.object({
  expectedUpdatedAt: z.iso.datetime({ offset: true }),
  title: z.string().trim().min(1).max(240).optional(),
  description: z.string().trim().max(10000).nullable().optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
  categoryId: uuid.nullable().optional(),
  scheduledDate: dateOnly.nullable().optional(),
  deadlineDate: dateOnly.nullable().optional(),
  status: z.enum(['PENDING', 'COMPLETED', 'MISSED', 'CANCELLED']).optional(),
  outcomeNotes: z.string().trim().max(4000).nullable().optional(),
}).strict().refine((value) => Object.keys(value).some((key) => key !== 'expectedUpdatedAt'), 'At least one task field is required.');

export const deleteTaskSchema = z.object({ expectedUpdatedAt: z.iso.datetime({ offset: true }), confirm: z.literal(true) }).strict();
export const recoveryTaskSchema = z.object({
  expectedUpdatedAt: z.iso.datetime({ offset: true }),
  confirm: z.literal(true),
  scheduledDate: dateOnly.nullable().optional(),
  deadlineDate: dateOnly.nullable().optional(),
}).strict();
export const archiveTaskSchema = z.object({ expectedUpdatedAt: z.iso.datetime({ offset: true }) }).strict();
export const correctTaskOutcomeSchema = z.object({
  expectedUpdatedAt: z.iso.datetime({ offset: true }),
  expectedOutcomeId: uuid.nullable(),
  status: z.enum(['PENDING', 'COMPLETED', 'MISSED', 'CANCELLED']),
  notes: z.string().trim().max(4000).nullable().optional(),
  confirm: z.literal(true),
}).strict();

export const taskListQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  status: z.enum(['PENDING', 'COMPLETED', 'MISSED', 'CANCELLED']).optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
  categoryId: uuid.optional(),
  date: dateOnly.optional(),
  view: z.enum(['all', 'today', 'upcoming', 'overdue', 'completed', 'missed', 'history', 'archived']).default('all'),
  includeArchived: z.enum(['true', 'false']).default('false'),
  sortBy: z.enum(['deadline', 'priority', 'createdAt', 'updatedAt']).default('deadline'),
  sortOrder: z.enum(['asc', 'desc']).default('asc'),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
}).strict();

export const categoryCreateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
}).strict();

export const categoryUpdateSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
  active: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, 'At least one category field is required.');

export const categoryListQuerySchema = z.object({ includeInactive: z.enum(['true', 'false']).default('false') }).strict();
