# syntax=docker/dockerfile:1

FROM oven/bun:1.3.14 AS bun-bin

FROM node:22.13.1-bookworm-slim AS dependencies

WORKDIR /workspace

COPY --from=bun-bin /usr/local/bin/bun /usr/local/bin/bun

# Root workspace configuration
COPY package.json bun.lock ./

# Workspace package manifests
COPY apps/web/package.json ./apps/web/package.json
COPY apps/api/package.json ./apps/api/package.json
# The committed Bun lock includes this manifest; native source/toolchains stay excluded.
COPY apps/mobile/package.json ./apps/mobile/package.json
COPY services/collaboration/package.json ./services/collaboration/package.json

COPY packages/contracts/package.json ./packages/contracts/package.json
COPY packages/typescript-config/package.json ./packages/typescript-config/package.json

COPY packages/design-tokens/package.json ./packages/design-tokens/package.json

# Install locked workspace dependencies
RUN bun install --frozen-lockfile --filter '@vaartiva/web' --filter '@vaartiva/api' --filter '@vaartiva/collaboration' --filter 'vaartiva'
# Prisma migration engines need OpenSSL; keep the dependency layer cached separately.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*


# Development dependencies are image-owned, never bind-mounted from the host.
FROM dependencies AS development
COPY . .
RUN bun run --cwd apps/api generate
ENV NODE_ENV=development

# ----------------------------------
# Express business API
# ----------------------------------

FROM dependencies AS api

COPY packages/contracts ./packages/contracts

COPY packages/typescript-config ./packages/typescript-config

COPY apps/api/tsconfig*.json ./apps/api/
COPY apps/api/prisma.config.ts ./apps/api/
COPY apps/api/prisma ./apps/api/prisma
COPY apps/api/src ./apps/api/src
COPY apps/api/scripts ./apps/api/scripts

RUN bun run --cwd apps/api build

WORKDIR /workspace/apps/api

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=5000

EXPOSE 5000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:5000/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

USER node

CMD ["node", "dist/server.js"]


# ----------------------------------
# Next.js server. Rewrites and public variables are frozen by next build.
# ----------------------------------
FROM dependencies AS web
COPY packages/contracts ./packages/contracts
COPY packages/typescript-config ./packages/typescript-config
COPY packages/design-tokens ./packages/design-tokens
COPY apps/web ./apps/web
ARG API_INTERNAL_URL
ARG NEXT_PUBLIC_COLLABORATION_URL
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production
ENV API_INTERNAL_URL=${API_INTERNAL_URL}
ENV NEXT_PUBLIC_COLLABORATION_URL=${NEXT_PUBLIC_COLLABORATION_URL}
WORKDIR /workspace/apps/web
RUN node -e "for(const [name,scheme] of [['API_INTERNAL_URL','https:'],['NEXT_PUBLIC_COLLABORATION_URL','wss:']]) { const u=new URL(process.env[name]); if(u.protocol!==scheme||u.origin!==process.env[name]) throw Error(name+' requires a secure origin'); }" \
 && bun run build && chown -R node:node .next
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:3000/',{redirect:'manual'}).then(r=>process.exit(r.status<400?0:1)).catch(()=>process.exit(1))"]
USER node
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0", "--port", "3000"]

# ----------------------------------
# Collaboration server
# ----------------------------------

FROM dependencies AS collaboration

COPY packages/contracts ./packages/contracts

COPY packages/typescript-config ./packages/typescript-config
COPY services/collaboration/tsconfig*.json ./services/collaboration/
COPY services/collaboration/src ./services/collaboration/src
RUN bun run --cwd services/collaboration build

WORKDIR /workspace/services/collaboration

ENV NODE_ENV=production
ENV COLLABORATION_HOST=0.0.0.0

EXPOSE 1234
HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 CMD ["node", "-e", "require('node:net').connect(1234,'127.0.0.1',()=>process.exit(0)).on('error',()=>process.exit(1))"]

USER node

CMD ["node", "dist/server.js"]
