/* eslint-disable @typescript-eslint/no-explicit-any */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TrainingPage } from './TrainingPage';

const mocks = vi.hoisted(() => ({
  createExercise: vi.fn(), createPlan: vi.fn(), createSession: vi.fn(), updateSession: vi.fn(), finalize: vi.fn(), recover: vi.fn(), correct: vi.fn(),
  exercises: [] as any[], plans: [] as any[], sessions: [] as any[], selectedSession: null as any,
}));

vi.mock('./training-hooks', () => ({
  useTrainingExercises: () => ({ data: { items: mocks.exercises }, isLoading: false, isError: false, refetch: vi.fn() }),
  useTrainingPlans: () => ({ data: { items: mocks.plans }, isLoading: false, isError: false, refetch: vi.fn() }),
  useTrainingHistory: () => ({ data: { pages: [{ items: mocks.sessions, nextCursor: null }] }, hasNextPage: false, fetchNextPage: vi.fn(), isFetchingNextPage: false, isLoading: false, isError: false, refetch: vi.fn() }),
  useTrainingSession: () => ({ data: mocks.selectedSession }),
  useTrainingProgress: () => ({ data: null, isLoading: false, isError: false }),
  useCreateExercise: () => ({ mutateAsync: mocks.createExercise, isPending: false }),
  useUpdateExercise: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useArchiveExercise: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreatePlan: () => ({ mutateAsync: mocks.createPlan, isPending: false }),
  useUpdatePlan: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useArchivePlan: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateSession: () => ({ mutateAsync: mocks.createSession, isPending: false }),
  useUpdateSession: () => ({ mutateAsync: mocks.updateSession, isPending: false }),
  useFinalizeSession: () => ({ mutateAsync: mocks.finalize, isPending: false }),
  useRecoverSession: () => ({ mutateAsync: mocks.recover, isPending: false }),
  useCorrectSession: () => ({ mutateAsync: mocks.correct, isPending: false }),
}));

