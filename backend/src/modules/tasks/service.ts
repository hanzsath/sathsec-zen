import { Prisma, type Task } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { HttpError } from '../../middleware/errors.js';
import { deadlineFromLocalDate, localDateEnd, localDateForInstant, localDateStart, localToday } from './dates.js';
import type { z } from 'zod';
import type { categoryCreateSchema, categoryUpdateSchema, createTaskSchema, taskListQuerySchema, updateTaskSchema } from './schemas.js';

const DEFAULT_TIMEZONE = 'Asia/Colombo';
const taskInclude = { category: { select: { id: true, name: true, color: true, active: true } } } as const;
type CreateTaskInput = z.infer<typeof createTaskSchema>;
type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
type ListQuery = z.infer<typeof taskListQuerySchema>;
type CategoryCreateInput = z.infer<typeof categoryCreateSchema>;
type CategoryUpdateInput = z.infer<typeof categoryUpdateSchema>;

async function timezoneFor(accountId: string): Promise<string> {
  const setting = await prisma.appSettings.findUnique({ where: { accountId }, select: { timezone: true } });
  if (!setting?.timezone) return DEFAULT_TIMEZONE;
  try { new Intl.DateTimeFormat('en', { timeZone: setting.timezone }); return setting.timezone; }
  catch { return DEFAULT_TIMEZONE; }
}

export function taskResponse(task: Task & { category?: { id: string; name: string; color: string | null; active: boolean } | null }, timezone: string) {
  return {
    id: task.id,
    title: task.title,
    description: task.description,
    priority: task.priority,
    status: task.status,
    category: task.category ?? null,
    deadlineDate: task.deadline ? localDateForInstant(task.deadline, timezone) : null,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
    completedAt: task.completedAt?.toISOString() ?? null,
    overdue: task.status === 'PENDING' && task.deadline !== null && task.deadline.getTime() < Date.now(),
  };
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
  const timezone = await timezoneFor(accountId);
  const task = await prisma.$transaction(async (tx) => {
    await assertCategory(accountId, input.categoryId, tx);
    return tx.task.create({
      data: {
        accountId,
        title: input.title,
        description: input.description?.trim() || null,
        priority: input.priority,
        categoryId: input.categoryId ?? null,
        deadline: deadlineFromLocalDate(input.deadlineDate ?? null, timezone),
        status: 'PENDING',
      },
      include: taskInclude,
    });
  });
  return taskResponse(task, timezone);
}

function transitionStatus(current: string, next: string): boolean {
  if (current === next) return true;
  if (current === 'PENDING') return next === 'COMPLETED' || next === 'MISSED';
  if (current === 'COMPLETED' || current === 'MISSED') return next === 'PENDING';
  if (current === 'CANCELLED') return next === 'PENDING';
  return false;
}

export async function updateTask(accountId: string, id: string, input: UpdateTaskInput) {
  const timezone = await timezoneFor(accountId);
  const result = await prisma.$transaction(async (tx) => {
    const current = await tx.task.findFirst({ where: { id, accountId }, include: taskInclude });
    if (!current) throw new HttpError(404, 'TASK_NOT_FOUND', 'Task not found.');
    if (current.updatedAt.toISOString() !== new Date(input.expectedUpdatedAt).toISOString()) {
      throw new HttpError(409, 'TASK_CHANGED', 'This task changed elsewhere. Refresh it and try again.');
    }
    if (input.status && !transitionStatus(current.status, input.status)) {
      throw new HttpError(422, 'INVALID_STATUS_TRANSITION', 'Reopen the task before changing its status.');
    }
    if (input.categoryId !== undefined) await assertCategory(accountId, input.categoryId, tx);
    const data: Prisma.TaskUncheckedUpdateManyInput = {};
    if (input.title !== undefined) data.title = input.title;
    if (input.description !== undefined) data.description = input.description?.trim() || null;
    if (input.priority !== undefined) data.priority = input.priority;
    if (input.categoryId !== undefined) data.categoryId = input.categoryId;
    if (input.deadlineDate !== undefined) data.deadline = deadlineFromLocalDate(input.deadlineDate, timezone);
    if (input.status !== undefined) {
      data.status = input.status;
      data.completedAt = input.status === 'COMPLETED'
        ? (current.status === 'COMPLETED' ? current.completedAt : new Date())
        : null;
    }
    const changed = await tx.task.updateMany({
      where: { id, accountId, updatedAt: current.updatedAt },
      data,
    });
    if (changed.count !== 1) throw new HttpError(409, 'TASK_CHANGED', 'This task changed elsewhere. Refresh it and try again.');
    return tx.task.findFirstOrThrow({ where: { id, accountId }, include: taskInclude });
  });
  return taskResponse(result, timezone);
}

