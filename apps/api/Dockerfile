FROM node:24.18.0-alpine3.23@sha256:595398b0081eacda8e1c4c5b97b76cd1020e4d58a8ebcb4843b9bca1e79e7436 AS base

ENV PNPM_HOME=/pnpm
ENV PATH=${PNPM_HOME}:${PATH}
RUN corepack enable && corepack prepare pnpm@11.15.0 --activate

WORKDIR /workspace

FROM base AS dependencies
COPY . .
RUN pnpm install --frozen-lockfile

FROM dependencies AS public-build
COPY apps/api/runtime-package.public.json /tmp/runtime-package.json
RUN pnpm --filter @orvynd/config build \
  && pnpm --filter @orvynd/core build \
  && pnpm --filter @orvynd/database build \
  && pnpm --filter @orvynd/api build:public \
  && pnpm --filter @orvynd/api deploy --prod --legacy /out/public \
  && rm -rf /out/public/src /out/public/dist /out/public/.turbo \
      /out/public/Dockerfile /out/public/tsconfig.json /out/public/tsconfig.build.json \
      /out/public/tsconfig.public.build.json /out/public/tsconfig.admin.build.json \
  && cp /tmp/runtime-package.json /out/public/package.json

FROM dependencies AS admin-build
COPY apps/api/runtime-package.admin.json /tmp/runtime-package.json
RUN pnpm --filter @orvynd/config build \
  && pnpm --filter @orvynd/core build \
  && pnpm --filter @orvynd/database build \
  && pnpm --filter @orvynd/api build:admin \
  && pnpm --filter @orvynd/api deploy --prod --legacy /out/admin \
  && rm -rf /out/admin/src /out/admin/dist /out/admin/.turbo \
      /out/admin/Dockerfile /out/admin/tsconfig.json /out/admin/tsconfig.build.json \
      /out/admin/tsconfig.public.build.json /out/admin/tsconfig.admin.build.json \
  && cp /tmp/runtime-package.json /out/admin/package.json

FROM node:24.18.0-alpine3.23@sha256:595398b0081eacda8e1c4c5b97b76cd1020e4d58a8ebcb4843b9bca1e79e7436 AS public

ENV NODE_ENV=production
WORKDIR /app
COPY --from=public-build /out/public ./
COPY --from=public-build /workspace/apps/api/dist/public-runtime ./dist
USER node

HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=6 \
  CMD ["node", "-e", "fetch('http://172.31.10.20:3020/api/v1/health/live').then((response) => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["node", "dist/public-main.js"]

FROM node:24.18.0-alpine3.23@sha256:595398b0081eacda8e1c4c5b97b76cd1020e4d58a8ebcb4843b9bca1e79e7436 AS admin

ENV NODE_ENV=production
WORKDIR /app
COPY --from=admin-build /out/admin ./
COPY --from=admin-build /workspace/apps/api/dist/admin-runtime ./dist
USER node

HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=6 \
  CMD ["node", "-e", "fetch('http://172.31.20.20:3021/api/v1/health/live').then((response) => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["node", "dist/admin-main.js"]
