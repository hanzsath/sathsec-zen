import { Prisma, TrainingSessionStatus } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { HttpError } from '../../middleware/errors.js';
import { calendarDateValue, mondayOfCalendarWeek } from '../../shared/tracking-time.js';
import type { z } from 'zod';
import type {
  archiveSchema, correctSchema, exerciseCreateSchema, exerciseUpdateSchema, finalizeSchema, historyQuerySchema,
  planCreateSchema, planUpdateSchema, recoverySchema, sessionCreateSchema, sessionUpdateSchema,
} from './schemas.js';

type ExerciseInput = z.infer<typeof exerciseCreateSchema>;
type ExercisePatch = z.infer<typeof exerciseUpdateSchema>;
type PlanInput = z.infer<typeof planCreateSchema>;
type PlanPatch = z.infer<typeof planUpdateSchema>;
type SessionInput = z.infer<typeof sessionCreateSchema>;
type SessionPatch = z.infer<typeof sessionUpdateSchema>;
type FinalizeInput = z.infer<typeof finalizeSchema>;
type CorrectionInput = z.infer<typeof correctSchema>;
type RecoveryInput = z.infer<typeof recoverySchema>;
type HistoryInput = z.infer<typeof historyQuerySchema>;

const exerciseSelect = { id: true, name: true, type: true, trackingMode: true, primaryMuscles: true, secondaryMuscles: true, difficulty: true, variation: true, instructions: true, techniqueNotes: true, personalNotes: true, referenceUrl: true, archivedAt: true, createdAt: true, updatedAt: true } as const;
const planInclude = { exercises: { orderBy: { position: 'asc' as const }, include: { exercise: { select: { id: true, name: true, archivedAt: true } }, sets: { orderBy: { position: 'asc' as const } } } } };
const sessionInclude = { exercises: { orderBy: { position: 'asc' as const }, include: { sets: { orderBy: { position: 'asc' as const } }, exercise: { select: { id: true, archivedAt: true } } } }, corrects: { select: { id: true, title: true, status: true } }, correctedBy: { select: { id: true, title: true, status: true } }, recoveryOf: { select: { id: true, title: true, status: true } }, recoveries: { select: { id: true, title: true, status: true, localDate: true } } };
const terminal = new Set<TrainingSessionStatus>(['COMPLETED', 'PARTIAL', 'MISSED', 'SKIPPED', 'CANCELLED']);

