#!/usr/bin/env bash
# Run ./gradlew with the given arguments and retry, in a fresh Gradle daemon, only when the build
# died while resolving dependencies with java.nio.file.ClosedFileSystemException.
#
# Why: the IntelliJ Platform Gradle Plugin parses the bundled plugin descriptors of the IDE through
# a size-capped cache of jar file systems (intellij-plugin-structure). A file system can be closed
# by cache eviction while another thread still reads from it, which surfaces as
#   Could not resolve all dependencies for configuration ':intellijPlatformTestClasspath'.
#   > java.nio.file.ClosedFileSystemException (no error message)
# The failure is independent of the Gradle cache state and a plain rerun passes. Upstream:
# https://github.com/JetBrains/intellij-platform-gradle-plugin/issues/2192 (also YouTrack MP-8217).
# Remove this script once an IntelliJ Platform Gradle Plugin release fixes that issue.
#
# Tests are never retried: a retry happens only if the failure text matches AND no test or check
# task had started, which holds because the flake hits while the task graph is being built.
set -uo pipefail

max_attempts=3
log="$(mktemp)"
trap 'rm -f "$log"' EXIT

for attempt in $(seq 1 "$max_attempts"); do
  ./gradlew "$@" 2>&1 | tee "$log"
  status=${PIPESTATUS[0]}
  [ "$status" -eq 0 ] && exit 0

  if grep -q 'Could not resolve all dependencies' "$log" \
     && grep -q 'ClosedFileSystemException' "$log" \
     && ! grep -qE '> Task :(test|check|integrationTest|agentIntegrationTest|expIntegrationTest)( |$)' "$log" \
     && [ "$attempt" -lt "$max_attempts" ]; then
    echo "::warning::Dependency resolution hit the known ClosedFileSystemException flake (attempt $attempt of $max_attempts); retrying in a fresh daemon."
    ./gradlew --stop
    continue
  fi
  exit "$status"
done
