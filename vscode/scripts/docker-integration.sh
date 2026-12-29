#!/usr/bin/env bash
# Runs the extension integration tests, or another command, in a Linux container under Xvfb, so no window
# opens on this machine. See "Integration tests in Docker" in DEVELOPMENT.md.
#
#   npm run test:integration:docker                       all suites
#   ACADUS_SUITES=active,compile npm run test:integration:docker
#   npm run test:integration:docker -- <command>          for example: bash, or node ...screenshots/run.mjs
#
# The container keeps its own node_modules and downloaded VS Code in Docker volumes, so the macOS binaries in
# the host's node_modules are never touched. node_modules are installed again when package-lock.json differs
# from the one they were installed from. ACADUS_DOCKER_MODULES_VOLUME names another volume for them. Files the tests write into the repository (builds, screenshots)
# land on the host.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
root="$(cd "$here/.." && pwd)"
image="${ACADUS_DOCKER_IMAGE:-acadus-vscode-integration}"
modules_volume="${ACADUS_DOCKER_MODULES_VOLUME:-acadus-vscode-node-modules}"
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
  # The later runs drive the diagram editor and the slide editor with real keys and reload their windows, which a
  # suite inside the window cannot do. Each is left out when ACADUS_SUITES names suites without its own.
  inner=(bash -c 'npm run build && { scripts/docker-xvfb.sh node packages/extension/out/test/runTest.js; result=$?
    for editor in tikz slides; do
      case ",${ACADUS_SUITES:-$editor}," in *,$editor,*)
        VSCODE_BIN=/work/vscode/scripts/docker-code.sh scripts/docker-xvfb.sh node packages/extension/test/$editor/window-e2e.mjs || result=1 ;;
      esac
    done
    exit $result; }')
fi

exec docker run --rm ${platform_args[@]+"${platform_args[@]}"} \
  -v "$root:/work" \
  -v "$modules_volume:/work/vscode/node_modules" \
  -v acadus-vscode-test-cache:/work/vscode/.vscode-test \
  -e ACADUS_SUITES -e ACADUS_VSCODE_VERSION \
  ${extra_env[@]+"${extra_env[@]}"} \
  -e ACADUS_IN_DOCKER=1 \
  --shm-size=2g \
  "$image" \
  bash -c 'lock="$(sha256sum package-lock.json)"
    if [ "$(cat node_modules/.acadus-lock 2>/dev/null)" != "$lock" ]; then
      npm ci --no-audit --no-fund && printf "%s\n" "$lock" >node_modules/.acadus-lock || exit 1
    fi
    exec "$@"' _ "${inner[@]}"
