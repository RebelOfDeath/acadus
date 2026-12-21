#!/bin/bash
# Runs the plugin in PyCharm inside a Linux container on Xvfb and takes the UX study screenshots, so no
# IDE window opens on this machine. Needs Docker; the first run downloads PyCharm (about 1.2 GB) into
# the image.
#
#   jetbrains/scripts/ui-screenshots.sh [--zip PATH] [--suffix NAME] [--out DIR] [--keep] [SCENARIO...]
#
# SCENARIO is `iris` and/or `empty` (default: both); see jetbrains/docker/ui/scenario.sh. Without --zip the
# plugin is built with `./gradlew buildPlugin` first. Screenshots go to DIR (default notes/ux/jetbrains-shots)
# as <view>-<suffix>.png. --keep leaves the container running for `docker exec -it acadus-jb-ui bash`
# (then `shot NAME` saves the screen to DIR/NAME.png).
set -euo pipefail

here=$(cd "$(dirname "$0")/.." && pwd)
repo=$(cd "$here/.." && pwd)
zip="" suffix="after" out="$repo/notes/ux/jetbrains-shots" keep=0 scenarios=()
while [ $# -gt 0 ]; do
  case $1 in
    --zip) zip=$2; shift 2 ;;
    --suffix) suffix=$2; shift 2 ;;
    --out) out=$2; shift 2 ;;
    --keep) keep=1; shift ;;
    *) scenarios+=("$1"); shift ;;
  esac
done
[ ${#scenarios[@]} -gt 0 ] || scenarios=(iris empty)

if [ -z "$zip" ]; then
  # One Gradle build at a time on this machine: wait for another one to finish.
  while pgrep -f GradleWrapperMain >/dev/null; do echo "waiting for another Gradle build"; sleep 20; done
  (cd "$here" && ./gradlew buildPlugin -q)
  zip=$(ls "$here"/build/distributions/Acadus-*.zip | head -1)
fi
plugin_dir=$(mktemp -d)
cp "$zip" "$plugin_dir/"
mkdir -p "$out"

case $(uname -m) in arm64|aarch64) platform=linux/arm64 ;; *) platform=linux/amd64 ;; esac
docker build --platform "$platform" -f "$here/docker/ui.Dockerfile" -t acadus-jetbrains-ui "$here"

# One container, and so one fresh IDE configuration, per scenario: the setup wizard shows once per
# configuration, and a second project would open next to the first.
start_container() {
  docker rm -f acadus-jb-ui >/dev/null 2>&1 || true
  docker run -d --name acadus-jb-ui --platform "$platform" --memory 6g \
    -v "$plugin_dir:/plugin:ro" -v "$out:/shots" -v "$repo/examples:/src:ro" \
    acadus-jetbrains-ui >/dev/null
  # The entry point starts the display and writes the IDE config; wait for it.
  for _ in $(seq 60); do docker exec acadus-jb-ui test -f /ide/pycharm.vmoptions && break; sleep 1; done
}
trap '[ $keep = 1 ] || docker rm -f acadus-jb-ui >/dev/null 2>&1' EXIT

for scenario in "${scenarios[@]}"; do
  echo "scenario $scenario"
  start_container
  docker exec -e SUFFIX="$suffix" acadus-jb-ui /opt/acadus-ui/scenario.sh "$scenario"
  # Smaller files for the repository: 1200 pixels wide, 8-bit palette PNGs.
  docker exec acadus-jb-ui bash -c 'for f in /shots/*-'"$suffix"'.png; do convert "$f" -resize 1200x -colors 128 "PNG8:$f"; done' || true
done
echo "screenshots in $out"
