import { describe, expect, it } from 'vitest';
import {
  correctSchema, exerciseCreateSchema, planCreateSchema, sessionCreateSchema,
  sessionSetSchema,
} from './schemas.js';

const id = 'a0f809c1-5b38-451f-b8ca-56af75ef4521';

describe('Training request schemas', () => {
  it('accepts HTTPS references and rejects unsafe protocols', () => {
    expect(exerciseCreateSchema.safeParse({ name: 'Push-up', type: 'CALISTHENICS', trackingMode: 'REPETITIONS', referenceUrl: 'https://example.com/demo' }).success).toBe(true);
    expect(exerciseCreateSchema.safeParse({ name: 'Push-up', type: 'CALISTHENICS', trackingMode: 'REPETITIONS', referenceUrl: 'http://example.com/demo' }).success).toBe(false);
    expect(exerciseCreateSchema.safeParse({ name: 'Pose', type: 'YOGA', trackingMode: 'DURATION', referenceUrl: 'javascript:alert(1)' }).success).toBe(false);
  });

  it('allows different planned targets per ordered set and rejects duplicate positions', () => {
    const body = { name: 'Push', type: 'CALISTHENICS', exercises: [{ exerciseId: id, position: 1, sets: [
      { position: 1, targetRepetitions: 8 }, { position: 2, targetRepetitions: 6 }, { position: 3, targetRepetitions: 4 },
    ] }] };
    expect(planCreateSchema.safeParse(body).success).toBe(true);
    expect(planCreateSchema.safeParse({ ...body, exercises: [{ ...body.exercises[0], sets: [body.exercises[0].sets[0], { ...body.exercises[0].sets[1], position: 1 }] }] }).success).toBe(false);
  });

  it('preserves the difference between unrecorded null and an actual zero', () => {
    expect(sessionSetSchema.safeParse({ position: 1, actualRepetitions: null }).success).toBe(true);
    expect(sessionSetSchema.safeParse({ position: 1, actualRepetitions: 0 }).success).toBe(true);
    expect(sessionSetSchema.safeParse({ position: 1, actualRepetitions: 10001 }).success).toBe(false);
    expect(sessionSetSchema.safeParse({ position: 1, failedAttempts: 1001 }).success).toBe(false);
  });

  it('validates Colombo calendar dates, offset instants, and increasing session times', () => {
    const base = { title: 'Morning training', type: 'YOGA', localDate: '2024-02-29', startedAt: '2024-02-29T23:30:00+05:30', finishedAt: '2024-03-01T00:15:00+05:30' };
    expect(sessionCreateSchema.safeParse(base).success).toBe(true);
    expect(sessionCreateSchema.safeParse({ ...base, localDate: '2025-02-29' }).success).toBe(false);
    expect(sessionCreateSchema.safeParse({ ...base, finishedAt: '2024-02-29T23:00:00+05:30' }).success).toBe(false);
  });

  it('requires explicit correction confirmation, reason and a meaningful set change', () => {
    const base = { expectedUpdatedAt: '2026-12-13T00:00:00.000Z', correctionReason: 'Corrected manual entry', confirm: true, replacement: { status: 'COMPLETED', setCorrections: [{ id, actualRepetitions: 0 }] } };
    expect(correctSchema.safeParse(base).success).toBe(true);
    expect(correctSchema.safeParse({ ...base, confirm: false }).success).toBe(false);
    expect(correctSchema.safeParse({ ...base, correctionReason: ' ' }).success).toBe(false);
    expect(correctSchema.safeParse({ ...base, replacement: { status: 'COMPLETED', setCorrections: [{ id }] } }).success).toBe(false);
  });
});
