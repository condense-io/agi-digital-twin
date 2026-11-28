import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { liveApiPlugin } from './server/vitePlugin';

/**
 * Preload the latin Inter variable font (the hero <h1> face) so the LCP text doesn't wait for CSS → font
 * discovery (audit M6). Build-only: finds the hashed asset in the output bundle and injects a <link>.
 */
function preloadHeroFont(): Plugin {
  return {
    name: 'quantara:preload-hero-font',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const files = Object.keys(ctx.bundle ?? {}).filter((f) => /inter-latin-wght-normal-[\w-]+\.woff2$/.test(f));
        return files.map((f) => ({
          tag: 'link',
          attrs: { rel: 'preload', href: `/${f}`, as: 'font', type: 'font/woff2', crossorigin: '' },
          injectTo: 'head' as const,
        }));
      },
    },
  };
}

// Code-splitting: the landing route is eager (tiny); the 3D stack, GSAP and the twin route load lazily.
export default defineConfig({
  // liveApiPlugin: /api/* (read-only live data) on the dev + preview servers only; never in the client bundle.
  plugins: [react(), tailwindcss(), preloadHeroFont(), liveApiPlugin()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  worker: { format: 'es' },
  // Large local-only folders are never part of the app; don't watch them (also frees their file handles on Windows).
  server: { port: 5173, watch: { ignored: ['**/assets-incoming/**', '**/dist/**', '**/coverage/**'] } },
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 900 },
});
