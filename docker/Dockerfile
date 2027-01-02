# syntax=docker/dockerfile:1
# Story 28.4 — ancestry-manager server image (ADR-P5, server-deployment-spec §9).
# Build from the repository root:  docker compose -f docker/docker-compose.yml build
# The image holds only code: settings (/config), state (/state) and the data
# repo (/data) are mounted volumes. Run it as a non-root uid (compose `user:`).

ARG NODE_IMAGE=node:24-trixie-slim

FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV CI=true PNPM_HOME=/pnpm COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
# Manifests first, so dependency installs are cached between code changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/schema/package.json packages/schema/
COPY packages/core/package.json packages/core/
COPY packages/server/package.json packages/server/
COPY packages/web/package.json packages/web/
COPY scripts/package.json scripts/
RUN pnpm install --frozen-lockfile
COPY . .
# Build info stamped into the web bundle and dist/build-info.json (tools/build-info.mjs):
# no .git in the build context, so CI passes these in.
ARG APP_VERSION=local
ARG APP_REVISION=
ARG APP_BUILD_TIME=
RUN pnpm -r build
# Drop dev dependencies (tsx stays: it is a runtime dependency of scripts, for CLIs in the container).
RUN pnpm install --frozen-lockfile --prod \
 && rm -rf packages/web/src packages/web/node_modules /root/.cache /pnpm/store \
 && chmod -R a+rX /app

FROM ${NODE_IMAGE}
ARG APP_VERSION=local
LABEL org.opencontainers.image.title="ancestry-manager" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.description="Ancestry manager server (server mode, ADR-P5)"
# ffmpeg provides ffprobe (Debian has no ffprobe-only package): audio/video uploads get
# duration, codec, bitrate and dimensions (extract-av-metadata.ts finds it in PATH at startup).
RUN apt-get update \
 && apt-get install -y --no-install-recommends git openssh-client tini ca-certificates libnss-wrapper ffmpeg \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app /app
ENV NODE_ENV=production \
    ANCESTRY_APP_VERSION=${APP_VERSION} \
    ANCESTRY_SERVER_MODE=on \
    ANCESTRY_CONFIG_DIR=/config \
    ANCESTRY_STATE_DIR=/state \
    ANCESTRY_DATA_REPO_ROOT=/data \
    HOST=0.0.0.0 \
    PORT=3000 \
    MCP_TRANSPORT=streamable-http \
    HOME=/state/home \
    TMPDIR=/state/tmp \
    GIT_CONFIG_GLOBAL=/state/home/.gitconfig \
    STATIC_SPA_REQUIRED=1
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=180s --retries=3 \
  CMD ["node", "/app/docker/healthcheck.mjs"]
ENTRYPOINT ["tini", "--", "node", "/app/docker/entrypoint.mjs"]
