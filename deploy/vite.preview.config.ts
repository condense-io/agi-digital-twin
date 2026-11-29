// Deploy-only: same app config, preview server reachable behind an HTTPS ingress (fly.io / Condense).
// /ops/* is proxied to the ops gateway so nexus.html can sign in and inject sandbox scenarios without CORS.
import { mergeConfig } from 'vite';
import base from '../vite.config';

const ops = new URL(process.env.OPS_URL ?? 'https://app.condense.io/394a9fbf-f947-4dd7-8a58-e427804ebaaa');
const opsPath = ops.pathname.replace(/\/$/, '');

export default mergeConfig(base, {
  preview: {
    host: '0.0.0.0', port: Number(process.env.PORT ?? 8080), strictPort: true, allowedHosts: true,
    proxy: { '/ops/': { target: ops.origin, changeOrigin: true, rewrite: (p: string) => opsPath + p.replace(/^\/ops/, '') } },
  },
});
