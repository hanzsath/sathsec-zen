/* eslint-disable @typescript-eslint/no-explicit-any */
import { Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { HttpError } from '../../middleware/errors.js';
import { calendarDateLabel, calendarDateValue, currentSriLankaDate, sriLankaDateForInstant, sriLankaDayEnd, sriLankaDayStart } from '../../shared/tracking-time.js';
import type { z } from 'zod';
import type { archiveTaskSchema, categoryCreateSchema, categoryUpdateSchema, correctTaskOutcomeSchema, createTaskSchema, recoveryTaskSchema, taskListQuerySchema, updateTaskSchema } from './schemas.js';

const taskInclude = { category: { select: { id: true, name: true, color: true, active: true } } } as const;
type CreateTaskInput = z.infer<typeof createTaskSchema>;
type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
type ListQuery = z.infer<typeof taskListQuerySchema>;
type CategoryCreateInput = z.infer<typeof categoryCreateSchema>;
type CategoryUpdateInput = z.infer<typeof categoryUpdateSchema>;
type RecoveryInput = z.infer<typeof recoveryTaskSchema>;
type CorrectionInput = z.infer<typeof correctTaskOutcomeSchema>;

const historyClient = (tx: any) => tx.taskOutcomeHistory;

function dateLabel(value: Date | null): string | null { return value ? calendarDateLabel(value) : null; }

export function taskResponse(task: any) {
  return {
    id: task.id,
    title: task.title,
    description: task.description,
    priority: task.priority,
    status: task.status,
    category: task.category ?? null,
    scheduledDate: dateLabel(task.scheduledDate ?? null),
    deadlineDate: task.scheduledDate && task.deadline ? sriLankaDateForInstant(task.deadline) : null,
    legacyDeadlineAt: task.deadline && !task.scheduledDate ? task.deadline.toISOString() : null,
    legacyDeadlineDateUnknown: Boolean(task.deadline && !task.scheduledDate),
    archivedAt: task.archivedAt?.toISOString() ?? null,
    recoveryOfTask: task.recoveryOf ? { id: task.recoveryOf.id, title: task.recoveryOf.title, status: task.recoveryOf.status } : null,
    recoveryAttempts: (task.recoveries ?? []).map((recovery: any) => ({ id: recovery.id, title: recovery.title, status: recovery.status, scheduledDate: dateLabel(recovery.scheduledDate ?? null), archivedAt: recovery.archivedAt?.toISOString() ?? null })),
    legacyOutcome: ['COMPLETED', 'MISSED', 'CANCELLED'].includes(task.status) && (!(task.outcomes?.length) || task.outcomes.some((outcome: any) => outcome.outcomeAt == null)),
    outcomes: (task.outcomes ?? []).map((outcome: any) => ({
      id: outcome.id, status: outcome.status, titleSnapshot: outcome.titleSnapshot,
      scheduledDate: dateLabel(outcome.scheduledDate), deadlineSnapshot: outcome.deadlineSnapshot?.toISOString() ?? null,
      outcomeAt: outcome.outcomeAt?.toISOString() ?? null, completedAt: outcome.completedAt?.toISOString() ?? null,
      notes: outcome.notes, createdAt: outcome.createdAt.toISOString(), correctsOutcomeId: outcome.correctsOutcomeId ?? null,
      legacySnapshot: outcome.outcomeAt == null,
    })),
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
    completedAt: task.completedAt?.toISOString() ?? null,
    overdue: task.status === 'PENDING' && task.deadline !== null && task.deadline.getTime() < Date.now(),
  };
}

function outcomeSnapshot(task: any, values: { status?: string; outcomeAt?: Date | null; completedAt?: Date | null; notes?: string | null; correctsOutcomeId?: string | null } = {}) {
  return {
    taskId: task.id,
    status: values.status ?? task.status,
    titleSnapshot: task.title,
    scheduledDate: task.scheduledDate ?? null,
    deadlineSnapshot: task.deadline ?? null,
    outcomeAt: values.outcomeAt ?? null,
    completedAt: values.completedAt ?? null,
    notes: values.notes ?? null,
    correctsOutcomeId: values.correctsOutcomeId ?? null,
  };
}

async function ensureLegacyOutcomeSnapshot(tx: any, task: any): Promise<any | null> {
  if (!['COMPLETED', 'MISSED', 'CANCELLED'].includes(task.status)) return null;
  const history = historyClient(tx);
  const existing = await history.findFirst({ where: { taskId: task.id }, orderBy: { createdAt: 'desc' } });
  if (existing) return existing;
  return history.create({ data: outcomeSnapshot(task, { completedAt: task.completedAt ?? null }) });
}

async function lockTask(tx: any, accountId: string, id: string): Promise<void> {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM accounts WHERE id = ${accountId}::uuid FOR UPDATE`);
  await tx.$queryRaw(Prisma.sql`SELECT id FROM tasks WHERE id = ${id}::uuid AND account_id = ${accountId}::uuid FOR UPDATE`);
}

function handleUnique(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    throw new HttpError(409, 'CATEGORY_EXISTS', 'A category with that name already exists.');
  }
  throw error;
}

async function assertCategory(accountId: string, categoryId: string | null | undefined, tx: Prisma.TransactionClient = prisma): Promise<void> {
  if (categoryId == null) return;
  const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM categories
    WHERE id = ${categoryId}::uuid AND account_id = ${accountId}::uuid
    FOR SHARE
  `);
  if (locked.length === 0) throw new HttpError(422, 'INVALID_CATEGORY', 'Choose an active category.');
  const category = await tx.category.findFirst({ where: { id: categoryId, accountId, active: true }, select: { id: true } });
  if (!category) throw new HttpError(422, 'INVALID_CATEGORY', 'Choose an active category.');
}

