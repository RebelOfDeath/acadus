#!/usr/bin/env bash
# Self-test for gradle-retry-resolution.sh using a fake ./gradlew in a temp directory.
set -u
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
cp "$here/gradle-retry-resolution.sh" "$tmp/"

# The fake gradlew counts invocations in ./count; "--stop" is not counted. FAKE_MODE selects behavior.
cat > "$tmp/gradlew" <<'FAKE'
#!/usr/bin/env bash
[ "$1" = "--stop" ] && exit 0
n=$(cat count 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > count
flake() { echo "> Could not resolve all dependencies for configuration ':intellijPlatformTestClasspath'."; echo "   > java.nio.file.ClosedFileSystemException (no error message)"; }
case "$FAKE_MODE" in
  once)       if [ "$n" -eq 1 ]; then flake; exit 1; fi; echo "BUILD SUCCESSFUL"; exit 0 ;;
  always)     flake; exit 7 ;;
  other)      echo "Compilation error"; exit 3 ;;
  after-test) echo "> Task :test"; flake; exit 5 ;;
esac
FAKE
chmod +x "$tmp/gradlew"

failures=0
check() { # name mode expected_exit expected_runs
  rm -f "$tmp/count"
  (cd "$tmp" && FAKE_MODE="$2" ./gradle-retry-resolution.sh check >/dev/null 2>&1)
  local code=$? runs; runs=$(cat "$tmp/count" 2>/dev/null || echo 0)
  if [ "$code" -eq "$3" ] && [ "$runs" -eq "$4" ]; then echo "PASS $1 (exit $code, $runs runs)"
  else echo "FAIL $1: exit $code (want $3), runs $runs (want $4)"; failures=$((failures + 1)); fi
}
check "flake once, then success"        once       0 2
check "flake every time"                always     7 3
check "other failure is not retried"    other      3 1
check "flake after a test task started" after-test 5 1
exit "$failures"
