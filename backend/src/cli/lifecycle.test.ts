import { describe, expect, it, vi } from 'vitest';
import { runAdministrationAction } from './lifecycle.js';

const handlers = (bootstrap: () => Promise<void>, recover: () => Promise<void>) => ({ bootstrap, recover });

describe('owner administration process lifecycle', () => {
  it('finishes successful bootstrap naturally and disconnects Prisma', async () => {
    const bootstrap = vi.fn().mockResolvedValue(undefined);
    const recover = vi.fn();
    const disconnect = vi.fn().mockResolvedValue(undefined);
    const reportError = vi.fn();

    await expect(runAdministrationAction('bootstrap', handlers(bootstrap, recover), disconnect, reportError)).resolves.toBe(0);
    expect(bootstrap).toHaveBeenCalledOnce();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(reportError).not.toHaveBeenCalled();
  });

  it('returns bootstrap failure status and still disconnects Prisma', async () => {
    const failure = new Error('synthetic bootstrap failure');
    const bootstrap = vi.fn().mockRejectedValue(failure);
    const disconnect = vi.fn().mockResolvedValue(undefined);
    const reportError = vi.fn().mockReturnValue(1);

    await expect(runAdministrationAction('bootstrap', handlers(bootstrap, vi.fn()), disconnect, reportError)).resolves.toBe(1);
    expect(reportError).toHaveBeenCalledWith(failure);
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('returns recovery status and disconnects Prisma after completion', async () => {
    const recover = vi.fn().mockResolvedValue(undefined);
    const disconnect = vi.fn().mockResolvedValue(undefined);

    await expect(runAdministrationAction('recover', handlers(vi.fn(), recover), disconnect, vi.fn())).resolves.toBe(0);
    expect(recover).toHaveBeenCalledOnce();
    expect(disconnect).toHaveBeenCalledOnce();
  });
});
