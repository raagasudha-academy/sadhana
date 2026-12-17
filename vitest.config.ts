import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/playwrighttests/**',
      '**/playwright-report/**',
      '**/test-results/**',
    ],
    environment: 'jsdom',
    include: ['app/tests/**/*.{test,spec}.{ts,tsx,mjs}'],
    clearMocks: true,
    coverage: {
      provider: 'v8',
      include: ['app/src/**/*.{ts,tsx}'],
      exclude: ['**/*.d.ts'],
      reporter: ['text', 'json', 'html'],
    },
  },
});
