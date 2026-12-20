#!/bin/sh
# ACADUS_MODE=server (the image's server target): `serve` writes a server.toml
# at $ACADUS_SERVER_CONFIG when none is mounted, then runs the org server on
# 0.0.0.0:8480. Any other command runs as an acadus-kb command, so
# `docker exec <name> acadus-kb server user list` and the same through
# `kubectl exec` use the same config.
#
# Otherwise (the local target): `serve` (the default) initializes /kb if it is
# empty, then runs the web UI. Anything else runs as an acadus-kb command
# against /kb.
set -e
if [ "${ACADUS_MODE:-}" = "server" ]; then
  CFG="${ACADUS_SERVER_CONFIG:-/config/server.toml}"
  export ACADUS_SERVER_CONFIG="$CFG"
  if [ "$1" = "serve" ]; then
    if [ ! -f "$CFG" ]; then
      acadus-kb server init --config "$CFG" --data-dir "${ACADUS_DATA_DIR:-/data}" --auth "${ACADUS_AUTH_MODE:-token}"
    fi
    exec acadus-kb serve server --config "$CFG" --host 0.0.0.0 --port "${ACADUS_PORT:-8480}"
  fi
  exec acadus-kb "$@"
fi
KB="${ACADUS_KB:-/kb}"
git config --global user.name "${GIT_AUTHOR_NAME:-acadus-kb}"
git config --global user.email "${GIT_AUTHOR_EMAIL:-acadus-kb@localhost}"
if [ "$1" = "serve" ]; then
  if [ ! -f "$KB/acadus-kb.toml" ]; then
    acadus-kb init "$KB" --name "${ACADUS_KB_NAME:-Knowledge base}" -q
  fi
  exec acadus-kb --kb "$KB" serve web --host 0.0.0.0 --port 8421
fi
exec acadus-kb --kb "$KB" "$@"