export async function deleteTask(accountId: string, id: string, expectedUpdatedAt: string): Promise<void> {
  const deleted = await prisma.task.deleteMany({
    where: { id, accountId, updatedAt: new Date(expectedUpdatedAt) },
  });
  if (deleted.count === 1) return;
  const exists = await prisma.task.findFirst({ where: { id, accountId }, select: { id: true } });
  if (!exists) throw new HttpError(404, 'TASK_NOT_FOUND', 'Task not found.');
  throw new HttpError(409, 'TASK_CHANGED', 'This task changed elsewhere. Refresh it and try again.');
}

function taskWhere(accountId: string, query: ListQuery, timezone: string): Prisma.TaskWhereInput {
  const now = new Date();
  const today = localToday(timezone, now);
  const start = localDateStart(today, timezone);
  const end = localDateEnd(today, timezone);
  const where: Prisma.TaskWhereInput = { accountId };
  if (query.status) where.status = query.status;
  if (query.priority) where.priority = query.priority;
  if (query.categoryId) where.categoryId = query.categoryId;
  if (query.q) where.OR = [
    { title: { contains: query.q, mode: 'insensitive' } },
    { description: { contains: query.q, mode: 'insensitive' } },
  ];
  if (query.view === 'today') where.deadline = { gte: start, lte: end };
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
  return where;
}

function taskOrder(query: ListQuery): Prisma.TaskOrderByWithRelationInput[] {
  if (query.sortBy === 'priority') return [{ priority: query.sortOrder === 'asc' ? 'asc' : 'desc' }, { createdAt: 'desc' }, { id: 'asc' }];
  if (query.sortBy === 'deadline') return [{ deadline: { sort: query.sortOrder, nulls: 'last' } }, { id: 'asc' }];
  return [{ [query.sortBy]: query.sortOrder }, { id: 'asc' }];
}

export async function listTasks(accountId: string, query: ListQuery) {
  const timezone = await timezoneFor(accountId);
  const where = taskWhere(accountId, query, timezone);
  const [rows, total] = await prisma.$transaction([
    prisma.task.findMany({ where, include: taskInclude, orderBy: taskOrder(query), skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
    prisma.task.count({ where }),
  ]);
  return {
    items: rows.map((task) => taskResponse(task, timezone)),
    page: query.page,
    pageSize: query.pageSize,
    total,
    totalPages: Math.ceil(total / query.pageSize),
  };
}

export async function getTask(accountId: string, id: string) {
  const timezone = await timezoneFor(accountId);
  const task = await prisma.task.findFirst({ where: { id, accountId }, include: taskInclude });
  if (!task) throw new HttpError(404, 'TASK_NOT_FOUND', 'Task not found.');
  return taskResponse(task, timezone);
}

export async function summarizeTasks(accountId: string, now = new Date()) {
  const timezone = await timezoneFor(accountId);
  const today = localToday(timezone, now);
  const start = localDateStart(today, timezone);
  const end = localDateEnd(today, timezone);
  const base: Prisma.TaskWhereInput = { accountId };
  const pending: Prisma.TaskWhereInput = { ...base, status: 'PENDING' };
  const [total, pendingCount, completed, missed, cancelled, overdue, dueToday, upcoming] = await Promise.all([
    prisma.task.count({ where: base }),
    prisma.task.count({ where: pending }),
    prisma.task.count({ where: { ...base, status: 'COMPLETED' } }),
    prisma.task.count({ where: { ...base, status: 'MISSED' } }),
    prisma.task.count({ where: { ...base, status: 'CANCELLED' } }),
    prisma.task.count({ where: { ...pending, deadline: { lt: now } } }),
    prisma.task.count({ where: { ...pending, deadline: { gte: start, lte: end } } }),
    prisma.task.count({ where: { ...pending, deadline: { gt: end } } }),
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
