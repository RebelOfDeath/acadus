# acadus-kb in a container. Two targets:
#
#   local (the default, the last stage): the web UI on port 8421 for one
#     knowledge base at /kb, the MCP server through
#     `docker exec -i <name> acadus-kb --kb /kb serve mcp`, and, by default, the
#     Claude Code CLI for the model-backed stages. Runs as root, as the
#     compose example expects.
#   server: the org server on port 8480 (`acadus-kb serve server`), as a
#     non-root user, with the `server` and `sdk` extras and, unless asked for,
#     no Node.js or Claude CLI. Data lives under /data, the config at
#     /config/server.toml.
#
# The agent skill lives outside this folder, so the build takes it as a second
# context named `skills`:
#
#   docker build -f docker/Dockerfile --build-context skills=../claude/acadus-kb/skills -t acadus-kb:local .
#   docker build -f docker/Dockerfile --build-context skills=../claude/acadus-kb/skills --target server -t acadus-kb:server .
#
# Build argument WITH_CLAUDE_CLI installs the Claude Code CLI. The local target
# has it by default; `--build-arg WITH_CLAUDE_CLI=0` leaves out Node.js and the
# CLI, for a knowledge base that sets provider.kind = "openai-compatible". The
# server target leaves it out by default; `--build-arg WITH_CLAUDE_CLI=1` adds
# it, for a server.toml with provider.kind = "claude-cli".
FROM python:3.12-slim AS base

RUN apt-get update \
 && apt-get install -y --no-install-recommends git openssh-client ca-certificates tini \
 && rm -rf /var/lib/apt/lists/* \
 && git config --system --add safe.directory '*'

WORKDIR /app
COPY pyproject.toml README.md LICENSE hatch_build.py ./
COPY src ./src
COPY --from=skills . ./skills
RUN pip install --no-cache-dir ".[server,sdk]"

COPY docker/entrypoint.sh /usr/local/bin/acadus-entrypoint
COPY docker/install-claude-cli.sh /usr/local/bin/install-claude-cli
RUN chmod +x /usr/local/bin/acadus-entrypoint /usr/local/bin/install-claude-cli

ENV DISABLE_AUTOUPDATER=1 \
    PYTHONUNBUFFERED=1
ENTRYPOINT ["/usr/bin/tini", "--", "acadus-entrypoint"]


FROM base AS server
ARG WITH_CLAUDE_CLI=0
ARG CLAUDE_CODE_VERSION=2.1.274
RUN if [ "$WITH_CLAUDE_CLI" = "1" ]; then install-claude-cli "$CLAUDE_CODE_VERSION"; fi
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
RUN if [ "$WITH_CLAUDE_CLI" = "1" ]; then install-claude-cli "$CLAUDE_CODE_VERSION"; fi
ENV ACADUS_KB=/kb
VOLUME ["/kb"]
EXPOSE 8421
CMD ["serve"]
