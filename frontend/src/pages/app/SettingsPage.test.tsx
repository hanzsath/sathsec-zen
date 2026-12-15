import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { SettingsPage } from './SettingsPage';

vi.mock('../../features/reminders/RemindersSettings', () => ({ RemindersSettings: () => <section id="notifications"><h2>Reminders</h2></section> }));
vi.mock('../../features/settings/PrivacySecuritySection', () => ({ PrivacySecuritySection: () => <section id="security"><h2>Privacy & Security</h2></section> }));
vi.mock('../../auth/auth-context', () => ({ useAuth: () => ({ account: { username: 'owner' } }) }));

describe('SettingsPage', () => {
  it('shows compact settings sections and preserves existing module destinations', () => {
    render(<MemoryRouter><SettingsPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Module preferences' }));
    expect(screen.getByRole('link', { name: /Water/ }).getAttribute('href')).toBe('/water#water-goal-settings');
    expect(screen.getByRole('link', { name: /Sleep/ }).getAttribute('href')).toBe('/sleep#sleep-goal-settings');
    expect(screen.getByRole('link', { name: /Timetable/ }).getAttribute('href')).toBe('/timetable#timetable-activities-heading');
    expect(screen.getByText('Asia/Colombo')).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Settings sections' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Account' }));
    expect(screen.getByText('owner')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Reminders' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reminders' }));
    expect(screen.getByRole('heading', { name: 'Reminders' })).toBeTruthy();
    expect(screen.queryByText('owner')).toBeNull();
    expect(screen.queryByText(/Available in a later milestone/)).toBeNull();
  });
});
