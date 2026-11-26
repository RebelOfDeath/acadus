#!/bin/bash
# The whole cross-IDE check: the PyCharm plugin regenerates the iris example, the TypeScript core opens it and
# regenerates a producer, and the plugin checks what the TypeScript core wrote. Usage: run-all.sh [out-dir]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
out="${1:-/tmp/crosside-out}"
rm -rf "$out"
"$here/prepare-clone.sh"
"$here/run-kotlin.sh" prepare "$out"
cd "$repo"
ACADUS_CROSSIDE_PROJECT="$out/project" npx vitest run --config vitest.tools.config.mjs crossIde CrossIde
"$here/run-kotlin.sh" check "$out" "$out/project-after-ts"
echo "Cross-IDE check passed. Reports: $out/kotlin-prepare-report.json, $out/kotlin-check-report.json"
