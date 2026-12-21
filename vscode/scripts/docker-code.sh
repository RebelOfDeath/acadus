#!/usr/bin/env bash
# The VS Code that the integration tests downloaded into .vscode-test, started the way the Docker container
# needs it (no Chromium sandbox). The screenshot scripts take it as VSCODE_BIN.
set -euo pipefail
dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/.vscode-test"
code="$(ls -d "$dir"/vscode-linux-*/code 2>/dev/null | head -n 1)"
if [ -z "$code" ]; then
  echo "No VS Code in $dir yet: run npm run test:integration:docker once first." >&2
  exit 1
fi
exec "$code" --no-sandbox --disable-gpu "$@"
