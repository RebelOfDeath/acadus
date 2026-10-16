# acadus-kb in a container: the web UI on port 8421, the MCP server through
# `docker exec -i <name> acadus-kb --kb /kb serve mcp`, and, by default, the
# Claude Code CLI for the model-backed stages. The knowledge base is a volume
# at /kb.
#
# Build argument WITH_CLAUDE_CLI (default 1) installs the Claude Code CLI.
# `--build-arg WITH_CLAUDE_CLI=0` leaves out Node.js and the CLI, for a
# knowledge base that sets provider.kind = "openai-compatible".
FROM python:3.12-slim

ARG WITH_CLAUDE_CLI=1
ARG CLAUDE_CODE_VERSION=2.1.274
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates tini \
 && if [ "$WITH_CLAUDE_CLI" = "1" ]; then \
      apt-get install -y --no-install-recommends nodejs npm \
      && npm install -g "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" \
      && npm cache clean --force \
      && apt-get purge -y npm && apt-get autoremove -y; \
    fi \
 && rm -rf /var/lib/apt/lists/* \
 && git config --system --add safe.directory '*'

WORKDIR /app
COPY pyproject.toml README.md ./
COPY src ./src
COPY skills ./skills
RUN pip install --no-cache-dir .

COPY docker/entrypoint.sh /usr/local/bin/acadus-entrypoint
RUN chmod +x /usr/local/bin/acadus-entrypoint

ENV ACADUS_KB=/kb \
    DISABLE_AUTOUPDATER=1 \
    PYTHONUNBUFFERED=1
VOLUME ["/kb"]
EXPOSE 8421
ENTRYPOINT ["/usr/bin/tini", "--", "acadus-entrypoint"]
CMD ["serve"]
