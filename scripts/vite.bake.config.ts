import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

/** Bundles scripts/bake-landing.ts (and the sim core it imports) into one Node ESM file; no public dir. */
export default defineConfig({
  publicDir: false,
  logLevel: 'warn',
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  build: {
    ssr: 'scripts/bake-landing.ts',
    outDir: 'node_modules/.cache/bake-landing',
    emptyOutDir: true,
    target: 'node22',
    sourcemap: false,
    rolldownOptions: { output: { entryFileNames: 'bake-landing.mjs' } },
  },
});
