import { describe, expect, it, vi } from 'vitest';
import { askAndClose } from './readline-prompt.js';

describe('readline prompt lifecycle', () => {
  it('closes the interface after a successful answer', async () => {
    const terminal = { question: vi.fn().mockResolvedValue('owner'), close: vi.fn() };
    await expect(askAndClose(terminal, 'Owner username: ', (value) => value.trim())).resolves.toBe('owner');
    expect(terminal.close).toHaveBeenCalledOnce();
  });

  it('closes the interface when a question rejects', async () => {
    const terminal = { question: vi.fn().mockRejectedValue(new Error('interrupted')), close: vi.fn() };
    await expect(askAndClose(terminal, 'Owner username: ', (value) => value)).rejects.toThrow('interrupted');
    expect(terminal.close).toHaveBeenCalledOnce();
  });
});
