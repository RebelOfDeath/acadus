#!/bin/bash
# Runs CrossIdeProjectTest in the scratch clone. Usage: run-kotlin.sh prepare|check <out-dir> [project-dir]
#   prepare: writes <out-dir>/project (the regenerated project) and <out-dir>/kotlin-prepare-report.json
#   check:   reads [project-dir] (default <out-dir>/project; use <out-dir>/project-after-ts for the project the TypeScript
#            test wrote), writes kotlin-check-report.json next to it
# Environment: ACADUS_CLONE, ACADUS_PLUGIN_DIR, ACADUS_CROSSIDE_PYTHON (the project SDK; default python3 on PATH).
set -euo pipefail
mode="${1:?mode: prepare or check}"
out="${2:?output directory}"
here="$(cd "$(dirname "$0")" && pwd)"
clone="${ACADUS_CLONE:-/tmp/acadus-plugin-clone}"
plugin="${ACADUS_PLUGIN_DIR:-$here/../../../../../../acadus-plugin}"
[ -d "$plugin/examples/iris-classification" ] || plugin="$HOME/Desktop/JetBrains/acadus/acadus-plugin"
plugin="$(cd "$plugin" && pwd)"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
mkdir -p "$clone/src/test/kotlin/com/jetbrains/acadus/crosside"
cp "$here/CrossIdeProjectTest.kt" "$clone/src/test/kotlin/com/jetbrains/acadus/crosside/"
cd "$clone"
# cleanTest and --no-build-cache: the result depends on environment variables and the project directory, which Gradle does not track.
ACADUS_CROSSIDE_MODE="$mode" \
ACADUS_CROSSIDE_PROJECT="${3:-$out/project}" \
ACADUS_CROSSIDE_EXAMPLE="$plugin/examples/iris-classification" \
  ./gradlew cleanTest test --tests 'com.jetbrains.acadus.crosside.CrossIdeProjectTest' --no-build-cache -i > "$out/gradle-$mode.log" 2>&1 \
  && echo "Kotlin $mode run passed (log: $out/gradle-$mode.log)" \
  || { echo "Kotlin $mode run FAILED (log: $out/gradle-$mode.log)"; grep -n "CrossIdeProjectTest > .* FAILED" -A12 "$out/gradle-$mode.log" | head -40; exit 1; }
grep "CROSSIDE" "$out/gradle-$mode.log" || true
