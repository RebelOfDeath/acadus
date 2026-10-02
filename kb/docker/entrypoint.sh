#!/bin/sh
# serve (default): initialize /kb if it is empty, then run the web UI.
# Anything else runs as an acadus-kb command against /kb.
set -e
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
