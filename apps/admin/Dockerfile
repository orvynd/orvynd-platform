FROM node:24.18.0-alpine3.23@sha256:595398b0081eacda8e1c4c5b97b76cd1020e4d58a8ebcb4843b9bca1e79e7436 AS base

ENV PNPM_HOME=/pnpm
ENV PATH=${PNPM_HOME}:${PATH}
RUN corepack enable && corepack prepare pnpm@11.15.0 --activate

WORKDIR /workspace

FROM base AS build
COPY . .
COPY apps/admin/runtime-package.json /tmp/runtime-package.json
RUN pnpm install --frozen-lockfile \
  && pnpm --filter @orvynd/ui build \
  && pnpm --filter @orvynd/admin build \
  && cp /tmp/runtime-package.json /workspace/apps/admin/.next/standalone/apps/admin/package.json

FROM node:24.18.0-alpine3.23@sha256:595398b0081eacda8e1c4c5b97b76cd1020e4d58a8ebcb4843b9bca1e79e7436 AS runtime

ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /workspace/apps/admin/.next/standalone ./
COPY --from=build /workspace/apps/admin/.next/static ./apps/admin/.next/static
COPY --from=build /workspace/apps/admin/public ./apps/admin/public
USER node

HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=6 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3010/').then((response) => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["node", "apps/admin/server.js"]