export async function createTask(accountId: string, input: CreateTaskInput) {
  const task = await prisma.$transaction(async (tx) => {
    await assertCategory(accountId, input.categoryId, tx);
    return tx.task.create({
      data: {
        accountId,
        title: input.title,
        description: input.description?.trim() || null,
        priority: input.priority,
        categoryId: input.categoryId ?? null,
        scheduledDate: input.scheduledDate ? calendarDateValue(input.scheduledDate) : input.deadlineDate ? calendarDateValue(input.deadlineDate) : null,
        deadline: input.deadlineDate ? sriLankaDayEnd(input.deadlineDate) : null,
        status: 'PENDING',
      },
      include: taskInclude,
    });
  });
  return taskResponse(task);
}

function transitionStatus(current: string, next: string): boolean {
  if (current === next) return true;
  if (current === 'PENDING') return next === 'COMPLETED' || next === 'MISSED' || next === 'CANCELLED';
  return false;
}

export async function updateTask(accountId: string, id: string, input: UpdateTaskInput) {
  const result = await prisma.$transaction(async (tx) => {
    await lockTask(tx, accountId, id);
    const current = await tx.task.findFirst({ where: { id, accountId }, include: taskInclude });
    if (!current) throw new HttpError(404, 'TASK_NOT_FOUND', 'Task not found.');
    const fullCurrent = current as any;
    if (fullCurrent.archivedAt) throw new HttpError(409, 'TASK_ARCHIVED', 'Restore this task before editing it.');
    if (current.updatedAt.toISOString() !== new Date(input.expectedUpdatedAt).toISOString()) {
      throw new HttpError(409, 'TASK_CHANGED', 'This task changed elsewhere. Refresh it and try again.');
    }
    if (input.status && !transitionStatus(current.status, input.status)) {
      throw new HttpError(422, 'INVALID_STATUS_TRANSITION', current.status === 'MISSED' ? 'A missed task stays missed. Create a linked recovery task instead.' : 'This task status transition is not allowed.');
    }
    if (current.status === 'MISSED' && (input.scheduledDate !== undefined || input.deadlineDate !== undefined)) {
      throw new HttpError(409, 'MISSED_TASK_RECOVERY_REQUIRED', 'Create a linked recovery task instead of rescheduling a missed task.');
    }
    if (input.categoryId !== undefined) await assertCategory(accountId, input.categoryId, tx);
    const data: Prisma.TaskUncheckedUpdateManyInput = {};
    if (input.title !== undefined) data.title = input.title;
    if (input.description !== undefined) data.description = input.description?.trim() || null;
    if (input.priority !== undefined) data.priority = input.priority;
    if (input.categoryId !== undefined) data.categoryId = input.categoryId;
    if (input.scheduledDate !== undefined) data.scheduledDate = input.scheduledDate ? calendarDateValue(input.scheduledDate) : null;
    else if (input.deadlineDate !== undefined && !fullCurrent.scheduledDate) data.scheduledDate = input.deadlineDate ? calendarDateValue(input.deadlineDate) : null;
    if (input.deadlineDate !== undefined) data.deadline = input.deadlineDate ? sriLankaDayEnd(input.deadlineDate) : null;
    let outcomeRecordedAt: Date | null = null;
    if (input.status !== undefined) {
      data.status = input.status;
      outcomeRecordedAt = new Date();
      data.completedAt = input.status === 'COMPLETED'
        ? outcomeRecordedAt
        : null;
    }
    const changed = await tx.task.updateMany({
      where: { id, accountId, updatedAt: current.updatedAt },
      data,
    });
    if (changed.count !== 1) throw new HttpError(409, 'TASK_CHANGED', 'This task changed elsewhere. Refresh it and try again.');
    if (input.status && input.status !== current.status && ['COMPLETED', 'MISSED', 'CANCELLED'].includes(input.status)) {
      const currentTask = { ...fullCurrent, ...data };
      await historyClient(tx).create({ data: outcomeSnapshot(currentTask, {
        status: input.status,
        outcomeAt: outcomeRecordedAt,
        completedAt: input.status === 'COMPLETED' ? outcomeRecordedAt : null,
        notes: input.outcomeNotes ?? null,
      }) });
    }
    if (input.outcomeNotes !== undefined && !input.status) throw new HttpError(422, 'OUTCOME_STATUS_REQUIRED', 'Outcome notes require recording a terminal task status.');
    return (tx as any).task.findFirstOrThrow({ where: { id, accountId }, include: {
      ...taskInclude,
      recoveryOf: { select: { id: true, title: true, status: true } },
      recoveries: { select: { id: true, title: true, status: true, scheduledDate: true, archivedAt: true }, orderBy: { createdAt: 'desc' } },
      outcomes: { orderBy: { createdAt: 'desc' }, take: 10 },
    } });
  });
  return taskResponse(result as any);
}

