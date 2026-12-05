FROM node:24.18.0-alpine3.23@sha256:595398b0081eacda8e1c4c5b97b76cd1020e4d58a8ebcb4843b9bca1e79e7436 AS base

ENV PNPM_HOME=/pnpm
ENV PATH=${PNPM_HOME}:${PATH}
RUN corepack enable && corepack prepare pnpm@11.15.0 --activate

WORKDIR /workspace

FROM base AS build
COPY . .
RUN pnpm install --frozen-lockfile \
  && pnpm --filter @orvynd/config build \
  && pnpm --filter @orvynd/core build \
  && pnpm --filter @orvynd/database build \
  && pnpm --filter @orvynd/database deploy --prod --legacy /out/database \
  && rm -rf /out/database/src /out/database/dist /out/database/drizzle \
      /out/database/drizzle.config.ts /out/database/tsconfig.json \
      /out/database/tsconfig.build.json /out/database/runtime-package.json \
  && cp /workspace/packages/database/runtime-package.json /out/database/package.json

FROM node:24.18.0-alpine3.23@sha256:595398b0081eacda8e1c4c5b97b76cd1020e4d58a8ebcb4843b9bca1e79e7436 AS runtime

ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out/database ./
COPY --from=build /workspace/packages/database/dist ./dist
COPY --from=build /workspace/packages/database/drizzle ./drizzle
USER node

ENTRYPOINT ["node", "dist/cli/database.js"]
CMD ["migrate"]