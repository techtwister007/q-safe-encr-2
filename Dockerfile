# VectorScale OS — production image
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/server/package.json apps/server/
COPY apps/mcp/package.json apps/mcp/
RUN npm ci --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim
# fonts-dejavu-core: PDFs (has the ₹ sign). Backups run in the postgres:16 "backup" service (pg_dump must match the server).
RUN apt-get update \
 && apt-get install -y --no-install-recommends fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production PORT=3000 MEDIA_DIR=/data/media
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json ./
COPY packages ./packages
COPY apps ./apps
COPY scripts ./scripts
RUN mkdir -p /data/media && chown -R node:node /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# run with an init process (docker compose sets init: true) so signals reach node for graceful shutdown
CMD ["node", "node_modules/tsx/dist/cli.mjs", "apps/server/src/index.ts"]
