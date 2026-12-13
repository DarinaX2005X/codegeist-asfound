import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' so the built kit loads from Forge's bundled static resources unchanged
export default defineConfig({ plugins: [react()], base: './', publicDir: false });
