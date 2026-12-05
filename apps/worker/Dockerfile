FROM node:24.18.0-alpine3.23@sha256:595398b0081eacda8e1c4c5b97b76cd1020e4d58a8ebcb4843b9bca1e79e7436 AS base

ENV PNPM_HOME=/pnpm
ENV PATH=${PNPM_HOME}:${PATH}
RUN corepack enable && corepack prepare pnpm@11.15.0 --activate

WORKDIR /workspace

FROM base AS build
COPY . .
COPY apps/worker/runtime-package.json /tmp/runtime-package.json
RUN pnpm install --frozen-lockfile \
  && pnpm --filter @orvynd/config build \
  && pnpm --filter @orvynd/core build \
  && pnpm --filter @orvynd/database build \
  && pnpm --filter @orvynd/worker build \
  && pnpm --filter @orvynd/worker deploy --prod --legacy /out/worker \
  && rm -rf /out/worker/src /out/worker/dist /out/worker/.turbo \
      /out/worker/Dockerfile /out/worker/tsconfig.json /out/worker/tsconfig.build.json \
  && cp /tmp/runtime-package.json /out/worker/package.json

FROM node:24.18.0-alpine3.23@sha256:595398b0081eacda8e1c4c5b97b76cd1020e4d58a8ebcb4843b9bca1e79e7436 AS runtime

ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out/worker ./
COPY --from=build /workspace/apps/worker/dist ./dist
USER node

HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=6 \
  CMD ["node", "-e", "const fs=require('node:fs');const ok=fs.readdirSync('/proc').filter((name)=>/^\\d+$/.test(name)&&Number(name)!==process.pid).some((name)=>{try{const parts=fs.readFileSync('/proc/'+name+'/cmdline','utf8').split('\\0').filter(Boolean);return parts.length===2&&parts[0]==='node'&&parts[1]==='dist/main.js'}catch{return false}});process.exit(ok?0:1)"]
CMD ["node", "dist/main.js"]
