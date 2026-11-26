import { StringDecoder } from 'node:string_decoder';
import { stdin, stdout } from 'node:process';

export interface HiddenInput {
  isTTY?: boolean;
  isRaw?: boolean;
  setRawMode(mode: boolean): void;
  resume(): void;
  pause(): void;
  on(event: 'data', listener: (buffer: Buffer) => void): this;
  on(event: 'error', listener: (error: Error) => void): this;
  on(event: 'end', listener: () => void): this;
  off(event: 'data', listener: (buffer: Buffer) => void): this;
  off(event: 'error', listener: (error: Error) => void): this;
  off(event: 'end', listener: () => void): this;
}

export interface HiddenOutput {
  isTTY?: boolean;
  write(value: string): unknown;
}

export async function readHidden(
  prompt: string,
  input: HiddenInput = stdin as unknown as HiddenInput,
  output: HiddenOutput = stdout,
): Promise<string> {
  if (!input.isTTY || !output.isTTY) throw new Error('Owner password commands require an interactive terminal.');
  output.write(prompt);
  input.setRawMode(true);
  const decoder = new StringDecoder('utf8');
  let value = '';
  let cleaned = false;

  return new Promise<string>((resolve, reject) => {
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      input.off('data', onData);
      input.off('error', onError);
      input.off('end', onEnd);
      input.pause();
      if (input.isRaw) input.setRawMode(false);
      output.write('\n');
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onEnd = () => {
      cleanup();
      reject(new Error('Interactive input ended.'));
    };
    const onData = (buffer: Buffer) => {
      for (const character of decoder.write(buffer)) {
        if (character === '\u0003') {
          cleanup();
          reject(new Error('Interactive command cancelled.'));
          return;
        }
        if (character === '\r' || character === '\n') {
          cleanup();
          resolve(value);
          return;
        }
        if (character === '\u0008' || character === '\u007f') value = Array.from(value).slice(0, -1).join('');
        else if (character >= ' ' && character !== '\u007f') value += character;
      }
    };

    input.on('data', onData);
    input.on('error', onError);
    input.on('end', onEnd);
    input.resume();
  });
}