function bad(status: number, code: string, message: string): never { throw new HttpError(status, code, message); }
function uniquePositions(values: Array<{ position: number }>, label: string): void {
  if (new Set(values.map((value) => value.position)).size !== values.length) bad(422, 'TRAINING_DUPLICATE_POSITION', `${label} positions must be unique.`);
}
function conflict(error: unknown): boolean { return !!error && typeof error === 'object' && 'code' in error && error.code === 'P2002'; }
function dateLabel(date: Date): string { return date.toISOString().slice(0, 10); }
function iso(value: Date | null): string | null { return value?.toISOString() ?? null; }
function exerciseResponse(row: Record<string, unknown>) {
  return { ...row, archivedAt: iso(row.archivedAt as Date | null), createdAt: iso(row.createdAt as Date), updatedAt: iso(row.updatedAt as Date) };
}
async function lockOwner(tx: Prisma.TransactionClient, accountId: string): Promise<void> {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM accounts WHERE id = ${accountId}::uuid FOR UPDATE`);
}

export async function listExercises(accountId: string, filters: { type?: 'CALISTHENICS' | 'YOGA'; includeArchived?: string }) {
  const rows = await prisma.trainingExercise.findMany({ where: { accountId, ...(filters.type ? { type: filters.type } : {}), ...(filters.includeArchived === 'true' ? {} : { archivedAt: null }) }, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: exerciseSelect });
  return { items: rows.map((row) => exerciseResponse(row as unknown as Record<string, unknown>)) };
}

export async function createExercise(accountId: string, input: ExerciseInput) {
  return prisma.$transaction(async (tx) => {
    await lockOwner(tx, accountId);
    const row = await tx.trainingExercise.create({ data: { accountId, ...input }, select: exerciseSelect });
    return exerciseResponse(row as unknown as Record<string, unknown>);
  });
}

export async function updateExercise(accountId: string, id: string, input: ExercisePatch) {
  return prisma.$transaction(async (tx) => {
    await lockOwner(tx, accountId);
    const current = await tx.trainingExercise.findFirst({ where: { id, accountId }, select: { id: true, updatedAt: true } });
    if (!current) bad(404, 'TRAINING_EXERCISE_NOT_FOUND', 'Exercise not found.');
    const { expectedUpdatedAt, ...data } = input;
    const result = await tx.trainingExercise.updateMany({ where: { id, accountId, updatedAt: new Date(expectedUpdatedAt) }, data });
    if (!result.count) bad(409, 'TRAINING_EXERCISE_CHANGED', 'This exercise changed. Refresh and retry.');
    const row = await tx.trainingExercise.findFirst({ where: { id, accountId }, select: exerciseSelect });
    if (!row) bad(404, 'TRAINING_EXERCISE_NOT_FOUND', 'Exercise not found.');
    return exerciseResponse(row as unknown as Record<string, unknown>);
  });
}

export async function archiveExercise(accountId: string, id: string, input: z.infer<typeof archiveSchema>, restore = false) {
  await prisma.$transaction(async (tx) => {
    await lockOwner(tx, accountId);
    const result = await tx.trainingExercise.updateMany({ where: { id, accountId, updatedAt: new Date(input.expectedUpdatedAt) }, data: { archivedAt: restore ? null : new Date() } });
    if (!result.count) {
      const exists = await tx.trainingExercise.findFirst({ where: { id, accountId }, select: { id: true } });
      if (!exists) bad(404, 'TRAINING_EXERCISE_NOT_FOUND', 'Exercise not found.');
      bad(409, 'TRAINING_EXERCISE_CHANGED', 'This exercise changed. Refresh and retry.');
    }
  });
  return getExercise(accountId, id);
}

export async function getExercise(accountId: string, id: string) {
  const row = await prisma.trainingExercise.findFirst({ where: { id, accountId }, select: exerciseSelect });
  if (!row) bad(404, 'TRAINING_EXERCISE_NOT_FOUND', 'Exercise not found.');
  return exerciseResponse(row as unknown as Record<string, unknown>);
}

async function addPlanExercise(tx: Prisma.TransactionClient, accountId: string, planId: string, input: PlanInput['exercises'][number], allowArchived = false) {
  const plan = await tx.trainingPlan.findFirst({ where: { id: planId, accountId }, select: { type: true } });
  if (!plan) bad(404, 'TRAINING_PLAN_NOT_FOUND', 'Plan not found.');
  const exercise = await tx.trainingExercise.findFirst({ where: { id: input.exerciseId, accountId }, select: { id: true, name: true, type: true, trackingMode: true, archivedAt: true } });
  if (!exercise) bad(422, 'TRAINING_EXERCISE_INVALID', 'A selected exercise is unavailable.');
  if (exercise.archivedAt && !allowArchived) bad(409, 'TRAINING_EXERCISE_ARCHIVED', 'Restore the exercise before adding it to a plan.');
  if (exercise.type !== plan.type) bad(422, 'TRAINING_PLAN_TYPE', 'The exercise type must match the plan type.');
  for (const set of input.sets) {
    if (exercise.trackingMode === 'REPETITIONS' && set.targetHoldSeconds != null) bad(422, 'TRAINING_SET_MODE', 'Repetition exercises cannot use hold targets.');
    if (exercise.trackingMode === 'DURATION' && set.targetRepetitions != null) bad(422, 'TRAINING_SET_MODE', 'Duration exercises cannot use repetition targets.');
  }
  const planExercise = await tx.trainingPlanExercise.create({ data: { accountId, planId, exerciseId: exercise.id, position: input.position, nameSnapshot: exercise.name, typeSnapshot: exercise.type, trackingMode: exercise.trackingMode, notes: input.notes ?? null } });
  uniquePositions(input.sets, 'Set');
  await tx.trainingPlanSet.createMany({ data: input.sets.map((set) => ({ planExerciseId: planExercise.id, position: set.position, side: set.side ?? null, targetRepetitions: set.targetRepetitions ?? null, targetHoldSeconds: set.targetHoldSeconds ?? null, plannedRestSeconds: set.plannedRestSeconds ?? null })) });
}

export async function createPlan(accountId: string, input: PlanInput) {
  uniquePositions(input.exercises, 'Exercise');
  try {
    const plan = await prisma.$transaction(async (tx) => {
      await lockOwner(tx, accountId);
      const created = await tx.trainingPlan.create({ data: { accountId, name: input.name, type: input.type, weekdays: input.weekdays, notes: input.notes ?? null } });
      for (const exercise of input.exercises) await addPlanExercise(tx, accountId, created.id, exercise);
      return tx.trainingPlan.findFirstOrThrow({ where: { id: created.id, accountId }, include: planInclude });
    });
    return plan;
  } catch (error) { if (conflict(error)) bad(409, 'TRAINING_PLAN_CONFLICT', 'The plan could not be saved because of a conflicting update.'); throw error; }
}

export async function listPlans(accountId: string, filters: { type?: 'CALISTHENICS' | 'YOGA'; includeArchived?: string }) {
  return { items: await prisma.trainingPlan.findMany({ where: { accountId, ...(filters.type ? { type: filters.type } : {}), ...(filters.includeArchived === 'true' ? {} : { archivedAt: null }) }, include: planInclude, orderBy: [{ name: 'asc' }, { id: 'asc' }] }) };
}

export async function getPlan(accountId: string, id: string) {
  const plan = await prisma.trainingPlan.findFirst({ where: { id, accountId }, include: planInclude });
  if (!plan) bad(404, 'TRAINING_PLAN_NOT_FOUND', 'Plan not found.');
  return plan;
}

export async function updatePlan(accountId: string, id: string, input: PlanPatch) {
  try {
    return await prisma.$transaction(async (tx) => {
      await lockOwner(tx, accountId);
      const current = await tx.trainingPlan.findFirst({ where: { id, accountId }, include: { exercises: { select: { id: true } } } });
      if (!current) bad(404, 'TRAINING_PLAN_NOT_FOUND', 'Plan not found.');
      if (input.type !== undefined && input.type !== current.type && input.exercises === undefined && current.exercises.length > 0) {
        bad(422, 'TRAINING_PLAN_TYPE_CHANGE', 'Replace the plan exercises in the same update when changing its training type.');
      }
      const changed = await tx.trainingPlan.updateMany({ where: { id, accountId, updatedAt: new Date(input.expectedUpdatedAt) }, data: { ...(input.name === undefined ? {} : { name: input.name }), ...(input.type === undefined ? {} : { type: input.type }), ...(input.weekdays === undefined ? {} : { weekdays: input.weekdays }), ...(input.notes === undefined ? {} : { notes: input.notes }) } });
      if (!changed.count) bad(409, 'TRAINING_PLAN_CHANGED', 'This plan changed. Refresh and retry.');
      if (input.exercises !== undefined) {
        uniquePositions(input.exercises, 'Exercise');
        const ids = current.exercises.map((exercise) => exercise.id);
        if (ids.length) {
          await tx.trainingPlanSet.deleteMany({ where: { planExerciseId: { in: ids } } });
          await tx.trainingPlanExercise.deleteMany({ where: { id: { in: ids }, accountId } });
        }
        for (const exercise of input.exercises) await addPlanExercise(tx, accountId, id, exercise, true);
      }
      return tx.trainingPlan.findFirstOrThrow({ where: { id, accountId }, include: planInclude });
    });
  } catch (error) { if (conflict(error)) bad(409, 'TRAINING_PLAN_CONFLICT', 'The plan could not be saved because of a conflicting update.'); throw error; }
}

export async function archivePlan(accountId: string, id: string, input: z.infer<typeof archiveSchema>, restore = false) {
  await prisma.$transaction(async (tx) => {
    await lockOwner(tx, accountId);
    const result = await tx.trainingPlan.updateMany({ where: { id, accountId, updatedAt: new Date(input.expectedUpdatedAt) }, data: { archivedAt: restore ? null : new Date() } });
    if (!result.count) {
      const exists = await tx.trainingPlan.findFirst({ where: { id, accountId }, select: { id: true } });
      if (!exists) bad(404, 'TRAINING_PLAN_NOT_FOUND', 'Plan not found.');
      bad(409, 'TRAINING_PLAN_CHANGED', 'This plan changed. Refresh and retry.');
    }
  });
  return getPlan(accountId, id);
}

type SessionExerciseInput = SessionInput['exercises'][number];
async function createSessionRows(tx: Prisma.TransactionClient, accountId: string, sessionId: string, exercises: SessionExerciseInput[], snapshotMode: 'current' | 'plan' | 'history' = 'current') {
  uniquePositions(exercises, 'Exercise');
  const session = await tx.trainingSession.findFirst({ where: { id: sessionId, accountId }, select: { type: true } });
  if (!session) bad(404, 'TRAINING_SESSION_NOT_FOUND', 'Training session not found.');
  for (const exercise of exercises) {
    if (snapshotMode === 'current' && !exercise.exerciseId) bad(422, 'TRAINING_EXERCISE_REQUIRED', 'Choose an exercise from the owner-managed library.');
    let exerciseName = exercise.exerciseName;
    let exerciseType = exercise.type;
    let trackingMode = exercise.trackingMode;
    if (exercise.exerciseId) {
      const ref = await tx.trainingExercise.findFirst({ where: { id: exercise.exerciseId, accountId }, select: { id: true, name: true, type: true, trackingMode: true, archivedAt: true } });
      if (!ref) bad(422, 'TRAINING_EXERCISE_INVALID', 'A selected exercise does not belong to this owner.');
      if (snapshotMode === 'current') {
        if (ref.archivedAt) bad(409, 'TRAINING_EXERCISE_ARCHIVED', 'Restore the exercise before using it in a new session.');
        exerciseName = ref.name; exerciseType = ref.type; trackingMode = ref.trackingMode;
      }
    }
    if (exerciseType !== session.type) bad(422, 'TRAINING_EXERCISE_TYPE', 'Exercise and session training types must match.');
    uniquePositions(exercise.sets, 'Set');
    for (const set of exercise.sets) {
      if (trackingMode === 'REPETITIONS' && (set.plannedHoldSeconds != null || set.actualHoldSeconds != null)) bad(422, 'TRAINING_SET_MODE', 'Repetition exercises cannot record hold durations.');
      if (trackingMode === 'DURATION' && (set.plannedRepetitions != null || set.actualRepetitions != null || set.failedAttempts != null)) bad(422, 'TRAINING_SET_MODE', 'Duration exercises cannot record repetition values.');
    }
    const row = await tx.trainingSessionExercise.create({ data: { accountId, sessionId, exerciseId: exercise.exerciseId ?? null, position: exercise.position, exerciseName, type: exerciseType, trackingMode, notes: exercise.notes ?? null } });
    if (exercise.sets.length) await tx.trainingSessionSet.createMany({ data: exercise.sets.map((set) => ({ sessionExerciseId: row.id, ...set, side: set.side ?? null, plannedRepetitions: set.plannedRepetitions ?? null, actualRepetitions: set.actualRepetitions ?? null, failedAttempts: set.failedAttempts ?? null, plannedHoldSeconds: set.plannedHoldSeconds ?? null, actualHoldSeconds: set.actualHoldSeconds ?? null, plannedRestSeconds: set.plannedRestSeconds ?? null, actualRestSeconds: set.actualRestSeconds ?? null, outcome: set.outcome ?? null, perceivedDifficulty: set.perceivedDifficulty ?? null, notes: set.notes ?? null })) });
  }
}

type SessionHeader = Omit<Pick<SessionInput, 'title' | 'type' | 'localDate' | 'status' | 'startedAt' | 'finishedAt' | 'notes'>, 'status'> & { status: 'PLANNED' | 'IN_PROGRESS' | 'COMPLETED' | 'PARTIAL' | 'MISSED' | 'SKIPPED' | 'CANCELLED'; planId?: string | null; planNameSnapshot?: string | null; requestKey?: string; recoveryOfSessionId?: string; correctsSessionId?: string; correctionReason?: string | null };
async function insertSession(tx: Prisma.TransactionClient, accountId: string, header: SessionHeader, exercises: SessionExerciseInput[], snapshotMode: 'current' | 'plan' | 'history' = 'current') {
  const desiredStatus = header.status;
  const initialStatus = terminal.has(desiredStatus) ? 'IN_PROGRESS' : desiredStatus;
  const row = await tx.trainingSession.create({ data: { accountId, requestKey: header.requestKey, planId: header.planId ?? null, planNameSnapshot: header.planNameSnapshot === undefined ? (header.planId ? header.title : null) : header.planNameSnapshot, title: header.title, type: header.type, localDate: calendarDateValue(header.localDate), status: initialStatus, startedAt: header.startedAt ? new Date(header.startedAt) : null, finishedAt: header.finishedAt ? new Date(header.finishedAt) : null, notes: header.notes ?? null, recoveryOfSessionId: header.recoveryOfSessionId, correctsSessionId: header.correctsSessionId, correctionReason: header.correctionReason ?? null } });
  await createSessionRows(tx, accountId, row.id, exercises, snapshotMode);
  if (initialStatus !== desiredStatus) await tx.trainingSession.update({ where: { id: row.id }, data: { status: desiredStatus } });
  return row.id;
}

function exercisesFromPlan(plan: NonNullable<Awaited<ReturnType<typeof prisma.trainingPlan.findFirst>>>) : SessionExerciseInput[] {
  const nested = plan as typeof plan & { exercises?: Array<{ exerciseId: string; position: number; nameSnapshot: string; typeSnapshot: 'CALISTHENICS' | 'YOGA'; trackingMode: 'REPETITIONS' | 'DURATION'; notes: string | null; sets: Array<{ position: number; side: 'LEFT' | 'RIGHT' | 'BOTH' | null; targetRepetitions: number | null; targetHoldSeconds: number | null; plannedRestSeconds: number | null }> }> };
  return (nested.exercises ?? []).map((exercise) => ({ exerciseId: exercise.exerciseId, position: exercise.position, exerciseName: exercise.nameSnapshot, type: exercise.typeSnapshot, trackingMode: exercise.trackingMode, notes: exercise.notes, sets: exercise.sets.map((set) => ({ position: set.position, side: set.side, plannedRepetitions: set.targetRepetitions, actualRepetitions: null, failedAttempts: null, plannedHoldSeconds: set.targetHoldSeconds, actualHoldSeconds: null, plannedRestSeconds: set.plannedRestSeconds, actualRestSeconds: null, outcome: null, perceivedDifficulty: null, notes: null })) }));
}

export async function createSession(accountId: string, input: SessionInput) {
  try {
    const id = await prisma.$transaction(async (tx) => {
      await lockOwner(tx, accountId);
      let exercises = input.exercises;
      let planName: string | null = null;
      if (input.planId) {
        const plan = await tx.trainingPlan.findFirst({ where: { id: input.planId, accountId, archivedAt: null }, include: planInclude });
        if (!plan) bad(404, 'TRAINING_PLAN_NOT_FOUND', 'An active plan is required to start from a plan.');
        if (plan.type !== input.type) bad(422, 'TRAINING_PLAN_TYPE', 'The plan type does not match the session type.');
        exercises = exercisesFromPlan(plan);
        planName = plan.name;
      }
      const sessionId = await insertSession(tx, accountId, { ...input, planNameSnapshot: planName } as SessionHeader, exercises, input.planId ? 'plan' : 'current');
      return sessionId;
    });
    return getSession(accountId, id);
  } catch (error) { if (conflict(error)) bad(409, 'TRAINING_SESSION_DUPLICATE', 'This session request was already recorded or conflicts with another write.'); throw error; }
}

export async function getSession(accountId: string, id: string) {
  const session = await prisma.trainingSession.findFirst({ where: { id, accountId }, include: sessionInclude });
  if (!session) bad(404, 'TRAINING_SESSION_NOT_FOUND', 'Training session not found.');
  return { ...session, localDate: dateLabel(session.localDate), startedAt: iso(session.startedAt), finishedAt: iso(session.finishedAt), createdAt: iso(session.createdAt), updatedAt: iso(session.updatedAt), archivedAt: iso(session.archivedAt) };
}

export async function updateSession(accountId: string, id: string, input: SessionPatch) {
  return prisma.$transaction(async (tx) => {
    await lockOwner(tx, accountId);
    const current = await tx.trainingSession.findFirst({ where: { id, accountId }, select: { id: true, status: true, updatedAt: true, planId: true, planNameSnapshot: true } });
    if (!current) bad(404, 'TRAINING_SESSION_NOT_FOUND', 'Training session not found.');
    if (!['PLANNED', 'IN_PROGRESS'].includes(current.status)) bad(409, 'TRAINING_SESSION_FINALIZED', 'Finalized sessions require an explicit correction.');
    const effectivePlanId = input.planId === undefined ? current.planId : input.planId;
    let planNameSnapshot: string | null | undefined;
    if (effectivePlanId) {
      const plan = await tx.trainingPlan.findFirst({ where: { id: effectivePlanId, accountId }, select: { id: true, name: true, type: true, archivedAt: true } });
      if (!plan || plan.type !== input.type) bad(422, 'TRAINING_PLAN_INVALID', 'The plan association must belong to this owner and match the session type.');
      if (input.planId !== undefined && input.planId !== current.planId) {
        if (plan.archivedAt) bad(422, 'TRAINING_PLAN_INVALID', 'A new plan association must be active.');
        planNameSnapshot = plan.name;
      }
    } else if (input.planId !== undefined && input.planId !== current.planId) {
      planNameSnapshot = null;
    }
    const changed = await tx.trainingSession.updateMany({ where: { id, accountId, updatedAt: new Date(input.expectedUpdatedAt), status: { in: ['PLANNED', 'IN_PROGRESS'] } }, data: { title: input.title, type: input.type, localDate: calendarDateValue(input.localDate), ...(input.planId === undefined ? {} : { planId: input.planId }), ...(planNameSnapshot === undefined ? {} : { planNameSnapshot }), status: input.status, startedAt: input.startedAt ? new Date(input.startedAt) : null, finishedAt: input.finishedAt ? new Date(input.finishedAt) : null, notes: input.notes ?? null } });
    if (!changed.count) bad(409, 'TRAINING_SESSION_CHANGED', 'This session changed. Refresh and retry.');
    const old = await tx.trainingSessionExercise.findMany({ where: { sessionId: id }, select: { id: true } });
    const oldIds = old.map((row) => row.id);
    if (oldIds.length) {
      await tx.trainingSessionSet.deleteMany({ where: { sessionExerciseId: { in: oldIds } } });
      await tx.trainingSessionExercise.deleteMany({ where: { sessionId: id, accountId } });
    }
    await createSessionRows(tx, accountId, id, input.exercises);
    return tx.trainingSession.findFirstOrThrow({ where: { id, accountId }, select: { updatedAt: true } });
  }).then(() => getSession(accountId, id));
}

export async function finalizeSession(accountId: string, id: string, input: FinalizeInput) {
  await prisma.$transaction(async (tx) => {
    await lockOwner(tx, accountId);
    const current = await tx.trainingSession.findFirst({ where: { id, accountId }, select: { id: true, startedAt: true } });
    if (!current) bad(404, 'TRAINING_SESSION_NOT_FOUND', 'Training session not found.');
    if (input.finishedAt && current.startedAt && new Date(input.finishedAt) <= current.startedAt) bad(422, 'TRAINING_SESSION_TIME_ORDER', 'Session finish must be after its start.');
    const changed = await tx.trainingSession.updateMany({ where: { id, accountId, updatedAt: new Date(input.expectedUpdatedAt), status: { in: ['PLANNED', 'IN_PROGRESS'] } }, data: { status: input.status, finishedAt: input.finishedAt === undefined ? undefined : input.finishedAt ? new Date(input.finishedAt) : null } });
    if (!changed.count) {
      const exists = await tx.trainingSession.findFirst({ where: { id, accountId }, select: { id: true } });
      if (!exists) bad(404, 'TRAINING_SESSION_NOT_FOUND', 'Training session not found.');
      bad(409, 'TRAINING_SESSION_CHANGED', 'This session is already finalized or has changed.');
    }
  });
  return getSession(accountId, id);
}

export async function correctSession(accountId: string, id: string, input: CorrectionInput) {
  try {
    const replacementId = await prisma.$transaction(async (tx) => {
      await lockOwner(tx, accountId);
      const original = await tx.trainingSession.findFirst({ where: { id, accountId }, include: { exercises: { orderBy: { position: 'asc' }, include: { sets: { orderBy: { position: 'asc' } } } }, correctedBy: { select: { id: true } } } });
      if (!original) bad(404, 'TRAINING_SESSION_NOT_FOUND', 'Training session not found.');
      if (!terminal.has(original.status) || original.correctedBy) bad(409, 'TRAINING_SESSION_NOT_CORRECTABLE', 'Only the current finalized session revision can be corrected.');
      if (original.updatedAt.toISOString() !== new Date(input.expectedUpdatedAt).toISOString()) bad(409, 'TRAINING_SESSION_CHANGED', 'This session changed. Refresh and retry.');
      const replacement = input.replacement;
      const correctedStart = replacement.startedAt === undefined ? original.startedAt : replacement.startedAt ? new Date(replacement.startedAt) : null;
      const correctedFinish = replacement.finishedAt === undefined ? original.finishedAt : replacement.finishedAt ? new Date(replacement.finishedAt) : null;
      if (correctedStart && correctedFinish && correctedFinish <= correctedStart) bad(422, 'TRAINING_SESSION_TIME_ORDER', 'Session finish must be after its start.');
      const byId = new Map(replacement.setCorrections.map((item) => [item.id, item]));
      if (byId.size !== replacement.setCorrections.length) bad(422, 'TRAINING_CORRECTION_DUPLICATE_SET', 'A set may be corrected only once per request.');
      const sourceSetIds = new Set(original.exercises.flatMap((exercise) => exercise.sets.map((set) => set.id)));
      if ([...byId.keys()].some((setId) => !sourceSetIds.has(setId))) bad(422, 'TRAINING_CORRECTION_SET_NOT_FOUND', 'A corrected set does not belong to this session.');
      const exercises: SessionExerciseInput[] = original.exercises.map((exercise) => ({
        exerciseId: exercise.exerciseId, position: exercise.position, exerciseName: exercise.exerciseName,
        type: exercise.type, trackingMode: exercise.trackingMode, notes: exercise.notes,
        sets: exercise.sets.map((set) => {
          const correction = byId.get(set.id);
          return {
            position: set.position, side: set.side, plannedRepetitions: set.plannedRepetitions,
            actualRepetitions: correction?.actualRepetitions === undefined ? set.actualRepetitions : correction.actualRepetitions,
            failedAttempts: correction?.failedAttempts === undefined ? set.failedAttempts : correction.failedAttempts,
            plannedHoldSeconds: set.plannedHoldSeconds,
            actualHoldSeconds: correction?.actualHoldSeconds === undefined ? set.actualHoldSeconds : correction.actualHoldSeconds,
            plannedRestSeconds: set.plannedRestSeconds,
            actualRestSeconds: correction?.actualRestSeconds === undefined ? set.actualRestSeconds : correction.actualRestSeconds,
            outcome: correction?.outcome === undefined ? set.outcome : correction.outcome,
            perceivedDifficulty: correction?.perceivedDifficulty === undefined ? set.perceivedDifficulty : correction.perceivedDifficulty,
            notes: correction?.notes === undefined ? set.notes : correction.notes,
          };
        }),
      }));
      return insertSession(tx, accountId, {
        title: replacement.title ?? original.title, type: original.type,
        localDate: replacement.localDate ?? dateLabel(original.localDate), status: replacement.status,
        startedAt: replacement.startedAt === undefined ? iso(original.startedAt) : replacement.startedAt,
        finishedAt: replacement.finishedAt === undefined ? iso(original.finishedAt) : replacement.finishedAt,
        notes: replacement.notes === undefined ? original.notes : replacement.notes,
        correctsSessionId: original.id, correctionReason: input.correctionReason, planId: original.planId, planNameSnapshot: original.planNameSnapshot,
      }, exercises, 'history');
    });
    return getSession(accountId, replacementId);
  } catch (error) { if (conflict(error)) bad(409, 'TRAINING_CORRECTION_CONFLICT', 'This session has already been corrected or conflicts with another write.'); throw error; }
}

export async function recoverSession(accountId: string, id: string, input: RecoveryInput) {
  try {
    const recoveryId = await prisma.$transaction(async (tx) => {
      await lockOwner(tx, accountId);
      const duplicate = await tx.trainingSession.findFirst({ where: { accountId, requestKey: input.requestKey }, select: { id: true, recoveryOfSessionId: true } });
      if (duplicate) {
        if (duplicate.recoveryOfSessionId !== id) bad(409, 'TRAINING_RECOVERY_KEY_REUSED', 'This recovery request key was already used.');
        return duplicate.id;
      }
      const source = await tx.trainingSession.findFirst({ where: { id, accountId }, include: { exercises: { orderBy: { position: 'asc' }, include: { sets: { orderBy: { position: 'asc' } } } }, correctedBy: { select: { id: true } } } });
      if (!source) bad(404, 'TRAINING_SESSION_NOT_FOUND', 'Training session not found.');
      if (source.status !== 'MISSED' || source.correctedBy || source.updatedAt.toISOString() !== new Date(input.expectedUpdatedAt).toISOString()) bad(409, 'TRAINING_RECOVERY_NOT_AVAILABLE', 'Only the current missed session can be used for recovery. Refresh and retry.');
      const exercises = source.exercises.map((exercise) => ({ exerciseId: exercise.exerciseId, position: exercise.position, exerciseName: exercise.exerciseName, type: exercise.type, trackingMode: exercise.trackingMode, notes: exercise.notes, sets: exercise.sets.map((set) => ({ position: set.position, side: set.side, plannedRepetitions: set.plannedRepetitions, actualRepetitions: null, failedAttempts: null, plannedHoldSeconds: set.plannedHoldSeconds, actualHoldSeconds: null, plannedRestSeconds: set.plannedRestSeconds, actualRestSeconds: null, outcome: null, perceivedDifficulty: null, notes: null })) }));
      return insertSession(tx, accountId, { title: input.title, type: source.type, localDate: input.localDate, status: 'PLANNED', requestKey: input.requestKey, planId: source.planId, planNameSnapshot: source.planNameSnapshot, recoveryOfSessionId: source.id }, exercises, 'history');
    });
    return getSession(accountId, recoveryId);
  } catch (error) { if (conflict(error)) bad(409, 'TRAINING_RECOVERY_DUPLICATE', 'This recovery request conflicts with an existing attempt.'); throw error; }
}

export async function listHistory(accountId: string, query: HistoryInput) {
  const take = query.limit;
  const rows = await prisma.trainingSession.findMany({
    where: { accountId, ...(query.from || query.to ? { localDate: { ...(query.from ? { gte: calendarDateValue(query.from) } : {}), ...(query.to ? { lte: calendarDateValue(query.to) } : {}) } } : {}), ...(query.type ? { type: query.type } : {}), ...(query.planId ? { planId: query.planId } : {}), ...(query.status ? { status: query.status } : {}), ...(query.exerciseId ? { exercises: { some: { exerciseId: query.exerciseId } } } : {}) },
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}), include: sessionInclude, orderBy: [{ localDate: 'desc' }, { createdAt: 'desc' }], take: take + 1,
  });
  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;
  return { items: page.map((row) => ({ ...row, localDate: dateLabel(row.localDate), updatedAt: iso(row.updatedAt), createdAt: iso(row.createdAt) })), nextCursor: hasMore ? page.at(-1)?.id ?? null : null };
}

export async function exerciseProgress(accountId: string, exerciseId: string, query: { from?: string; to?: string }) {
  const exercise = await prisma.trainingExercise.findFirst({ where: { id: exerciseId, accountId }, select: { id: true, name: true, type: true, trackingMode: true } });
  if (!exercise) bad(404, 'TRAINING_EXERCISE_NOT_FOUND', 'Exercise not found.');
  const where: Prisma.TrainingSessionWhereInput = { accountId, correctedBy: null, ...(query.from || query.to ? { localDate: { ...(query.from ? { gte: calendarDateValue(query.from) } : {}), ...(query.to ? { lte: calendarDateValue(query.to) } : {}) } } : {}), exercises: { some: { exerciseId } } };
  const progressInclude = { exercises: { where: { exerciseId }, include: { sets: { orderBy: { position: 'asc' as const } } } } };
  type ProgressSession = Prisma.TrainingSessionGetPayload<{ include: typeof progressInclude }>;
  let totalSuccessfulRepetitions = 0;
  let bestSetRepetitions: number | null = null;
  let totalPlannedRepetitions = 0;
  let plannedRepUnits = 0;
  let totalActualHoldSeconds = 0;
  let bestHoldSeconds: number | null = null;
  let totalPlannedHoldSeconds = 0;
  let plannedHoldUnits = 0;
  let sessionCount = 0;
  const outcomeCounts: Record<string, number> = {};
  const weeklyCounts = new Map<string, number>();
  const trend: Array<{ date: string; repetitions: number; holdSeconds: number }> = [];
  let cursor: string | undefined;
  let page: ProgressSession[];
  do {
    page = await prisma.trainingSession.findMany({ where, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}), include: progressInclude, orderBy: [{ localDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }], take: 250 });
    for (const session of page) {
    outcomeCounts[session.status] = (outcomeCounts[session.status] ?? 0) + 1;
    if (session.status === 'COMPLETED' || session.status === 'PARTIAL') {
      const week = mondayOfCalendarWeek(dateLabel(session.localDate));
      weeklyCounts.set(week, (weeklyCounts.get(week) ?? 0) + 1);
    }
    let reps = 0; let holds = 0; let hasValues = false;
    for (const group of session.exercises) for (const set of group.sets) {
      if (set.actualRepetitions !== null) { reps += set.actualRepetitions; totalSuccessfulRepetitions += set.actualRepetitions; hasValues = true; if (set.actualRepetitions > (bestSetRepetitions ?? -1)) bestSetRepetitions = set.actualRepetitions; }
      if (set.plannedRepetitions !== null) { totalPlannedRepetitions += set.plannedRepetitions; plannedRepUnits += 1; }
      if (set.actualHoldSeconds !== null) { holds += set.actualHoldSeconds; totalActualHoldSeconds += set.actualHoldSeconds; hasValues = true; if (bestHoldSeconds === null || set.actualHoldSeconds > bestHoldSeconds) bestHoldSeconds = set.actualHoldSeconds; }
      if (set.plannedHoldSeconds !== null) { totalPlannedHoldSeconds += set.plannedHoldSeconds; plannedHoldUnits += 1; }
    }
    if (hasValues) { sessionCount += 1; trend.push({ date: dateLabel(session.localDate), repetitions: reps, holdSeconds: holds }); if (trend.length > 100) trend.shift(); }
    }
    cursor = page.length === 250 ? page.at(-1)?.id : undefined;
  } while (cursor);
  return { exercise, sessionCount, outcomeCounts, weeklyConsistency: [...weeklyCounts].map(([weekStarting, sessions]) => ({ weekStarting, sessions })), totalSuccessfulRepetitions, bestSetRepetitions, plannedRepetitions: totalPlannedRepetitions, repetitionAchievementPercent: plannedRepUnits && totalPlannedRepetitions > 0 ? totalSuccessfulRepetitions / totalPlannedRepetitions * 100 : null, totalActualHoldSeconds, bestHoldSeconds, plannedHoldSeconds: totalPlannedHoldSeconds, holdAchievementPercent: plannedHoldUnits && totalPlannedHoldSeconds > 0 ? totalActualHoldSeconds / totalPlannedHoldSeconds * 100 : null, trend };
}
