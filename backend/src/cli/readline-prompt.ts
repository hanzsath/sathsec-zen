export interface ReadlinePrompt {
  question(prompt: string): Promise<string>;
  close(): void;
}

export async function askAndClose<T>(terminal: ReadlinePrompt, prompt: string, validate: (answer: string) => T): Promise<T> {
  try {
    return validate(await terminal.question(prompt));
  } finally {
    terminal.close();
  }
}
