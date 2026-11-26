import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const appEnv = loadEnv(mode, '..', 'VITE_');
  return {
    envDir: '..',
    plugins: [react()],
    server: {
      host: '127.0.0.1',
      port: 5174,
      strictPort: true,
      proxy: {
        '/api': {
          target: appEnv.VITE_API_PROXY_TARGET ?? 'http://127.0.0.1:4310',
          changeOrigin: false,
        },
      },
    },
    test: {
      environment: 'jsdom',
      globals: false,
      css: true,
      include: ['src/**/*.test.{ts,tsx}'],
      setupFiles: ['./src/test-setup.ts'],
    },
  };
});
