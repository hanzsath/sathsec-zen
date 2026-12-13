/* eslint-disable @typescript-eslint/no-explicit-any */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { localDateAt, WATER_TIMEZONE } from './water-api';
import { WaterPage } from './WaterPage';

const mocks = vi.hoisted(() => ({
  day: null as any,
  unresolved: null as any,
  create: vi.fn(), update: vi.fn(), remove: vi.fn(), setGoal: vi.fn(), attribute: vi.fn(), refetch: vi.fn(),
}));

vi.mock('./water-hooks', () => ({
  useWaterDay: () => mocks.day,
  useWaterUnresolved: () => mocks.unresolved,
  useCreateWaterEntry: () => ({ mutateAsync: mocks.create, isPending: false }),
  useUpdateWaterEntry: () => ({ mutateAsync: mocks.update, isPending: false }),
  useDeleteWaterEntry: () => ({ mutateAsync: mocks.remove, isPending: false }),
  useSetWaterGoal: () => ({ mutateAsync: mocks.setGoal, isPending: false }),
  useAttributeWaterEntry: () => ({ mutateAsync: mocks.attribute, isPending: false }),
}));

const first = { id: '00000000-0000-4000-8000-000000000001', amountMl: 250, occurredAt: '2026-12-01T02:00:00.000Z', localDate: '2026-12-01', createdAt: '2026-12-01T02:00:00.000Z', updatedAt: '2026-12-01T02:00:00.000Z' };
const second = { id: '00000000-0000-4000-8000-000000000002', amountMl: 500, occurredAt: '2026-12-01T04:45:00.000Z', localDate: '2026-12-01', createdAt: '2026-12-01T04:45:00.000Z', updatedAt: '2026-12-01T04:45:00.000Z' };
const todayDate = () => localDateAt(new Date());
const baseSummary = () => ({ date: todayDate(), timezone: WATER_TIMEZONE, entries: [first, second], totalMl: 750, entryCount: 2, goal: null, progressPercent: null, remainingMl: null, noGoal: true });

function setLoadedDay(overrides: Record<string, unknown> = {}) {
  mocks.day = { isPending: false, isError: false, refetch: mocks.refetch, data: { ...baseSummary(), ...overrides } };
}
function choosePastDate() { fireEvent.change(screen.getByLabelText('Selected day'), { target: { value: '2026-12-01' } }); }

beforeEach(() => {
  setLoadedDay();
  mocks.unresolved = { isPending: false, isError: false, refetch: mocks.refetch, data: { entries: [], nextCursor: null } };
  mocks.create.mockReset().mockResolvedValue({ entry: first });
  mocks.update.mockReset().mockResolvedValue({ entry: { ...first, amountMl: 300 } });
  mocks.remove.mockReset().mockResolvedValue(undefined);
  mocks.setGoal.mockReset().mockImplementation(async (input) => ({ ...baseSummary(), goal: { id: 'goal-1', amountMl: input.goalMl, effectiveDate: input.effectiveDate, revision: 1 }, progressPercent: 0, remainingMl: input.goalMl, noGoal: false }));
  mocks.attribute.mockReset().mockResolvedValue({ entry: { ...first, localDate: '2026-12-01' } });
  mocks.refetch.mockReset().mockResolvedValue(undefined);
});

