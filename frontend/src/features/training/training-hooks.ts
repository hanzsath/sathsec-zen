import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { trainingApi } from './training-api';

const keys = { all: ['training'] as const, exercises: ['training', 'exercises'] as const, plans: ['training', 'plans'] as const, history: ['training', 'history'] as const, session: (id: string) => ['training', 'session', id] as const, progress: (id: string) => ['training', 'progress', id] as const };
export function useTrainingExercises(includeArchived = false) { return useQuery({ queryKey: [...keys.exercises, includeArchived], queryFn: () => trainingApi.exercises(includeArchived) }); }
export function useTrainingPlans(includeArchived = false) { return useQuery({ queryKey: [...keys.plans, includeArchived], queryFn: () => trainingApi.plans(includeArchived) }); }
export function useTrainingHistory(filters: Record<string, string>) { return useInfiniteQuery({ queryKey: [...keys.history, filters], queryFn: ({ pageParam }) => trainingApi.history({ ...filters, ...(pageParam ? { cursor: pageParam } : {}) }), initialPageParam: undefined as string | undefined, getNextPageParam: (page) => page.nextCursor ?? undefined }); }
export function useTrainingSession(id: string | null) { return useQuery({ queryKey: keys.session(id ?? ''), queryFn: async () => trainingApi.getSession(id!).then((value) => value.session), enabled: !!id }); }
export function useTrainingProgress(id: string | null) { return useQuery({ queryKey: keys.progress(id ?? ''), queryFn: async () => trainingApi.progress(id!), enabled: !!id }); }

function useTrainingMutation<TInput, TOutput>(mutationFn: (input: TInput) => Promise<TOutput>) {
  const client = useQueryClient();
  return useMutation({ mutationFn, onSuccess: async () => client.invalidateQueries({ queryKey: keys.all }) });
}
export const useCreateExercise = () => useTrainingMutation(trainingApi.createExercise);
export const useUpdateExercise = () => useTrainingMutation(({ exercise, data }: { exercise: import('./training-api').Exercise; data: object }) => trainingApi.updateExercise(exercise, data));
export const useArchiveExercise = () => useTrainingMutation(({ exercise, restore }: { exercise: import('./training-api').Exercise; restore?: boolean }) => trainingApi.archiveExercise(exercise, restore));
export const useCreatePlan = () => useTrainingMutation(trainingApi.createPlan);
export const useUpdatePlan = () => useTrainingMutation(({ plan, input }: { plan: import('./training-api').Plan; input: unknown }) => trainingApi.updatePlan(plan, input));
export const useArchivePlan = () => useTrainingMutation(({ plan, restore }: { plan: import('./training-api').Plan; restore?: boolean }) => trainingApi.archivePlan(plan, restore));
export const useCreateSession = () => useTrainingMutation(trainingApi.createSession);
export const useUpdateSession = () => useTrainingMutation(({ session, input }: { session: import('./training-api').TrainingSession; input: unknown }) => trainingApi.updateSession(session, input));
export const useFinalizeSession = () => useTrainingMutation(({ session, status }: { session: import('./training-api').TrainingSession; status: import('./training-api').SessionStatus }) => trainingApi.finalize(session, status));
export const useRecoverSession = () => useTrainingMutation(({ session, title, localDate, requestKey }: { session: import('./training-api').TrainingSession; title: string; localDate: string; requestKey: string }) => trainingApi.recover(session, title, localDate, requestKey));
export const useCorrectSession = () => useTrainingMutation(({ session, reason, replacement }: { session: import('./training-api').TrainingSession; reason: string; replacement: unknown }) => trainingApi.correct(session, reason, replacement));
