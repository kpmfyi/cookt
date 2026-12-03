FROM node:24-bookworm-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
ARG VITE_SECURE_URL=""
ENV VITE_SECURE_URL=$VITE_SECURE_URL
RUN npm run build

FROM python:3.12-slim-bookworm
COPY --from=ghcr.io/astral-sh/uv:0.9 /uv /usr/local/bin/uv
RUN apt-get update && apt-get install -y --no-install-recommends sqlite3 curl ffmpeg \
 && rm -rf /var/lib/apt/lists/* && useradd -u 1000 -m cookt && install -d -o cookt /data /backups
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
# Not pinned: old yt-dlp versions stop working when sites change. Rebuild to update.
RUN uv pip install --python .venv/bin/python "yt-dlp[default]"
COPY backend/ backend/
RUN uv sync --frozen --no-dev --inexact
COPY scripts/ scripts/
COPY --from=web /web/dist frontend/dist
ENV PATH=/app/.venv/bin:$PATH COOKT_DATA_DIR=/data COOKT_LLM_LOCK=/data/llm.lock PYTHONUNBUFFERED=1
USER cookt
CMD ["python", "-m", "cookt"]
