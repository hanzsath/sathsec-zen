export const REMINDER_TIMEZONE = 'Asia/Colombo';
export const QUIET_START = '23:00';
export const QUIET_END = '06:00';

export function isQuietTime(localTime: string, start = QUIET_START, end = QUIET_END): boolean {
  if (start === end) return true;
  if (start < end) return localTime >= start && localTime < end;
  return localTime >= start || localTime < end;
}

export function dueWithin(now: Date, scheduledAt: Date, expiryAt: Date): boolean {
  return scheduledAt.getTime() <= now.getTime() && now.getTime() < expiryAt.getTime();
}

export function waterSlot(localTime: string, intervalMinutes: number): { start: string; end: string; index: number } | null {
  const [hour, minute] = localTime.split(':').map(Number);
  const minuteOfDay = hour * 60 + minute;
  const activeStart = 6 * 60;
  const activeEnd = 23 * 60;
  if (minuteOfDay < activeStart || minuteOfDay >= activeEnd || intervalMinutes < 1) return null;
  const index = Math.floor((minuteOfDay - activeStart) / intervalMinutes);
  const startMinute = activeStart + index * intervalMinutes;
  const endMinute = Math.min(startMinute + intervalMinutes, activeEnd);
  const clock = (value: number) => `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
  return { start: clock(startMinute), end: clock(endMinute), index };
}
