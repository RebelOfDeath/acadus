#!/bin/bash
# Makes (or refreshes) a scratch copy of the jetbrains/ package that runs CrossIdeProjectTest. Never touches jetbrains/.
# Environment: ACADUS_CLONE (default /tmp/acadus-plugin-clone), PYCHARM_APP (a local PyCharm, default ~/Applications/PyCharm.app).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
plugin="$repo/jetbrains"
clone="${ACADUS_CLONE:-/tmp/acadus-plugin-clone}"
pycharm="${PYCHARM_APP:-$HOME/Applications/PyCharm.app}"
[ -d "$pycharm/Contents" ] || { echo "No PyCharm at $pycharm (set PYCHARM_APP)" >&2; exit 1; }
[ -d "$repo/examples/iris-classification" ] || { echo "No examples/iris-classification in $repo" >&2; exit 1; }
mkdir -p "$clone"
rsync -a --delete --exclude .git --exclude build --exclude .gradle --exclude .intellijPlatform "$plugin/" "$clone/"
cd "$clone"
sed "s#@PYCHARM_APP@#$pycharm#" "$here/clone-build.patch" | git apply
echo "clone ready at $clone, plugin examples at $repo/examples"
