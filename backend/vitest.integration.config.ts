import { defineConfig } from 'vitest/config';

export default defineConfig({ test: {
  fsModuleCache: false,
  environment: 'node',
  include: ['src/**/*.integration.ts'],
  setupFiles: ['./vitest.setup.ts'],
  testTimeout: 30_000,
  hookTimeout: 60_000,
} });
