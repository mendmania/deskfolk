import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const here = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

// Standalone preview of the office renderer. Not part of the app build.
export default defineConfig({
  root: here,
  plugins: [react()],
  resolve: {
    alias: {
      '@deskfolk/core/contracts': fileURLToPath(new URL('../../../packages/core/src/contracts/index.ts', import.meta.url)),
    },
  },
  server: {
    port: 5199,
    strictPort: true,
    fs: { allow: [repoRoot] },
  },
});
