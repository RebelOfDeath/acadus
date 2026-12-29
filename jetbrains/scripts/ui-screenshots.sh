#!/bin/bash
# Runs the plugin in PyCharm inside a Linux container on Xvfb and takes screenshots, so no
# IDE window opens on this machine. Needs Docker; the first run downloads PyCharm (about 1.2 GB) into
# the image.
#
#   jetbrains/scripts/ui-screenshots.sh [--zip PATH] [--suffix NAME] [--out DIR] [--keep]
#                                       [--screen WxH] [--scale N] [--full] [SCENARIO...]
#
# SCENARIO is `iris`, `empty`, `tikz`, `slides` or `docs` (default: iris and empty); see jetbrains/docker/ui/scenario.sh.
# Without --zip the plugin is built with `./gradlew buildPlugin` first. Screenshots go to DIR (default
# jetbrains/build/ui-screenshots) as <view>-<suffix>.png. --keep leaves the container running for
# `docker exec -it acadus-jb-ui bash` (then `shot NAME` saves the screen to DIR/NAME.png).
# --screen sets the Xvfb screen (default 1600x1000) and --scale the IDE's scale factor. --full keeps the
# screenshots as taken; by default they are shrunk to 1200 pixels wide with a 128 colour palette.
# The documentation screenshots in docs/images/jetbrains come from the `docs` walk, which sets its own
# screen and scale:
#
#   jetbrains/scripts/ui-screenshots.sh --zip jetbrains/build/distributions/Acadus-*.zip --out /tmp/shots docs
set -euo pipefail

here=$(cd "$(dirname "$0")/.." && pwd)
repo=$(cd "$here/.." && pwd)
zip="" suffix="after" out="$repo/jetbrains/build/ui-screenshots" keep=0 full=0 screen="" scale="" scenarios=()
while [ $# -gt 0 ]; do
  case $1 in
    --zip) zip=$2; shift 2 ;;
    --suffix) suffix=$2; shift 2 ;;
    --out) out=$2; shift 2 ;;
    --keep) keep=1; shift ;;
    --full) full=1; shift ;;
    --screen) screen=$2; shift 2 ;;
    --scale) scale=$2; shift 2 ;;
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
# acadus-kb for the knowledge base tab: the committed package and the agent skill its build reads.
kb_dir=$(mktemp -d)
git -C "$repo" archive HEAD kb claude/acadus-kb/skills | tar -x -C "$kb_dir"
mv "$kb_dir/claude/acadus-kb/skills" "$kb_dir/kb/skills"
docker build --platform "$platform" -f "$here/docker/ui.Dockerfile" --build-context kb="$kb_dir/kb" \
  -t acadus-jetbrains-ui "$here"
rm -rf "$kb_dir"

# One container, and so one fresh IDE configuration, per scenario: the first start differs from later
# ones, and a second project would open next to the first. The docs walk photographs the IDE
# at twice the size on a screen of 2160 by 1302 pixels.
start_container() {
  local scr=$screen scl=$scale docs=0
  if [ "$1" = docs ]; then scr=${scr:-2160x1302x24}; scl=${scl:-2}; docs=1; fi
  docker rm -f acadus-jb-ui >/dev/null 2>&1 || true
  # The embedded browser keeps its pictures in /dev/shm. With the 64 MB that Docker gives, a second editor stays blank.
  docker run -d --name acadus-jb-ui --platform "$platform" --memory 6g --shm-size 1g \
    -e SCREEN="${scr:-1600x1000x24}" -e SCALE="$scl" -e DOCS=$docs \
    -v "$plugin_dir:/plugin:ro" -v "$out:/shots" -v "$repo/examples:/src:ro" \
    acadus-jetbrains-ui >/dev/null
  # The entry point starts the display and writes the IDE config; wait for it.
  for _ in $(seq 60); do docker exec acadus-jb-ui test -f /ide/pycharm.vmoptions && break; sleep 1; done
}
trap '[ $keep = 1 ] || docker rm -f acadus-jb-ui >/dev/null 2>&1' EXIT

for scenario in "${scenarios[@]}"; do
  echo "scenario $scenario"
  start_container "$scenario"
  docker exec -e SUFFIX="$suffix" acadus-jb-ui /opt/acadus-ui/scenario.sh "$scenario"
  { [ $full = 1 ] || [ "$scenario" = docs ]; } && continue
  # Smaller files for the notes: 1200 pixels wide, 8-bit palette PNGs.
  docker exec acadus-jb-ui bash -c 'for f in /shots/*-'"$suffix"'.png; do convert "$f" -resize 1200x -colors 128 "PNG8:$f"; done' || true
done
echo "screenshots in $out"
