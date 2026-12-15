import { defineConfig } from 'vite';

// Relative base so the same build works from Electron (file://) and any web host path.
export default defineConfig({
  base: './',
  build: { target: 'esnext', chunkSizeWarningLimit: 2000 },
});
