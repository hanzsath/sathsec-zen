const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseLocalDate(value: string): { year: number; month: number; day: number } | null {
  const match = DATE_ONLY.exec(value);
  if (!match) return null;
  const year = Number(match[1]); const month = Number(match[2]); const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day
    ? { year, month, day } : null;
}

function dateTimeInZone(date: { year: number; month: number; day: number }, hour: number, minute: number, second: number, millisecond: number, timezone: string): Date {
  const desired = Date.UTC(date.year, date.month - 1, date.day, hour, minute, second, millisecond);
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  let candidate = desired;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const values = Object.fromEntries(formatter.formatToParts(new Date(candidate)).map((part) => [part.type, part.value]));
    const represented = Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day), Number(values.hour), Number(values.minute), Number(values.second), millisecond);
    const adjustment = desired - represented;
    candidate += adjustment;
    if (adjustment === 0) break;
  }
  return new Date(candidate);
}

export function localDateStart(value: string, timezone: string): Date {
  const date = parseLocalDate(value);
  if (!date) throw new Error('Invalid calendar date.');
  return dateTimeInZone(date, 0, 0, 0, 0, timezone);
}

export function nextLocalDate(value: string): string {
  const date = parseLocalDate(value);
  if (!date) throw new Error('Invalid calendar date.');
  const next = new Date(Date.UTC(date.year, date.month - 1, date.day + 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`;
}

export function localDateEnd(value: string, timezone: string): Date {
  return new Date(localDateStart(nextLocalDate(value), timezone).getTime() - 1);
}

export function localDateForInstant(value: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(value);
  const mapped = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${mapped.year}-${mapped.month}-${mapped.day}`;
}

export function localToday(timezone: string, now = new Date()): string {
  return localDateForInstant(now, timezone);
}

export function deadlineFromLocalDate(value: string | null, timezone: string): Date | null {
  return value === null ? null : localDateEnd(value, timezone);
}
