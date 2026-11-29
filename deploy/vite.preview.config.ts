// Deploy-only: same app config, preview server reachable behind the Condense HTTPS ingress.
import { mergeConfig } from 'vite';
import base from '../vite.config';

export default mergeConfig(base, {
  preview: { host: '0.0.0.0', port: Number(process.env.PORT ?? 8080), strictPort: true, allowedHosts: true },
});
