import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The original Pages path is retained when no deployment path is provided.
const requestedBase = (process.env.WHEAT_BASE_PATH ?? '/WheatTestingPlataform/').trim();
const publicBase = requestedBase.endsWith('/') ? requestedBase : requestedBase + '/';
if (!/^\/(?:[a-zA-Z0-9_.-]+\/)*$/.test(publicBase) || publicBase.split('/').some((segment) => segment === '.' || segment === '..')) {
  throw new Error('WHEAT_BASE_PATH deve ser um caminho absoluto, como / ou /ensaios/.');
}

export default defineConfig({
  root: 'github-pages',
  base: publicBase,
  publicDir: '../public',
  plugins: [react()],
  resolve: {
    alias: [
      {
        find: 'next/dynamic',
        replacement: fileURLToPath(new URL('./github-pages/next-dynamic.tsx', import.meta.url)),
      },
      {
        find: '@',
        replacement: fileURLToPath(new URL('./', import.meta.url)),
      },
    ],
  },
  build: {
    outDir: '../dist/github-pages',
    emptyOutDir: true,
    target: 'es2022',
  },
});