const exercise = { id: '00000000-0000-4000-8000-000000000001', name: 'Push-up', type: 'CALISTHENICS', trackingMode: 'REPETITIONS', primaryMuscles: [], secondaryMuscles: [], difficulty: null, variation: null, instructions: null, techniqueNotes: null, personalNotes: null, referenceUrl: null, archivedAt: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' };

beforeEach(() => {
  mocks.exercises = [exercise]; mocks.plans = []; mocks.sessions = []; mocks.selectedSession = null;
  mocks.createExercise.mockReset().mockResolvedValue({ exercise }); mocks.createPlan.mockReset().mockResolvedValue({});
  mocks.createSession.mockReset().mockResolvedValue({ session: { id: 'session-id' } }); mocks.updateSession.mockReset().mockResolvedValue({});
  mocks.finalize.mockReset().mockResolvedValue({}); mocks.recover.mockReset().mockResolvedValue({}); mocks.correct.mockReset().mockResolvedValue({});
});

describe('TrainingPage', () => {
  it('creates a manually managed exercise with separate tracking metadata', async () => {
    const user = userEvent.setup(); render(<TrainingPage />);
    await user.click(screen.getByRole('tab', { name: 'Exercises' }));
    await user.type(screen.getByLabelText('Exercise or pose name'), 'Wall sit');
    await user.selectOptions(screen.getByLabelText('Primary tracking'), 'DURATION');
    await user.type(screen.getByLabelText('Primary muscles (comma separated)'), 'quadriceps');
    await user.type(screen.getByLabelText('Reference link (HTTPS)'), 'https://example.test/wall-sit');
    await user.click(screen.getByRole('button', { name: 'Add to library' }));
    await waitFor(() => expect(mocks.createExercise).toHaveBeenCalledWith(expect.objectContaining({ name: 'Wall sit', trackingMode: 'DURATION', primaryMuscles: ['quadriceps'], referenceUrl: 'https://example.test/wall-sit' })));
  });

  it('creates a manual session with the selected Sri Lanka date and prevents double submission while pending', async () => {
    let resolve!: (value: unknown) => void;
    mocks.createSession.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    render(<TrainingPage />); fireEvent.click(screen.getByRole('tab', { name: 'Record session' }));
    fireEvent.change(screen.getByLabelText('Training date (Sri Lanka)'), { target: { value: '2026-12-13' } });
    fireEvent.change(screen.getByLabelText('Actual session start (Sri Lanka, optional)'), { target: { value: '2026-12-13T23:30' } });
    fireEvent.change(screen.getByLabelText('Actual session end (Sri Lanka, optional)'), { target: { value: '2026-12-14T00:15' } });
    fireEvent.change(screen.getByLabelText('Manual exercise'), { target: { value: exercise.id } });
    fireEvent.click(screen.getByRole('button', { name: 'Create session' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create session' }));
    await waitFor(() => expect(mocks.createSession).toHaveBeenCalledTimes(1));
    const request = mocks.createSession.mock.calls[0]![0];
    expect(request).toEqual(expect.objectContaining({ localDate: '2026-12-13', type: 'CALISTHENICS', status: 'IN_PROGRESS', requestKey: expect.any(String), startedAt: '2026-12-13T18:00:00.000Z', finishedAt: '2026-12-13T18:45:00.000Z' }));
    resolve({ session: { id: 'session-id' } });
  });

  it('creates plans with different targets and a Yoga side label', async () => {
    const user = userEvent.setup(); render(<TrainingPage />);
    await user.click(screen.getByRole('tab', { name: 'Plans' }));
    await user.type(screen.getByLabelText('Plan name'), 'Morning push');
    await user.selectOptions(screen.getByLabelText('Exercise'), exercise.id);
    await user.clear(screen.getByLabelText('Set / round targets (comma separated)'));
    await user.type(screen.getByLabelText('Set / round targets (comma separated)'), '8, 6, 4');
    await user.selectOptions(screen.getByLabelText('Side (optional)'), 'LEFT');
    await user.click(screen.getByRole('button', { name: 'Add exercise to plan' }));
    await user.click(screen.getByRole('button', { name: 'Save plan' }));
    await waitFor(() => expect(mocks.createPlan).toHaveBeenCalledWith(expect.objectContaining({ name: 'Morning push', exercises: [expect.objectContaining({ sets: [
      expect.objectContaining({ targetRepetitions: 8, side: 'LEFT' }), expect.objectContaining({ targetRepetitions: 6, side: 'LEFT' }), expect.objectContaining({ targetRepetitions: 4, side: 'LEFT' }),
    ] })] })));
  });

  it('allows an explicit corrected replacement while keeping a finalized session read-only otherwise', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('confirm', vi.fn(() => true));
    const finalized = { id: 'session-1', title: 'Push day', type: 'CALISTHENICS', localDate: '2026-12-13', status: 'COMPLETED', planId: null, planNameSnapshot: null, startedAt: null, finishedAt: null, notes: null, updatedAt: '2026-12-13T10:00:00.000Z', archivedAt: null, corrects: null, correctedBy: null, recoveryOf: null, recoveries: [], exercises: [{ id: 'group-1', exerciseId: exercise.id, position: 1, exerciseName: 'Push-up', type: 'CALISTHENICS', trackingMode: 'REPETITIONS', notes: null, exercise: null, sets: [{ id: 'set-1', position: 1, side: null, plannedRepetitions: 8, actualRepetitions: 6, failedAttempts: null, plannedHoldSeconds: null, actualHoldSeconds: null, plannedRestSeconds: null, actualRestSeconds: null, outcome: 'PARTIAL', perceivedDifficulty: null, notes: null }] }] };
    mocks.sessions = [finalized]; mocks.selectedSession = finalized;
    render(<TrainingPage />); await user.click(screen.getByRole('tab', { name: 'History' }));
    await user.click(screen.getByRole('button', { name: /Push day/ }));
    const actual = screen.getByLabelText('Push-up set 1 successful repetitions');
    await user.clear(actual); await user.type(actual, '7');
    await user.type(screen.getByLabelText('Correction reason'), 'I entered the wrong count');
    await user.click(screen.getByRole('button', { name: 'Create corrected snapshot' }));
    await waitFor(() => expect(mocks.correct).toHaveBeenCalledWith(expect.objectContaining({ session: finalized, reason: 'I entered the wrong count', replacement: expect.objectContaining({ setCorrections: [expect.objectContaining({ id: 'set-1', actualRepetitions: 7 })] }) })));
    vi.unstubAllGlobals();
  });
});
