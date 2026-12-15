import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { ActionButton, Alert, CircularProgress, Dropdown, EmptyState, ErrorState, IconButton, LoadingSpinner, Modal, ProgressBar, Skeleton, Tabs, Toast } from './ui';

describe('shared UI states and controls', () => {
  it('renders explicit loading and error states', () => {
    const retry = vi.fn(); render(<><LoadingSpinner label="Loading tasks" /><Skeleton label="Loading rows" /><ErrorState description="Try again later." onRetry={retry} /></>);
    expect(screen.getByRole('status', { name: 'Loading tasks' })).toBeTruthy();
    expect(screen.getByRole('status', { name: 'Loading rows' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Try again later.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' })); expect(retry).toHaveBeenCalledOnce();
  });

  it('describes empty content and unavailable progress without inventing a value', () => {
    render(<><EmptyState title="No entries" description="Entries will appear here." /><ProgressBar value={null} label="Task progress" /><CircularProgress value={null} label="Water progress" /></>);
    expect(screen.getByRole('heading', { name: 'No entries' })).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'Task progress' }).getAttribute('aria-valuenow')).toBeNull();
    expect(screen.getByRole('progressbar', { name: 'Water progress' }).getAttribute('aria-valuetext')).toBe('Not available yet');
  });

  it('uses a modal focus trap and closes with Escape, returning focus', async () => {
    const user = userEvent.setup();
    function Fixture() { const [open, setOpen] = useState(false); return <><button onClick={() => setOpen(true)}>Open</button><Modal open={open} title="Confirm action" onClose={() => setOpen(false)}><button>First action</button><button>Last action</button></Modal></>; }
    render(<Fixture />); const opener = screen.getByRole('button', { name: 'Open' }); await user.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Confirm action' }); expect(dialog).toBeTruthy();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close dialog');
    await user.tab({ shift: true }); expect(screen.getByRole('button', { name: 'Last action' }) === document.activeElement).toBe(true);
    await user.tab(); expect(screen.getByRole('button', { name: 'Close dialog' }) === document.activeElement).toBe(true);
    await user.keyboard('{Escape}'); expect(screen.queryByRole('dialog')).toBeNull(); expect(document.activeElement).toBe(opener);
  });

  it('closes an empty notification popover with Escape', async () => {
    const user = userEvent.setup(); render(<Dropdown label="Notifications" trigger="Bell"><p>No alerts</p></Dropdown>);
    await user.click(screen.getByRole('button', { name: 'Notifications' }));
    expect(screen.getByRole('region', { name: 'Notifications' })).toBeTruthy();
    await user.keyboard('{Escape}'); expect(screen.queryByRole('region', { name: 'Notifications' })).toBeNull();
  });

  it('renders alerts and tab selection accessibly', () => {
    const onChange = vi.fn(); render(<><Alert title="Information">No data is connected.</Alert><Tabs tabs={[{ value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }]} value="week" onChange={onChange} /></>);
    expect(screen.getByRole('status').textContent).toContain('No data is connected.');
    expect(screen.getByRole('tab', { name: 'Week' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('tab', { name: 'Month' })); expect(onChange).toHaveBeenCalledWith('month');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Week' }), { key: 'ArrowRight' }); expect(onChange).toHaveBeenLastCalledWith('month');
  });

  it('uses labeled shared action controls and dismisses success toasts after five seconds', async () => {
    vi.useFakeTimers();
    const dismiss = vi.fn();
    render(<><IconButton label="Edit task"><span aria-hidden="true">E</span></IconButton><ActionButton action="delete" label="Delete task"><span aria-hidden="true">D</span></ActionButton><Toast message="Saved" onDismiss={dismiss} /></>);
    expect(screen.getByRole('button', { name: 'Edit task' }).className).toContain('ui-icon-button--edit');
    expect(screen.getByRole('button', { name: 'Delete task' }).className).toContain('ui-action-button--delete');
    expect(screen.getByRole('status').textContent).toContain('Saved');
    await vi.advanceTimersByTimeAsync(5000);
    expect(dismiss).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });
});
