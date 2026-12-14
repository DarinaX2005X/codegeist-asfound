import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// One Custom UI resource for every module (global page, issue context, Confluence macro); main.tsx branches on the module key.
// base './' because Forge serves the build from a nested static path. `@domain` gives the UI the same engine and types
// as the functions (one implementation of the triage rules).
export default defineConfig({
  plugins: [react()],
  base: './',
  publicDir: false,
  resolve: {
    alias: {
      '@domain': fileURLToPath(new URL('../src/domain', import.meta.url)),
    },
  },
  build: {
    outDir: '../static/app',
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
});
