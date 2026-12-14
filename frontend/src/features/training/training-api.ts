import { apiRequest } from '../../services/api';

export type TrainingType = 'CALISTHENICS' | 'YOGA';
export type TrackingMode = 'REPETITIONS' | 'DURATION';
export interface Exercise { id: string; name: string; type: TrainingType; trackingMode: TrackingMode; primaryMuscles: string[]; secondaryMuscles: string[]; difficulty: string | null; variation: string | null; instructions: string | null; techniqueNotes: string | null; personalNotes: string | null; referenceUrl: string | null; archivedAt: string | null; createdAt: string; updatedAt: string; }
export interface PlanSet { id?: string; position: number; side: 'LEFT' | 'RIGHT' | 'BOTH' | null; targetRepetitions: number | null; targetHoldSeconds: number | null; plannedRestSeconds: number | null; }
export interface PlanExercise { id: string; exerciseId: string; position: number; nameSnapshot: string; typeSnapshot: TrainingType; trackingMode: TrackingMode; notes: string | null; exercise: { id: string; name: string; archivedAt: string | null }; sets: PlanSet[]; }
export interface Plan { id: string; name: string; type: TrainingType; weekdays: number[]; notes: string | null; archivedAt: string | null; updatedAt: string; exercises: PlanExercise[]; }
export interface SessionSet { id: string; position: number; side: 'LEFT' | 'RIGHT' | 'BOTH' | null; plannedRepetitions: number | null; actualRepetitions: number | null; failedAttempts: number | null; plannedHoldSeconds: number | null; actualHoldSeconds: number | null; plannedRestSeconds: number | null; actualRestSeconds: number | null; outcome: 'COMPLETED' | 'PARTIAL' | 'FAILED' | 'SKIPPED' | null; perceivedDifficulty: number | null; notes: string | null; }
export interface SessionExercise { id: string; exerciseId: string | null; position: number; exerciseName: string; type: TrainingType; trackingMode: TrackingMode; notes: string | null; sets: SessionSet[]; exercise: { id: string; archivedAt: string | null } | null; }
export type SessionStatus = 'PLANNED' | 'IN_PROGRESS' | 'COMPLETED' | 'PARTIAL' | 'MISSED' | 'SKIPPED' | 'CANCELLED';
export interface TrainingSession { id: string; title: string; type: TrainingType; localDate: string; status: SessionStatus; planId: string | null; planNameSnapshot: string | null; startedAt: string | null; finishedAt: string | null; notes: string | null; updatedAt: string; exercises: SessionExercise[]; corrects: { id: string; title: string; status: SessionStatus } | null; correctedBy: { id: string; title: string; status: SessionStatus } | null; recoveryOf: { id: string; title: string; status: SessionStatus } | null; recoveries: Array<{ id: string; title: string; status: SessionStatus; localDate: string }>; }

export const trainingApi = {
  exercises: (includeArchived = false) => apiRequest<{ items: Exercise[] }>(`/training/exercises?includeArchived=${includeArchived}`),
  createExercise: (input: object) => apiRequest<{ exercise: Exercise }>('/training/exercises', { method: 'POST', body: JSON.stringify(input) }),
  updateExercise: (exercise: Exercise, input: object) => apiRequest<{ exercise: Exercise }>(`/training/exercises/${exercise.id}`, { method: 'PATCH', body: JSON.stringify({ ...input, expectedUpdatedAt: exercise.updatedAt }) }),
  archiveExercise: (exercise: Exercise, restore = false) => apiRequest(`/training/exercises/${exercise.id}/${restore ? 'restore' : 'archive'}`, { method: 'POST', body: JSON.stringify({ expectedUpdatedAt: exercise.updatedAt }) }),
  plans: (includeArchived = false) => apiRequest<{ items: Plan[] }>(`/training/plans?includeArchived=${includeArchived}`),
  createPlan: (input: unknown) => apiRequest<{ plan: Plan }>('/training/plans', { method: 'POST', body: JSON.stringify(input) }),
  updatePlan: (plan: Plan, input: unknown) => apiRequest<{ plan: Plan }>(`/training/plans/${plan.id}`, { method: 'PATCH', body: JSON.stringify({ ...input as object, expectedUpdatedAt: plan.updatedAt }) }),
  archivePlan: (plan: Plan, restore = false) => apiRequest(`/training/plans/${plan.id}/${restore ? 'restore' : 'archive'}`, { method: 'POST', body: JSON.stringify({ expectedUpdatedAt: plan.updatedAt }) }),
  createSession: (input: unknown) => apiRequest<{ session: TrainingSession }>('/training/sessions', { method: 'POST', body: JSON.stringify(input) }),
  getSession: (id: string) => apiRequest<{ session: TrainingSession }>(`/training/sessions/${id}`),
  updateSession: (session: TrainingSession, input: unknown) => apiRequest<{ session: TrainingSession }>(`/training/sessions/${session.id}`, { method: 'PATCH', body: JSON.stringify({ ...input as object, expectedUpdatedAt: session.updatedAt }) }),
  finalize: (session: TrainingSession, status: SessionStatus) => apiRequest<{ session: TrainingSession }>(`/training/sessions/${session.id}/finalize`, { method: 'POST', body: JSON.stringify({ expectedUpdatedAt: session.updatedAt, status }) }),
  history: (filters: Record<string, string>) => { const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value)); return apiRequest<{ items: TrainingSession[]; nextCursor: string | null }>(`/training/history?${query}`); },
  recover: (session: TrainingSession, title: string, localDate: string, requestKey: string) => apiRequest<{ session: TrainingSession }>(`/training/sessions/${session.id}/recover`, { method: 'POST', body: JSON.stringify({ expectedUpdatedAt: session.updatedAt, confirm: true, title, localDate, requestKey }) }),
  correct: (session: TrainingSession, correctionReason: string, replacement: unknown) => apiRequest<{ session: TrainingSession }>(`/training/sessions/${session.id}/corrections`, { method: 'POST', body: JSON.stringify({ expectedUpdatedAt: session.updatedAt, correctionReason, confirm: true, replacement }) }),
  progress: (exerciseId: string) => apiRequest<{ progress: Record<string, unknown> }>(`/training/progress/exercises/${exerciseId}`),
};
