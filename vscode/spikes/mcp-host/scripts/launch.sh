#!/bin/zsh
# usage: launch.sh <scratch-root> <workspace-name> [extra env assignments via the environment]
# Starts a VS Code window with the spike extension. Everything lives under <scratch-root>.
set -eu
ROOT=$1; NAME=$2
EXT=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$ROOT/out" "$ROOT/ws/$NAME" "$ROOT/ud/User" "$ROOT/ext"
# A custom (in-page) dialog style lets the test click the confirmation modal through the DevTools protocol.
[ -f "$ROOT/ud/User/settings.json" ] || printf '{"window.dialogStyle":"custom","window.restoreWindows":"none","telemetry.telemetryLevel":"off","update.mode":"none","security.workspace.trust.enabled":false}\n' > "$ROOT/ud/User/settings.json"
[ -f "$ROOT/ws/$NAME/hello.py" ] || printf 'import sys\nprint("hello from %s")\n' "$NAME" > "$ROOT/ws/$NAME/hello.py"
export ACADUS_SPIKE_OUT="$ROOT/out"
# USE_VSIX=1 installs the packaged extension instead of loading it as a development extension. Windows opened
# with the same --extensionDevelopmentPath reuse one window, so two windows need the installed extension.
if [ "${USE_VSIX:-}" = 1 ]; then
  [ -d "$ROOT/ext/acadus-spike.acadus-spike-mcp-host-0.0.1" ] || code --user-data-dir="$ROOT/ud" --extensions-dir="$ROOT/ext" --install-extension "$EXT/acadus-spike.vsix" > "$ROOT/install.log" 2>&1
  DEV=""
else
  DEV="--extensionDevelopmentPath=$EXT"
fi
code $DEV --user-data-dir="$ROOT/ud" --extensions-dir="$ROOT/ext" \
  ${=CODE_ARGS:-} --new-window --disable-workspace-trust --skip-welcome --skip-release-notes \
  "$ROOT/ws/$NAME" "$ROOT/ws/$NAME/hello.py" > "$ROOT/launch-$NAME.log" 2>&1 &
echo started