export async function deleteTask(accountId: string, id: string, expectedUpdatedAt: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockTask(tx, accountId, id);
    const task = await (tx as any).task.findFirst({ where: { id, accountId }, select: { id: true, updatedAt: true, recoveryOfTaskId: true } });
    if (!task) throw new HttpError(404, 'TASK_NOT_FOUND', 'Task not found.');
    if (task.updatedAt.toISOString() !== new Date(expectedUpdatedAt).toISOString()) throw new HttpError(409, 'TASK_CHANGED', 'This task changed elsewhere. Refresh it and try again.');
    const historyCount = await historyClient(tx).count({ where: { taskId: id } });
    const childCount = await (tx as any).task.count({ where: { accountId, recoveryOfTaskId: id } });
    if (historyCount || childCount || task.recoveryOfTaskId) throw new HttpError(409, 'TASK_HISTORY_RESTRICTS_DELETE', 'Tasks with outcome history or recovery relationships must be archived, not permanently deleted.');
    const deleted = await (tx as any).task.deleteMany({ where: { id, accountId, updatedAt: task.updatedAt } });
    if (deleted.count !== 1) throw new HttpError(409, 'TASK_CHANGED', 'This task changed elsewhere. Refresh it and try again.');
  });
}

function taskWhere(accountId: string, query: ListQuery): Prisma.TaskWhereInput {
  const now = new Date();
  const today = currentSriLankaDate(now);
  const start = sriLankaDayStart(today);
  const end = sriLankaDayEnd(today);
  const where: any = { accountId };
  const and: any[] = [];
  if (query.view === 'archived') where.archivedAt = { not: null };
  else if (query.includeArchived !== 'true') where.archivedAt = null;
  if (query.status) where.status = query.status;
  if (query.priority) where.priority = query.priority;
  if (query.categoryId) where.categoryId = query.categoryId;
  if (query.q) and.push({ OR: [
    { title: { contains: query.q, mode: 'insensitive' } },
    { description: { contains: query.q, mode: 'insensitive' } },
  ] });
  if (query.date) and.push({ OR: [
    { scheduledDate: calendarDateValue(query.date) },
    { scheduledDate: null, deadline: { gte: sriLankaDayStart(query.date), lte: sriLankaDayEnd(query.date) } },
  ] });
  if (query.view === 'today') and.push({ OR: [
    { scheduledDate: calendarDateValue(today) },
    { scheduledDate: null, deadline: { gte: start, lte: end } },
  ] });
  if (query.view === 'upcoming') {
    where.status = 'PENDING';
    where.deadline = { gt: end };
  }
  if (query.view === 'overdue') {
    where.status = 'PENDING';
    where.deadline = { lt: now };
  }
  if (query.view === 'completed') where.status = 'COMPLETED';
  if (query.view === 'missed') where.status = 'MISSED';
  if (query.view === 'history') where.status = { in: ['COMPLETED', 'MISSED', 'CANCELLED'] };
  if (and.length) where.AND = and;
  return where as any;
}

