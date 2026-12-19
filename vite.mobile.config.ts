import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'app',
  envDir: '..',
  publicDir: 'public',
  base: '/',
  plugins: [
    {
      name: 'sadhana-mobile-entry',
      transformIndexHtml: {
        order: 'pre',
        handler(html) {
          return html.replace('/src/main.tsx', '/src/mobile/main.tsx');
        },
      },
    },
    react(),
  ],
  build: { outDir: '../mobile-dist', emptyOutDir: true },
});
