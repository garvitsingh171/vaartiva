# syntax=docker/dockerfile:1

FROM oven/bun:1.3.14 AS bun-bin

FROM node:22-bookworm-slim AS dependencies

WORKDIR /workspace

COPY --from=bun-bin /usr/local/bin/bun /usr/local/bin/bun

# Root workspace configuration
COPY package.json bun.lock ./

# Workspace package manifests
COPY apps/web/package.json ./apps/web/package.json
COPY apps/api/package.json ./apps/api/package.json
COPY services/collaboration/package.json ./services/collaboration/package.json

COPY packages/contracts/package.json ./packages/contracts/package.json
COPY packages/typescript-config/package.json ./packages/typescript-config/package.json

COPY packages/design-tokens/package.json ./packages/design-tokens/package.json

# Install locked workspace dependencies
RUN bun install --frozen-lockfile


# ----------------------------------
# Express business API
# ----------------------------------

FROM dependencies AS api

COPY packages/typescript-config ./packages/typescript-config

COPY apps/api/tsconfig*.json ./apps/api/
COPY apps/api/prisma.config.ts ./apps/api/
COPY apps/api/prisma ./apps/api/prisma
COPY apps/api/src ./apps/api/src

RUN bun run --cwd apps/api build

WORKDIR /workspace/apps/api

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=5000

EXPOSE 5000

USER node

CMD ["node", "dist/server.js"]


# ----------------------------------
# Local collaboration server
# ----------------------------------

FROM dependencies AS collaboration

COPY packages/typescript-config ./packages/typescript-config
COPY services/collaboration/tsconfig*.json ./services/collaboration/
COPY services/collaboration/src ./services/collaboration/src
RUN bun run --cwd services/collaboration build

WORKDIR /workspace/services/collaboration

ENV NODE_ENV=development
ENV COLLABORATION_HOST=0.0.0.0

EXPOSE 1234

USER node

CMD ["node", "dist/server.js"]
