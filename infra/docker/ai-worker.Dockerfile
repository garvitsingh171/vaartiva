# syntax=docker/dockerfile:1

FROM ghcr.io/astral-sh/uv:python3.12-bookworm-slim

WORKDIR /app

ENV PYTHONUNBUFFERED=1
ENV PYTHONDONTWRITEBYTECODE=1

ENV UV_LINK_MODE=copy
ENV UV_PYTHON_DOWNLOADS=never

# Copy dependency declarations first
COPY services/ai-worker/pyproject.toml ./
COPY services/ai-worker/uv.lock ./
COPY services/ai-worker/.python-version ./

# Install only runtime dependencies
RUN uv sync --locked --no-dev

# Copy application source
COPY services/ai-worker/app ./app

ENV AI_WORKER_ENV=development

EXPOSE 8000

USER 10001:10001

CMD ["/app/.venv/bin/uvicorn", \
     "app.main:create_app", \
     "--factory", \
     "--host", "0.0.0.0", \
     "--port", "8000"]