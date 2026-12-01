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
COPY apps/collaboration/package.json ./apps/collaboration/package.json

COPY packages/contracts/package.json ./packages/contracts/package.json
COPY packages/typescript-config/package.json ./packages/typescript-config/package.json

COPY design/tokens/package.json ./design/tokens/package.json

# Install locked workspace dependencies
RUN bun install --frozen-lockfile


# ----------------------------------
# Express business API
# ----------------------------------

FROM dependencies AS api

COPY packages/typescript-config ./packages/typescript-config

COPY apps/api/tsconfig*.json ./apps/api/
COPY apps/api/src ./apps/api/src

RUN bun run --cwd apps/api build

WORKDIR /workspace/apps/api

ENV NODE_ENV=development
ENV HOST=0.0.0.0
ENV PORT=5000

EXPOSE 5000

USER node

CMD ["node", "dist/server.js"]


# ----------------------------------
# Local collaboration server
# ----------------------------------

FROM dependencies AS collaboration

COPY apps/collaboration/server.mjs ./apps/collaboration/server.mjs

WORKDIR /workspace/apps/collaboration

ENV NODE_ENV=development

EXPOSE 1234

USER node

CMD ["node", "server.mjs"]