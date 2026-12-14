import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// `@domain` is the product's engine (src/domain), the same alias the app uses in ui/: the kit
// shows verdicts computed by the one implementation of the triage rules.
export default defineConfig({
  plugins: [react()],
  base: './',
  publicDir: false,
  resolve: { alias: { '@domain': fileURLToPath(new URL('../src/domain', import.meta.url)) } },
});