describe('WaterPage', () => {
  it('renders selected-day totals, history and an honest no-goal state', () => {
    render(<WaterPage />);
    expect(screen.getByRole('heading', { name: 'Water Tracker' })).toBeTruthy();
    expect(screen.getByText('750 mL')).toBeTruthy();
    expect(screen.getByText('No goal set for this date')).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Unresolved legacy entries' })).toBeTruthy();
  });

  it('uses fixed Asia/Colombo time conversion and submits selected historical date/time', async () => {
    const user = userEvent.setup();
    render(<WaterPage />);
    choosePastDate();
    fireEvent.change(screen.getByLabelText('Amount (mL)'), { target: { value: '1.5' } });
    fireEvent.change(screen.getByLabelText('Date and time drank'), { target: { value: '2026-12-01T07:30' } });
    fireEvent.submit(screen.getByLabelText('Amount (mL)').closest('form')!);
    expect(await screen.findByText(/whole amount/)).toBeTruthy();
    expect(mocks.create).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText('Amount (mL)'));
    await user.type(screen.getByLabelText('Amount (mL)'), '250');
    await user.click(screen.getByRole('button', { name: 'Add entry' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith({ amountMl: 250, occurredAt: '2026-12-01T02:00:00.000Z' }));
  });

  it('quick-adds today without a client timestamp and guards repeated pending submissions', async () => {
    let resolveRequest!: (value: unknown) => void;
    mocks.create.mockImplementationOnce(() => new Promise((resolve) => { resolveRequest = resolve; }));
    render(<WaterPage />);
    fireEvent.click(screen.getByRole('button', { name: '150 mL' }));
    fireEvent.click(screen.getByRole('button', { name: '150 mL' }));
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.create).toHaveBeenCalledWith({ amountMl: 150 });
    resolveRequest({ entry: first });
    expect(await screen.findByText('150 mL added at the current time.')).toBeTruthy();
  });

  it('preserves timestamp for amount-only edits and confirms deletion', async () => {
    const user = userEvent.setup();
    render(<WaterPage />);
    await user.click(screen.getByRole('button', { name: /edit 250 millilitre entry/i }));
    const dialog = screen.getByRole('dialog', { name: 'Edit water entry' });
    const amountInput = within(dialog).getByLabelText('Amount (mL)');
    await user.clear(amountInput); await user.type(amountInput, '300');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith({ id: first.id, values: { amountMl: 300, expectedUpdatedAt: first.updatedAt } }));

    await user.click(screen.getByRole('button', { name: /delete 500 millilitre entry/i }));
    expect(screen.getByRole('dialog', { name: 'Delete this water entry?' })).toBeTruthy();
    expect(mocks.remove).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Delete entry' }));
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith(second));
  });

  it('requires an explicit historical drinking time and avoids duplicate custom submissions', async () => {
    render(<WaterPage />);
    choosePastDate();
    fireEvent.change(screen.getByLabelText('Amount (mL)'), { target: { value: '250' } });
    fireEvent.change(screen.getByLabelText('Date and time drank'), { target: { value: '' } });
    fireEvent.submit(screen.getByLabelText('Amount (mL)').closest('form')!);
    expect(await screen.findByText(/choose the local date and time/i)).toBeTruthy();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('creates a goal and shows explicit same-day replacement confirmation', async () => {
    const user = userEvent.setup();
    const todayGoal = { id: 'goal-1', amountMl: 2000, effectiveDate: todayDate(), revision: 4 };
    setLoadedDay({ goal: todayGoal, progressPercent: 125, remainingMl: 0, noGoal: false });
    render(<WaterPage />);
    expect(screen.getByText('125.0% of goal')).toBeTruthy();
    expect(screen.getByText(/125\.0% complete · 0 mL remaining/)).toBeTruthy();
    await user.type(screen.getByLabelText('Daily goal (mL)'), '2500');
    await user.click(screen.getByRole('button', { name: 'Save goal for today' }));
    const dialog = screen.getByRole('dialog', { name: 'Replace today’s water goal?' });
    expect(within(dialog).getByText(/Previous dates will not change/)).toBeTruthy();
    expect(mocks.setGoal).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: "Replace today's goal" }));
    await waitFor(() => expect(mocks.setGoal).toHaveBeenCalledWith({ effectiveDate: todayDate(), goalMl: 2500, expectedApplicableGoal: todayGoal, confirmReplacement: true }));
  });

  it('sets an initial goal and prevents editing a historical date goal', async () => {
    const user = userEvent.setup();
    render(<WaterPage />);
    await user.type(screen.getByLabelText('Daily goal (mL)'), '2000');
    await user.click(screen.getByRole('button', { name: 'Set goal for today' }));
    await waitFor(() => expect(mocks.setGoal).toHaveBeenCalledWith({ effectiveDate: todayDate(), goalMl: 2000, expectedApplicableGoal: null, confirmReplacement: false }));
    choosePastDate();
    expect((screen.getByRole('button', { name: 'Goal changes are for today only' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('confirms legacy attribution using the Colombo preview and preserves its instant', async () => {
    const user = userEvent.setup();
    const legacy = { ...first, localDate: null };
    mocks.unresolved.data.entries = [legacy];
    render(<WaterPage />);
    await user.click(screen.getByRole('button', { name: 'Confirm date' }));
    const dialog = screen.getByRole('dialog', { name: 'Confirm legacy entry date?' });
    expect(within(dialog).getByText(/2026-12-01 at 2026-12-01T07:30 Asia\/Colombo/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Confirm date' }));
    await waitFor(() => expect(mocks.attribute).toHaveBeenCalledWith({ entry: legacy, localDate: '2026-12-01' }));
  });

  it('shows loading and request errors without silently retrying an add', async () => {
    mocks.day = { isPending: true, isError: false, refetch: mocks.refetch, data: undefined };
    const { rerender } = render(<WaterPage />);
    expect(screen.getByRole('status', { name: 'Loading water total' })).toBeTruthy();
    mocks.create.mockRejectedValueOnce(new Error('offline'));
    setLoadedDay({ entries: [], totalMl: 0, entryCount: 0 });
    rerender(<WaterPage />);
    choosePastDate();
    fireEvent.change(screen.getByLabelText('Amount (mL)'), { target: { value: '250' } });
    fireEvent.change(screen.getByLabelText('Date and time drank'), { target: { value: '2026-12-01T07:30' } });
    await userEvent.click(screen.getByRole('button', { name: 'Add entry' }));
    expect(await screen.findByText(/save could not be confirmed/i)).toBeTruthy();
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.refetch).toHaveBeenCalled();
  });
});
