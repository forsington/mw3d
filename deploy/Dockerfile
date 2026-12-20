# The Milky Way Atlas server: the built viewer and the data are mounted, not baked in (see deploy/remote.sh).
FROM ghcr.io/astral-sh/uv:python3.12-bookworm-slim
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PROJECT_ENVIRONMENT=/app/.venv UV_PYTHON_DOWNLOADS=never
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY serve.py stats.py cards.py ./
RUN python -m compileall -q /app/serve.py /app/stats.py /app/cards.py
ENV PATH=/app/.venv/bin:$PATH PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 \
    ATLAS_DATA=/data ATLAS_WWW=/www ATLAS_LOGS=/logs ATLAS_HOST=0.0.0.0 ATLAS_PORT=8000
EXPOSE 8000
# the root file system is read-only at run time; /tmp is a tmpfs
WORKDIR /tmp
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/healthz', timeout=4)"]
CMD ["python", "/app/serve.py"]
