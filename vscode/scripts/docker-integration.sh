#!/usr/bin/env bash
# Runs the extension integration tests, or another command, in a Linux container under Xvfb, so no window
# opens on this machine. See "Integration tests in Docker" in DEVELOPMENT.md.
#
#   npm run test:integration:docker                       all suites
#   ACADUS_SUITES=active,compile npm run test:integration:docker
#   npm run test:integration:docker -- <command>          for example: bash, or node ...screenshots/run.mjs
#
# The container keeps its own node_modules and downloaded VS Code in Docker volumes, so the macOS binaries in
# the host's node_modules are never touched. Files the tests write into the repository (builds, screenshots)
# land on the host.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
root="$(cd "$here/.." && pwd)"
image="${ACADUS_DOCKER_IMAGE:-acadus-vscode-integration}"
platform_args=()
[ -n "${ACADUS_DOCKER_PLATFORM:-}" ] && platform_args=(--platform "$ACADUS_DOCKER_PLATFORM")

docker build ${platform_args[@]+"${platform_args[@]}"} -q -t "$image" -f "$here/docker/integration.Dockerfile" "$here/docker" >/dev/null

# Same uid as the image's `node` user owns the volumes; the repository is mounted as is.
extra_env=()
if [ "$#" -gt 0 ]; then
  # Another command, for example a screenshot script: it starts the VS Code that the tests downloaded.
  inner=(scripts/docker-xvfb.sh "$@")
  extra_env=(-e VSCODE_BIN=/work/vscode/scripts/docker-code.sh -e ACADUS_VSCODE_PATH=/work/vscode/scripts/docker-code.sh)
else
  inner=(bash -c 'npm run build && scripts/docker-xvfb.sh node packages/extension/out/test/runTest.js')
fi

exec docker run --rm ${platform_args[@]+"${platform_args[@]}"} \
  -v "$root:/work" \
  -v acadus-vscode-node-modules:/work/vscode/node_modules \
  -v acadus-vscode-test-cache:/work/vscode/.vscode-test \
  -e ACADUS_SUITES -e ACADUS_VSCODE_VERSION \
  ${extra_env[@]+"${extra_env[@]}"} \
  -e ACADUS_IN_DOCKER=1 \
  --shm-size=2g \
  "$image" \
  bash -c '[ -f node_modules/.package-lock.json ] || npm ci --no-audit --no-fund; exec "$@"' _ "${inner[@]}"
