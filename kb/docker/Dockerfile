# acadus-kb in a container: the web UI on port 8421, the MCP server through
# `docker exec -i <name> acadus-kb --kb /kb serve mcp`, and the Claude Code
# CLI for the model-backed stages. The knowledge base is a volume at /kb.
FROM python:3.12-slim

ARG CLAUDE_CODE_VERSION=2.1.274
RUN apt-get update \
 && apt-get install -y --no-install-recommends git nodejs npm ca-certificates tini \
 && npm install -g "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" \
 && npm cache clean --force \
 && apt-get purge -y npm && apt-get autoremove -y && rm -rf /var/lib/apt/lists/* \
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
