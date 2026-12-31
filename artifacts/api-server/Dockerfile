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
COPY artifacts/api-server/package.json artifacts/api-server/

# Install every workspace package (frozen lockfile for reproducibility).
# BuildKit cache mount keeps pnpm store warm across rebuilds.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && \
    pnpm install --frozen-lockfile

# Now copy the actual sources for the packages we need to build.
# （管理面板不在 Docker 內 build：面板產物已預先 build 好放在
#   artifacts/api-server/admin-public/ 隨原始碼進版控，見該目錄。）
COPY lib/db/ lib/db/
COPY lib/api-zod/ lib/api-zod/
COPY artifacts/api-server/ artifacts/api-server/

# Build only the api-server (esbuild bundles workspace deps inline).
RUN pnpm --filter @workspace/api-server run build

# Produce a self-contained prod-only deploy tree. Its pnpm symlinks resolve
# inside the tree at any depth — the old runtime stage copied two
# node_modules trees of different depths into /app/node_modules, which broke
# @resvg/resvg-js' relative symlink (../../.. from the package dir) and the
# service died at startup with ERR_MODULE_NOT_FOUND (2026-12-31, 10 deploys).
RUN pnpm --filter @workspace/api-server deploy --prod --legacy /prod-deploy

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

# Copy the bundled server from the deploy tree (one consistent tree for
# dist + node_modules; workspace deps are inlined by esbuild, runtime
# externals like @resvg/resvg-js resolve from the deploy node_modules).
COPY --from=build --chown=app:nodejs /prod-deploy/dist ./dist
# ⚠️ data/ 一定要跟著進 runtime image。
#    POST /api/admin/rich-menu 會讀 data/rich-menu.jpg 上傳到 LINE。
#    esbuild 把整個 bundle 成單一 dist/index.mjs,所以執行期會從
#    `/app/dist/../data/rich-menu.jpg` = `/app/data/rich-menu.jpg` 找。
#    少了這行 → rich menu 上傳必定 ENOENT → 500。
COPY --from=build --chown=app:nodejs /prod-deploy/data ./data
# 管理面板產物（預先 build、隨原始碼進版控）：app.ts 會從 /app/admin-public
# 托管（同源，面板用相對路徑打 API）。
COPY --from=build --chown=app:nodejs /prod-deploy/admin-public ./admin-public
# Prod-only node_modules from the deploy tree (self-contained symlinks).
# pino-pretty is a devDependency and logger.ts only uses its transport when
# NODE_ENV != production, so it is intentionally absent here.
COPY --from=build --chown=app:nodejs /prod-deploy/node_modules ./node_modules

USER app

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:'+ (process.env.PORT||8080) +'/api/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--enable-source-maps", "dist/index.mjs"]
