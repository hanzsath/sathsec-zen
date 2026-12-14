import { HttpError } from '../../middleware/errors.js';

export function validateSleepInterval(bedtimeValue: string, wakeValue: string, awakeMinutes: number | null, now = new Date()) {
  const bedtime = new Date(bedtimeValue); const wakeTime = new Date(wakeValue);
  if (!Number.isFinite(bedtime.getTime()) || !Number.isFinite(wakeTime.getTime()) || wakeTime <= bedtime) throw new HttpError(422, 'SLEEP_TIME_INVALID', 'Wake-up must be after bedtime.');
  const elapsedMilliseconds = wakeTime.getTime() - bedtime.getTime();
  const elapsedMinutes = Math.floor(elapsedMilliseconds / 60_000);
  if (wakeTime > now) throw new HttpError(422, 'SLEEP_FUTURE_ENTRY', 'A completed sleep session cannot end in the future.');
  if (awakeMinutes !== null && (!Number.isInteger(awakeMinutes) || awakeMinutes < 0 || awakeMinutes * 60_000 >= elapsedMilliseconds)) throw new HttpError(422, 'SLEEP_AWAKE_INVALID', 'Awake time must be a whole non-negative number shorter than the recorded sleep interval.');
  return { bedtime, wakeTime, elapsedMinutes, durationMinutes: Math.floor((elapsedMilliseconds - (awakeMinutes ?? 0) * 60_000) / 60_000), estimated: awakeMinutes === null };
}

export function sleepIntervalsOverlap(leftStart: Date, leftEnd: Date, rightStart: Date, rightEnd: Date): boolean {
  return leftStart < rightEnd && leftEnd > rightStart;
}