function taskOrder(query: ListQuery): Prisma.TaskOrderByWithRelationInput[] {
  if (query.sortBy === 'priority') return [{ priority: query.sortOrder === 'asc' ? 'asc' : 'desc' }, { createdAt: 'desc' }, { id: 'asc' }];
  if (query.sortBy === 'deadline') return [{ deadline: { sort: query.sortOrder, nulls: 'last' } }, { id: 'asc' }];
  return [{ [query.sortBy]: query.sortOrder }, { id: 'asc' }];
}

export async function listTasks(accountId: string, query: ListQuery) {
  const where = taskWhere(accountId, query);
  const [rows, total] = await prisma.$transaction([
    (prisma as any).task.findMany({ where, include: {
      ...taskInclude,
      recoveryOf: { select: { id: true, title: true, status: true } },
      recoveries: { select: { id: true, title: true, status: true, scheduledDate: true, archivedAt: true }, orderBy: { createdAt: 'desc' } },
      outcomes: { orderBy: { createdAt: 'desc' }, take: 10 },
    }, orderBy: taskOrder(query), skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
    prisma.task.count({ where }),
  ]);
  return {
    items: (rows as any[]).map((task: any) => taskResponse(task)),
    page: query.page,
    pageSize: query.pageSize,
    total,
    totalPages: Math.ceil(total / query.pageSize),
  };
}

export async function getTask(accountId: string, id: string) {
  const task = await (prisma as any).task.findFirst({ where: { id, accountId }, include: {
    ...taskInclude,
    recoveryOf: { select: { id: true, title: true, status: true } },
    recoveries: { select: { id: true, title: true, status: true, scheduledDate: true, archivedAt: true }, orderBy: { createdAt: 'desc' } },
    outcomes: { orderBy: { createdAt: 'asc' } },
  } });
  if (!task) throw new HttpError(404, 'TASK_NOT_FOUND', 'Task not found.');
  return taskResponse(task);
}

export async function listTaskOutcomes(accountId: string, id: string) {
  const task = await (prisma as any).task.findFirst({ where: { id, accountId }, select: { id: true, status: true, completedAt: true } });
  if (!task) throw new HttpError(404, 'TASK_NOT_FOUND', 'Task not found.');
  const outcomes = await historyClient(prisma).findMany({ where: { taskId: id }, orderBy: { createdAt: 'asc' } });
  return { outcomes: outcomes.map((row: any) => ({ ...row, legacySnapshot: row.outcomeAt == null })), legacyOutcome: ['COMPLETED', 'MISSED', 'CANCELLED'].includes(task.status) && (outcomes.length === 0 || outcomes.some((row: any) => row.outcomeAt == null)), currentStatus: task.status, completedAt: task.completedAt?.toISOString() ?? null };
}

export async function recoverTask(accountId: string, id: string, input: RecoveryInput) {
  return prisma.$transaction(async (tx) => {
    await lockTask(tx, accountId, id);
    const source = await (tx as any).task.findFirst({ where: { id, accountId }, include: taskInclude });
    if (!source) throw new HttpError(404, 'TASK_NOT_FOUND', 'Task not found.');
    if (source.updatedAt.toISOString() !== new Date(input.expectedUpdatedAt).toISOString()) throw new HttpError(409, 'TASK_CHANGED', 'This task changed elsewhere. Refresh it and try again.');
    if (source.status !== 'MISSED') throw new HttpError(409, 'RECOVERY_REQUIRES_MISSED_TASK', 'Only a missed task can have a recovery task.');
    await ensureLegacyOutcomeSnapshot(tx, source);
    const consumedUpdatedAt = new Date(Math.max(Date.now(), source.updatedAt.getTime() + 1));
    const consumed = await (tx as any).task.updateMany({ where: { id, accountId, status: 'MISSED', updatedAt: source.updatedAt }, data: { updatedAt: consumedUpdatedAt } });
    if (consumed.count !== 1) throw new HttpError(409, 'TASK_CHANGED', 'This task changed elsewhere. Refresh it and try again.');
    const recovery = await (tx as any).task.create({ data: {
      accountId,
      categoryId: source.categoryId,
      title: source.title,
      description: source.description,
      priority: source.priority,
      status: 'PENDING',
      scheduledDate: input.scheduledDate ? calendarDateValue(input.scheduledDate) : null,
      deadline: input.deadlineDate ? sriLankaDayEnd(input.deadlineDate) : null,
      recoveryOfTaskId: id,
    }, include: { ...taskInclude, recoveryOf: { select: { id: true, title: true, status: true } } } });
    const updatedSource = await (tx as any).task.findFirstOrThrow({ where: { id, accountId }, include: {
      ...taskInclude,
      recoveryOf: { select: { id: true, title: true, status: true } },
      recoveries: { select: { id: true, title: true, status: true, scheduledDate: true, archivedAt: true }, orderBy: { createdAt: 'desc' } },
      outcomes: { orderBy: { createdAt: 'asc' } },
    } });
    return { task: taskResponse(recovery), original: taskResponse(updatedSource) };
  });
}

export async function archiveTask(accountId: string, id: string, input: z.infer<typeof archiveTaskSchema>, restore = false) {
  const updated = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM accounts WHERE id = ${accountId}::uuid FOR UPDATE`);
    await tx.$queryRaw(Prisma.sql`SELECT id FROM tasks WHERE id = ${id}::uuid AND account_id = ${accountId}::uuid FOR UPDATE`);
  if (!restore) {
    const task = await (tx as any).task.findFirst({ where: { id, accountId }, select: { status: true } });
    if (!task) throw new HttpError(404, 'TASK_NOT_FOUND', 'Task not found.');
    if (!['COMPLETED', 'MISSED', 'CANCELLED'].includes(task.status)) throw new HttpError(409, 'TASK_ARCHIVE_REQUIRES_TERMINAL_STATUS', 'Only completed, missed, or cancelled tasks can be archived.');
  }
  const changed = await (tx as any).task.updateMany({
    where: { id, accountId, updatedAt: new Date(input.expectedUpdatedAt), archivedAt: restore ? { not: null } : null },
    data: { archivedAt: restore ? null : new Date(), updatedAt: new Date(Math.max(Date.now(), new Date(input.expectedUpdatedAt).getTime() + 1)) },
  });
  if (changed.count !== 1) {
    const exists = await (tx as any).task.findFirst({ where: { id, accountId }, select: { id: true } });
    if (!exists) throw new HttpError(404, 'TASK_NOT_FOUND', 'Task not found.');
    throw new HttpError(409, 'TASK_CHANGED', 'This task changed elsewhere. Refresh it and try again.');
  }
    return (tx as any).task.findFirstOrThrow({ where: { id, accountId }, include: taskInclude });
  });
  return taskResponse(updated);
}

export async function correctTaskOutcome(accountId: string, id: string, input: CorrectionInput) {
  return prisma.$transaction(async (tx) => {
    await lockTask(tx, accountId, id);
    const current = await (tx as any).task.findFirst({ where: { id, accountId }, include: taskInclude });
    if (!current) throw new HttpError(404, 'TASK_NOT_FOUND', 'Task not found.');
    if (current.updatedAt.toISOString() !== new Date(input.expectedUpdatedAt).toISOString()) throw new HttpError(409, 'TASK_CHANGED', 'This task changed elsewhere. Refresh it and try again.');
    const histories = historyClient(tx);
    let effective = await histories.findFirst({ where: { taskId: id, correctedBy: null }, orderBy: { createdAt: 'desc' } });
    let legacySnapshotCreated = false;
    if (!effective && ['COMPLETED', 'MISSED', 'CANCELLED'].includes(current.status)) {
      effective = await ensureLegacyOutcomeSnapshot(tx, current);
      legacySnapshotCreated = true;
    }
    if (!effective) throw new HttpError(409, 'TASK_OUTCOME_NOT_FOUND', 'There is no recorded outcome to correct.');
    if (legacySnapshotCreated ? input.expectedOutcomeId !== null : effective.id !== input.expectedOutcomeId) throw new HttpError(409, 'TASK_OUTCOME_CHANGED', 'The recorded outcome changed. Refresh history and try again.');
    const correctionAt = new Date(Math.max(Date.now(), current.updatedAt.getTime() + 1));
    const corrected = await (tx as any).task.updateMany({ where: { id, accountId, updatedAt: current.updatedAt }, data: {
      status: input.status,
      completedAt: input.status === 'COMPLETED' ? correctionAt : null,
      updatedAt: correctionAt,
    } });
    if (corrected.count !== 1) throw new HttpError(409, 'TASK_CHANGED', 'This task changed elsewhere. Refresh it and try again.');
    const outcome = await histories.create({ data: outcomeSnapshot({ ...current, title: effective.titleSnapshot, scheduledDate: effective.scheduledDate, deadline: effective.deadlineSnapshot }, {
      status: input.status, outcomeAt: correctionAt, completedAt: input.status === 'COMPLETED' ? correctionAt : null,
      notes: input.notes ?? null, correctsOutcomeId: effective?.id ?? null,
    }) });
    const updatedTask = await (tx as any).task.findFirstOrThrow({ where: { id, accountId }, include: {
      ...taskInclude,
      recoveryOf: { select: { id: true, title: true, status: true } },
      recoveries: { select: { id: true, title: true, status: true, scheduledDate: true, archivedAt: true } },
      outcomes: { orderBy: { createdAt: 'asc' } },
    } });
    return { outcome, task: taskResponse(updatedTask) };
  });
}

export async function summarizeTasks(accountId: string, now = new Date()) {
  const today = currentSriLankaDate(now);
  const start = sriLankaDayStart(today);
  const end = sriLankaDayEnd(today);
  const base: Prisma.TaskWhereInput = { accountId };
  const pending: Prisma.TaskWhereInput = { ...base, status: 'PENDING' };
  const [total, pendingCount, completed, missed, cancelled, overdue, dueToday, upcoming] = await Promise.all([
    (prisma as any).task.count({ where: { ...base, archivedAt: null } }),
    (prisma as any).task.count({ where: { ...pending, archivedAt: null } }),
    (prisma as any).task.count({ where: { ...base, archivedAt: null, status: 'COMPLETED' } }),
    (prisma as any).task.count({ where: { ...base, archivedAt: null, status: 'MISSED' } }),
    (prisma as any).task.count({ where: { ...base, archivedAt: null, status: 'CANCELLED' } }),
    (prisma as any).task.count({ where: { ...pending, archivedAt: null, deadline: { lt: now } } }),
    (prisma as any).task.count({ where: { ...pending, archivedAt: null, deadline: { gte: start, lte: end } } }),
    (prisma as any).task.count({ where: { ...pending, archivedAt: null, deadline: { gt: end } } }),
  ]);
  return { total, pending: pendingCount, completed, missed, cancelled, overdue, dueToday, upcoming };
}

export async function listCategories(accountId: string, includeInactive: boolean) {
  const categories = await prisma.category.findMany({
    where: { accountId, ...(includeInactive ? {} : { active: true }) },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    select: { id: true, name: true, color: true, active: true, sortOrder: true, createdAt: true },
  });
  return { items: categories, suggested: ['Personal', 'Work', 'Learning', 'Health'] };
}

export async function createCategory(accountId: string, input: CategoryCreateInput) {
  try {
    return await prisma.category.create({ data: { accountId, name: input.name, color: input.color ?? null }, select: { id: true, name: true, color: true, active: true, sortOrder: true, createdAt: true } });
  } catch (error) { return handleUnique(error); }
}

export async function updateCategory(accountId: string, id: string, input: CategoryUpdateInput) {
  try {
    const result = await prisma.category.updateMany({ where: { id, accountId }, data: input });
    if (!result.count) throw new HttpError(404, 'CATEGORY_NOT_FOUND', 'Category not found.');
    return prisma.category.findFirstOrThrow({ where: { id, accountId }, select: { id: true, name: true, color: true, active: true, sortOrder: true, createdAt: true } });
  } catch (error) { return handleUnique(error); }
}

export async function deactivateCategory(accountId: string, id: string): Promise<void> {
  const result = await prisma.category.updateMany({ where: { id, accountId, active: true }, data: { active: false } });
  if (result.count) return;
  const exists = await prisma.category.findFirst({ where: { id, accountId }, select: { id: true } });
  if (!exists) throw new HttpError(404, 'CATEGORY_NOT_FOUND', 'Category not found.');
}
