# acadus-kb in a container. Two targets:
#
#   local (the default, the last stage): the web UI on port 8421 for one
#     knowledge base at /kb, the MCP server through
#     `docker exec -i <name> acadus-kb --kb /kb serve mcp`, and, by default, the
#     Claude Code CLI for the model-backed stages. Runs as root, as the
#     compose example expects.
#   server: the org server on port 8480 (`acadus-kb serve server`), as a
#     non-root user, with the `server` and `sdk` extras and no Node.js or
#     Claude CLI (the server's jobs and Ask use the Anthropic SDK or an
#     OpenAI-compatible endpoint). Data lives under /data, the config at
#     /config/server.toml.
#
#   docker build -f docker/Dockerfile -t acadus-kb:local .
#   docker build -f docker/Dockerfile --target server -t acadus-kb:server .
#
# Build argument WITH_CLAUDE_CLI (default 1, local target only) installs the
# Claude Code CLI; `--build-arg WITH_CLAUDE_CLI=0` leaves out Node.js and the
# CLI, for a knowledge base that sets provider.kind = "openai-compatible".
FROM python:3.12-slim AS base

RUN apt-get update \
 && apt-get install -y --no-install-recommends git openssh-client ca-certificates tini \
 && rm -rf /var/lib/apt/lists/* \
 && git config --system --add safe.directory '*'

WORKDIR /app
COPY pyproject.toml README.md ./
COPY src ./src
COPY skills ./skills
RUN pip install --no-cache-dir ".[server,sdk]"

COPY docker/entrypoint.sh /usr/local/bin/acadus-entrypoint
RUN chmod +x /usr/local/bin/acadus-entrypoint

ENV DISABLE_AUTOUPDATER=1 \
    PYTHONUNBUFFERED=1
ENTRYPOINT ["/usr/bin/tini", "--", "acadus-entrypoint"]


FROM base AS server
RUN useradd --system --uid 10001 --create-home --home-dir /home/acadus acadus \
 && mkdir -p /data /config \
 && chown acadus /data /config
ENV ACADUS_MODE=server \
    ACADUS_SERVER_CONFIG=/config/server.toml \
    ACADUS_DATA_DIR=/data \
    HOME=/home/acadus
USER 10001
EXPOSE 8480
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8480/livez', timeout=4)"]
CMD ["serve"]


FROM base AS local
ARG WITH_CLAUDE_CLI=1
ARG CLAUDE_CODE_VERSION=2.1.274
RUN if [ "$WITH_CLAUDE_CLI" = "1" ]; then \
      apt-get update \
      && apt-get install -y --no-install-recommends nodejs npm \
      && npm install -g "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" \
      && npm cache clean --force \
      && apt-get purge -y npm && apt-get autoremove -y \
      && rm -rf /var/lib/apt/lists/*; \
    fi
ENV ACADUS_KB=/kb
VOLUME ["/kb"]
EXPOSE 8421
CMD ["serve"]
