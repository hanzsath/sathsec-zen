import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { readHidden, type HiddenInput, type HiddenOutput } from './terminal-input.js';

class FakeInput extends EventEmitter implements HiddenInput {
  isTTY = true;
  isRaw = false;
  paused = false;
  resumed = false;
  setRawMode(mode: boolean): void { this.isRaw = mode; }
  resume(): void { this.resumed = true; this.paused = false; }
  pause(): void { this.paused = true; }
}

class FakeOutput implements HiddenOutput {
  isTTY = true;
  output = '';
  write(value: string): void { this.output += value; }
}

describe('hidden terminal input lifecycle', () => {
  it('reads hidden input and pauses stdin after returning to cooked mode', async () => {
    const input = new FakeInput();
    const output = new FakeOutput();
    const result = readHidden('Password: ', input, output);
    input.emit('data', Buffer.from('secret\r'));

    await expect(result).resolves.toBe('secret');
    expect(input.resumed).toBe(true);
    expect(input.paused).toBe(true);
    expect(input.isRaw).toBe(false);
    expect(input.listenerCount('data')).toBe(0);
    expect(input.listenerCount('error')).toBe(0);
    expect(output.output).toBe('Password: \n');
  });

  it('cleans up stdin and rejects on Ctrl+C without leaving raw mode active', async () => {
    const input = new FakeInput();
    const output = new FakeOutput();
    const result = readHidden('Password: ', input, output);
    input.emit('data', Buffer.from('\u0003'));

    await expect(result).rejects.toThrow('Interactive command cancelled.');
    expect(input.paused).toBe(true);
    expect(input.isRaw).toBe(false);
    expect(input.listenerCount('data')).toBe(0);
  });

  it('cleans up stdin if the terminal stream errors or ends', async () => {
    for (const event of ['error', 'end'] as const) {
      const input = new FakeInput();
      const output = new FakeOutput();
      const result = readHidden('Password: ', input, output);
      input.emit(event, ...(event === 'error' ? [new Error('terminal error')] : []));
      await expect(result).rejects.toBeInstanceOf(Error);
      expect(input.paused).toBe(true);
      expect(input.isRaw).toBe(false);
      expect(input.listenerCount('data')).toBe(0);
    }
  });
});
