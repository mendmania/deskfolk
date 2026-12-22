import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

const core = resolve(__dirname, '../../packages/core/src');

export default defineConfig({
  main: {
    resolve: { alias: { '@deskfolk/core': resolve(core, 'index.ts') } },
    build: {
      // The core is TypeScript source in the workspace, so it is bundled; real npm packages stay external.
      externalizeDeps: { exclude: ['@deskfolk/core'] },
      rollupOptions: { input: { index: resolve(__dirname, 'src/main/index.ts') } },
    },
  },
  preload: {
    build: {
      externalizeDeps: true,
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/preload/index.ts') },
        // A sandboxed preload must be CommonJS.
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    resolve: { alias: { '@deskfolk/core/contracts': resolve(core, 'contracts/index.ts') } },
    plugins: [react(), tailwindcss()],
    build: { rollupOptions: { input: { index: resolve(__dirname, 'src/renderer/index.html') } } },
  },
});
