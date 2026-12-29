#!/usr/bin/env bash
# Runs a command on a virtual display (inside the container of docker-integration.sh). It starts Xvfb itself
# because `xvfb-run` waits forever for Xvfb's start signal when the shell above it ignores SIGUSR1.
set -euo pipefail
display=":${ACADUS_XVFB_DISPLAY:-99}"
rm -f "/tmp/.X${display#:}-lock"
Xvfb "$display" -screen 0 1920x1080x24 -nolisten tcp &
xvfb_pid=$!
# Waits for the end, so that the next run in the same container can have the display.
trap 'kill $xvfb_pid 2>/dev/null; wait $xvfb_pid 2>/dev/null || true' EXIT
export DISPLAY="$display"
for _ in $(seq 1 50); do
  xdpyinfo -display "$display" >/dev/null 2>&1 && break
  [ -e "/tmp/.X11-unix/X${display#:}" ] && break
  sleep 0.1
done
"$@"
