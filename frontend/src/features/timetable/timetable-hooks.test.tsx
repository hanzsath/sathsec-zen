import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useRemoveActivity } from './timetable-hooks';
import type { Activity } from './timetable-api';

vi.mock('./timetable-api', () => ({
  createActivity: vi.fn(), fetchActivityCategories: vi.fn(), fetchCurrentAndNext: vi.fn(),
  fetchTimetable: vi.fn(), fetchTimetableSummary: vi.fn(), updateActivity: vi.fn(),
  removeActivity: vi.fn(async () => undefined),
}));

describe('timetable mutation cache refresh', () => {
  it('invalidates schedules and current/summary queries after archive succeeds', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => useRemoveActivity(), { wrapper });
    await act(async () => { await result.current.mutateAsync({ id: 'routine-1' } as Activity); });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['timetable'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['timetable', 'current'] });
    client.clear();
  });
});
