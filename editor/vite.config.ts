import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The editor's web app. It is served under /editor by the curator (scheduler/next.config.mjs), so every asset
// address starts with /editor/.
export default defineConfig({
  base: '/editor/',
  plugins: [react()],
  build: { outDir: 'dist', chunkSizeWarningLimit: 2000 },
});
