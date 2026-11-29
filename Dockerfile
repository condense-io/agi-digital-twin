FROM node:22-slim
WORKDIR /app
# registry.npmjs.org may be blocked from the Condense builder (as pypi.org was); use a public mirror.
ENV NPM_CONFIG_REGISTRY=https://registry.npmmirror.com PORT=8080
RUN npm install -g pnpm@11.1.2
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
# typecheck + build + bundle secret scan
RUN pnpm build && cp NEXUS_VEI_hackathon_demo_v2.html dist/nexus.html
EXPOSE 8080
# Serves dist/ plus the read-only /api/* (needs DATABASE_URL in the environment; read-only role recommended).
CMD ["pnpm", "exec", "vite", "preview", "--config", "deploy/vite.preview.config.ts"]
