#!/bin/bash
# Makes (or refreshes) the scratch clone of acadus-plugin that runs CrossIdeProjectTest. Never touches acadus-plugin.
# Environment: ACADUS_PLUGIN_DIR (the plugin checkout), ACADUS_CLONE (default /tmp/acadus-plugin-clone),
# PYCHARM_APP (a local PyCharm, default ~/Applications/PyCharm.app).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
plugin="${ACADUS_PLUGIN_DIR:-$here/../../../../../../acadus-plugin}"
[ -d "$plugin/examples/iris-classification" ] || plugin="$HOME/Desktop/JetBrains/acadus/acadus-plugin"
plugin="$(cd "$plugin" && pwd)"
clone="${ACADUS_CLONE:-/tmp/acadus-plugin-clone}"
pycharm="${PYCHARM_APP:-$HOME/Applications/PyCharm.app}"
[ -d "$pycharm/Contents" ] || { echo "No PyCharm at $pycharm (set PYCHARM_APP)" >&2; exit 1; }
[ -d "$clone/.git" ] || git clone -q "$plugin" "$clone"
cd "$clone"
git checkout -q -- build.gradle.kts
sed "s#@PYCHARM_APP@#$pycharm#" "$here/clone-build.patch" | git apply
echo "clone ready at $clone (commit $(git rev-parse --short HEAD)), plugin examples at $plugin"
