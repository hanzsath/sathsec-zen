import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { attributeWaterEntry, createWaterEntry, deleteWaterEntry, fetchWaterDay, fetchWaterUnresolved, setWaterGoal, updateWaterEntry, type WaterEntry, type WaterEntryInput, type WaterGoalInput, type WaterUpdateInput } from './water-api';

export const waterKeys = {
  all: ['water'] as const,
  day: (date: string) => ['water', 'day', date] as const,
  unresolved: (cursor?: string) => ['water', 'unresolved', cursor ?? null] as const,
};

export function useWaterDay(date: string) {
  return useQuery({ queryKey: waterKeys.day(date), queryFn: ({ signal }) => fetchWaterDay(date, signal) });
}

export function useWaterUnresolved(cursor?: string) {
  return useQuery({ queryKey: waterKeys.unresolved(cursor), queryFn: ({ signal }) => fetchWaterUnresolved(cursor, signal) });
}

function useRefreshWater() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: waterKeys.all });
}

export function useCreateWaterEntry() {
  const refresh = useRefreshWater();
  return useMutation({ mutationFn: (input: WaterEntryInput) => createWaterEntry(input), onSuccess: refresh });
}

export function useUpdateWaterEntry() {
  const refresh = useRefreshWater();
  return useMutation({ mutationFn: ({ id, values }: { id: string; values: WaterUpdateInput }) => updateWaterEntry(id, values), onSuccess: refresh });
}

export function useDeleteWaterEntry() {
  const refresh = useRefreshWater();
  return useMutation({ mutationFn: (entry: WaterEntry) => deleteWaterEntry(entry), onSuccess: refresh });
}

export function useSetWaterGoal() {
  const refresh = useRefreshWater();
  return useMutation({ mutationFn: (input: WaterGoalInput) => setWaterGoal(input), onSuccess: refresh });
}

export function useAttributeWaterEntry() {
  const refresh = useRefreshWater();
  return useMutation({ mutationFn: ({ entry, localDate }: { entry: WaterEntry; localDate: string }) => attributeWaterEntry(entry, localDate), onSuccess: refresh });
}
