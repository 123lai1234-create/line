# syntax=docker/dockerfile:1.7
# -----------------------------------------------------------------------------
# LINE bot API server — multi-stage build for Railway
# -----------------------------------------------------------------------------
# Stage 1: build (pnpm install + esbuild bundle for @workspace/api-server)
# Stage 2: runtime (minimal node:24-slim, only the bundled dist)
# -----------------------------------------------------------------------------

ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /repo

# pnpm 10.x (workspace uses pnpm; corepack reads packageManager field).
ENV PNPM_HOME=/usr/local/share/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable && corepack prepare pnpm@10.15.0 --activate

# Copy manifests first so pnpm can resolve deps with cache hits on rebuilds.
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json .npmrc ./
COPY lib/db/package.json lib/db/
COPY lib/api-zod/package.json lib/api-zod/
COPY lib/api-client-react/package.json lib/api-client-react/
COPY artifacts/api-server/package.json artifacts/api-server/
COPY artifacts/line-bot-admin/package.json artifacts/line-bot-admin/

# Install every workspace package (frozen lockfile for reproducibility).
# BuildKit cache mount keeps pnpm store warm across rebuilds.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && \
    pnpm install --frozen-lockfile

# Now copy the actual sources for the packages we need to build.
COPY lib/db/ lib/db/
COPY lib/api-zod/ lib/api-zod/
COPY lib/api-client-react/ lib/api-client-react/
COPY artifacts/api-server/ artifacts/api-server/
COPY artifacts/line-bot-admin/ artifacts/line-bot-admin/

# Build only the api-server (esbuild bundles workspace deps inline).
RUN pnpm --filter @workspace/api-server run build

# Build 管理面板（Vite SPA），產物在 artifacts/line-bot-admin/dist/public。
# vite.config 強制要 PORT / BASE_PATH；面板與 API 同源托管，base 用根路徑。
RUN PORT=10000 BASE_PATH=/ pnpm --filter @workspace/line-bot-admin run build

# -----------------------------------------------------------------------------
# Runtime: only the bundled dist + pino-pretty worker (kept in node_modules)
# -----------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    PORT=8080 \
    LOG_LEVEL=info

# Non-root for defense in depth
RUN groupadd --system --gid 1001 nodejs && \
    useradd --system --uid 1001 --gid nodejs --shell /bin/false app

# Copy the bundled server (self-contained; workspace deps are inlined by esbuild).
COPY --from=build --chown=app:nodejs /repo/artifacts/api-server/dist ./dist
# ⚠️ data/ 一定要跟著進 runtime image。
#    POST /api/admin/rich-menu 會讀 data/rich-menu.jpg 上傳到 LINE。
#    esbuild 把整個 bundle 成單一 dist/index.mjs,所以執行期會從
#    `/app/dist/../data/rich-menu.jpg` = `/app/data/rich-menu.jpg` 找。
#    少了這行 → rich menu 上傳必定 ENOENT → 500。
COPY --from=build --chown=app:nodejs /repo/artifacts/api-server/data ./data
# 管理面板產物：app.ts 會從 /app/admin-public 托管（同源，面板用相對路徑打 API）。
COPY --from=build --chown=app:nodejs /repo/artifacts/line-bot-admin/dist/public ./admin-public
# Keep pino-pretty so the pino worker thread can spawn it at runtime.
COPY --from=build --chown=app:nodejs /repo/artifacts/api-server/node_modules ./node_modules
COPY --from=build --chown=app:nodejs /repo/node_modules ./node_modules

USER app

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:'+ (process.env.PORT||8080) +'/api/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--enable-source-maps", "dist/index.mjs"]
