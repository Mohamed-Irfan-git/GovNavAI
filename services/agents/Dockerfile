# syntax=docker/dockerfile:1.7
#
# GovNavAI agent service (Google ADK + FastAPI) for Cloud Run.
#
# Build context is the REPO ROOT, because the service reads the reviewed seed
# knowledge base and official form PDFs from data/ at runtime:
#
#   docker build -f services/agents/Dockerfile -t govnav-agents .
#   docker run --rm -p 8080:8080 -e GOVNAV_LLM_MODE=offline govnav-agents
#
# Nothing secret is baked in: GEMINI_API_KEY, GOOGLE_MAPS_API_KEY and
# GOVNAV_OFFICER_TOKEN arrive at runtime (Cloud Run --set-secrets from Secret Manager).

ARG PYTHON_IMAGE=python:3.11.18-slim-trixie
ARG UV_IMAGE=ghcr.io/astral-sh/uv:0.12.5

FROM ${UV_IMAGE} AS uv

# ---------------------------------------------------------------------------
# build: resolve the locked, production-only dependency set into /app/.venv
# ---------------------------------------------------------------------------
FROM ${PYTHON_IMAGE} AS build
COPY --from=uv /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PYTHON=/usr/local/bin/python3.11 \
    UV_PROJECT_ENVIRONMENT=/app/.venv
WORKDIR /src/services/agents

# 1. Third-party dependencies only (cached until uv.lock changes).
COPY services/agents/pyproject.toml services/agents/uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-install-project

# 2. The project itself, installed non-editable so the venv is self-contained
#    (the Noto Sans Sinhala/Tamil fonts in govnav_agents/forms/fonts ship as package data).
COPY services/agents/src ./src
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-editable \
 && /app/.venv/bin/python -c "import importlib.resources as r; d = r.files('govnav_agents.forms') / 'fonts'; assert (d / 'NotoSansSinhala.ttf').is_file() and (d / 'NotoSansTamil.ttf').is_file(), 'PDF overlay fonts missing'; import pymupdf; print('pymupdf', pymupdf.VersionBind)"

# ---------------------------------------------------------------------------
# runtime: slim image, non-root, venv + data/ only
# ---------------------------------------------------------------------------
FROM ${PYTHON_IMAGE} AS runtime

LABEL org.opencontainers.image.title="govnav-agents" \
      org.opencontainers.image.description="GovNavAI ADK agent service" \
      org.opencontainers.image.source="https://github.com/MohamedSharfan/GovNavAI"

# paths.py resolves data/ from GOVNAV_REPO_ROOT. Mutable state goes to /tmp:
# Cloud Run's filesystem is an in-memory, per-instance overlay that is lost on
# every restart, scale-in or new revision (see docs/DEPLOY.md, "What persists").
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PATH=/app/.venv/bin:$PATH \
    GOVNAV_REPO_ROOT=/app \
    GOVNAV_DATA_DIR=/app/data \
    GOVNAV_RUNTIME_DIR=/tmp/govnav-runtime \
    GOVNAV_INDEX_DIR=/tmp/govnav-index \
    GOVNAV_LLM_MODE=auto \
    GOVNAV_KB_BACKEND=local \
    PORT=8080

RUN groupadd --system --gid 10001 govnav \
 && useradd --system --uid 10001 --gid govnav --no-create-home --home-dir /nonexistent \
      --shell /usr/sbin/nologin govnav

WORKDIR /app
COPY --from=build /app/.venv /app/.venv
# The reviewed knowledge base is read-only to the service user, except data/forms:
# Form Studio "publish" writes there (per instance, ephemeral; see docs/DEPLOY.md).
COPY data /app/data
RUN chown -R govnav:govnav /app/data/forms

USER 10001:10001
EXPOSE 8080

# Cloud Run ignores HEALTHCHECK (it uses its own TCP startup probe); this is for
# `docker run` and compose. /healthz is cheap and unauthenticated.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["python", "-c", "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:' + os.environ.get('PORT', '8080') + '/healthz', timeout=4)"]

# govnav-api = govnav_agents.api.main:run -> uvicorn on 0.0.0.0:$PORT, proxy headers on.
CMD ["govnav-api"]
