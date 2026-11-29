# syntax=docker/dockerfile:1.7
#
# GovNavAI web app (Next.js standalone output) for Cloud Run.
#
# Build context is the REPO ROOT (pnpm workspace: apps/web + packages/shared):
#
#   docker build -f apps/web/Dockerfile \
#     --build-arg NEXT_PUBLIC_AGENT_API_URL=https://govnav-agents-xxxx.a.run.app \
#     -t govnav-web .
#   docker run --rm -p 3000:8080 govnav-web
#
# NEXT_PUBLIC_* values are inlined into the browser bundle at BUILD time, so they
# are build args, not runtime env. They are public by design (Firebase web config,
# referrer-restricted Maps browser key); never pass a server secret here.
# AGENT_API_URL (optional) is read at RUNTIME by server components.

ARG NODE_IMAGE=node:22.23.5-alpine
ARG PNPM_VERSION=10.18.1

# ---------------------------------------------------------------------------
# base: node + pinned pnpm through corepack
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS base
ARG PNPM_VERSION
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@${PNPM_VERSION} --activate
WORKDIR /app

# ---------------------------------------------------------------------------
# deps: fetch from the workspace lockfile, then install offline (layer-cached)
# ---------------------------------------------------------------------------
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm fetch --frozen-lockfile
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --offline --filter "@govnav/web..."

# ---------------------------------------------------------------------------
# build: @govnav/shared is consumed from source (transpilePackages), so building
# "@govnav/web..." covers both workspace packages.
# ---------------------------------------------------------------------------
FROM deps AS build
ARG NEXT_PUBLIC_AGENT_API_URL=http://localhost:8787
ARG NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=
# Advanced markers need a map id. The app reads it with `??`, so an empty string would
# override its fallback: keep Google's DEMO_MAP_ID as the default, never "".
ARG NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID=DEMO_MAP_ID
ARG NEXT_PUBLIC_FIREBASE_API_KEY=
ARG NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=
ARG NEXT_PUBLIC_FIREBASE_PROJECT_ID=
ARG NEXT_PUBLIC_FIREBASE_APP_ID=
ENV NODE_ENV=production \
    NEXT_PUBLIC_AGENT_API_URL=${NEXT_PUBLIC_AGENT_API_URL} \
    NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=${NEXT_PUBLIC_GOOGLE_MAPS_API_KEY} \
    NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID=${NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID} \
    NEXT_PUBLIC_FIREBASE_API_KEY=${NEXT_PUBLIC_FIREBASE_API_KEY} \
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=${NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN} \
    NEXT_PUBLIC_FIREBASE_PROJECT_ID=${NEXT_PUBLIC_FIREBASE_PROJECT_ID} \
    NEXT_PUBLIC_FIREBASE_APP_ID=${NEXT_PUBLIC_FIREBASE_APP_ID}
COPY packages/shared packages/shared
COPY apps/web apps/web
# `build` runs the `prebuild` hook too, which copies the PDF.js worker into public/pdfjs.
RUN pnpm --filter "@govnav/web..." build \
 && test -f apps/web/.next/standalone/apps/web/server.js

# ---------------------------------------------------------------------------
# runtime: standalone server only (no pnpm, no dev dependencies, no sources)
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime

LABEL org.opencontainers.image.title="govnav-web" \
      org.opencontainers.image.description="GovNavAI citizen web app and officer console" \
      org.opencontainers.image.source="https://github.com/MohamedSharfan/GovNavAI"

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=8080

WORKDIR /app
# The standalone tree mirrors the monorepo: server.js lives at apps/web/server.js.
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /app/apps/web/public ./apps/web/public

# Built-in non-root "node" user (uid 1000). .next/cache must be writable for the
# image optimiser; it lives on Cloud Run's ephemeral in-memory filesystem.
USER node
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/" || exit 1

CMD ["node", "apps/web/server.js"]
