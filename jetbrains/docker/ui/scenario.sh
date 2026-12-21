#!/bin/bash
# The UX study walk through the Acadus plugin in PyCharm, driven with xdotool on a 1600x1000 screen.
# Writes /shots/<view>-$SUFFIX.png. Coordinates are those of PyCharm 2025.3 (New UI, Islands theme)
# on that screen; a change to the layout can need new ones (take a `shot` and read it).
#
#   scenario.sh iris     the iris example: wizard, tool window tabs, missing acadus-exp, regeneration,
#                        the .tex editor, a stale state, the rewrite review, the PDF, Settings
#   scenario.sh empty    an empty folder: the tool window before setup, Initialize Research Project
set -u
SUFFIX=${SUFFIX:-after}
s() { shot "$1-$SUFFIX"; }
click() { xdotool mousemove "$1" "$2" sleep 0.3 click 1; sleep "${3:-1}"; }
key() { xdotool key "$@"; }
type_slow() { xdotool type --delay 80 "$1"; }
find_action() { key ctrl+shift+a; sleep 1.5; type_slow "$1"; sleep 2; key Return; }
goto_file() { key ctrl+shift+n; sleep 1.5; type_slow "$1"; sleep 2; key Return; sleep 4; }
goto_line() { key ctrl+g; sleep 1; xdotool type "$1"; key Return; sleep 1; }
# A stripe button is highlighted (blue) while its tool window is open; these read it, so open and close
# are the same however the walk got there.
stripe_open() { import -window root -crop 1x1+"$1"+"$2" txt:- | tail -1 | grep -qiE 'srgb\(([0-9]|[1-9][0-9]),[0-9]+,(2[0-9][0-9])\)'; }
acadus_open() { stripe_open 1574 162 || click 1581 162 2; }
acadus_close() { ! stripe_open 1574 162 || click 1581 162 1; }
notifications_open() { stripe_open 1574 81 || click 1581 81 3; }
# The left stripe marks an open tool window with a lighter grey (about 80 against 58 when closed).
project_close() {
  local red; red=$(import -window root -crop 1x1+14+75 txt:- | tail -1 | sed -E 's/.*srgb\(([0-9]+),.*/\1/')
  [ "${red:-0}" -lt 70 ] || click 21 81 1
}
regenerate() { click 1461 83 "${1:-25}"; }
# click_from_corner NAME DX DY: clicks DX, DY pixels left of and above the bottom right corner of window NAME
# (dialog buttons sit there whatever the dialog's size).
click_from_corner() {
  local w; w=$(xdotool search --onlyvisible --name "$1" | head -1) || return 1
  eval "$(xdotool getwindowgeometry --shell "$w")"
  click $((X + WIDTH - $2)) $((Y + HEIGHT - $3)) "${4:-2}"
}
wait_for_window() { for _ in $(seq 60); do xdotool search --onlyvisible --name "$1" >/dev/null 2>&1 && return 0; sleep 2; done; return 1; }

iris() {
  project iris >/dev/null
  ide /work/iris
  wait_for_window "^iris"
  # Two dialogs come up in an order that varies: PyCharm's offer of a virtual environment (cancelled) and
  # the Acadus setup wizard (photographed, then skipped). The walk goes on once both were handled.
  local venv=0 wizard=0
  for _ in $(seq 90); do
    if [ $venv = 0 ] && w=$(xdotool search --onlyvisible --name "Creating Virtual Environment" | head -1) && [ -n "$w" ]; then
      xdotool windowactivate --sync "$w"; key Escape; venv=1; sleep 2
    fi
    if [ $wizard = 0 ] && xdotool search --onlyvisible --name "Welcome to Acadus" >/dev/null 2>&1; then
      sleep 2; s wizard-welcome
      click_from_corner "Welcome to Acadus" 52 28; s wizard-defaults
      w=$(xdotool search --onlyvisible --name "Welcome to Acadus" | head -1); xdotool windowactivate --sync "$w"; key Escape; wizard=1; sleep 2
    fi
    [ $venv = 1 ] && [ $wizard = 1 ] && break
    sleep 2
  done
  for _ in 1 2 3; do maximize; sleep 2; done
  acadus_open
  # Wider than the default, so every tab of the header is on screen.
  xdotool mousemove 1036 500 sleep 0.3 mousedown 1 sleep 0.3 mousemove 900 500 sleep 0.3 mousemove 820 500 sleep 0.3 mouseup 1; sleep 2
  click 938 83 2; s overview-first
  click 1028 83 2; s provenance
  click 1124 83 2; s issues
  click 1199 83 2; s runs-empty
  click 1277 83 3; s experiments-missing-exp
  click 1361 83 3; s zotero

  regenerate 8; s regenerate-missing-exp
  click 1277 83 3                                   # Experiments: its "Use the built-in runner" link
  s experiments-missing-exp-card
  xdotool search --onlyvisible --name "^iris" >/dev/null
  click 1064 211 3; s builtin-runner
  regenerate 30; s regenerate-done
  notifications_open; s notifications

  acadus_open; acadus_close; project_close          # the editor gets the width
  goto_file main.tex; s tex-editor
  click 400 500 0.5; goto_line 60; goto_line 44; sleep 2; s tex-values
  xdotool mousemove 300 599; sleep 0.5; xdotool mousemove 302 600; sleep 4; s tex-hover

  goto_file train.py; goto_line 24:14; key shift+End; xdotool type 150; key ctrl+s; sleep 5
  acadus_open; click 938 83 2; s overview-stale
  click 1124 83 2; s issues-stale
  click 838 120 1; key Right; sleep 1; s issues-stale-expanded
  acadus_close; click 447 83 4; s tex-stale
  xdotool mousemove 330 729; sleep 0.5; xdotool mousemove 332 731; sleep 4; s tex-stale-hover
  xdotool mousemove 82 862; sleep 0.5; xdotool mousemove 83 863; sleep 3; s tex-gutter-hover

  click 600 300 0.5; acadus_open
  regenerate 25
  if wait_for_window "Proposed Prose Rewrite"; then
    sleep 2; s rewrite
    key Return; sleep 4; s rewrite-2                 # Approve the first
    while xdotool search --onlyvisible --name "Proposed Prose Rewrite" >/dev/null; do key Escape; sleep 3; done
  fi
  sleep 4; s after-rewrites
  notifications_open; s notifications-after-rewrites
  acadus_open; acadus_close
  click 447 83 3; click 1509 125 35; s pdf-compiled
  find_action "Open Acadus Settings"; sleep 5
  w=$(xdotool search --onlyvisible --name "^Settings$" | head -1); xdotool windowmove "$w" 0 0 windowsize "$w" 1600 978; sleep 2
  s settings
  for i in 1 2 3 4; do xdotool mousemove 1100 600; xdotool click --repeat 10 5; sleep 1; s "settings-$i"; done
  key Escape; sleep 2
}

empty() {
  project empty >/dev/null
  ide /work/empty
  wait_for_window "^empty"; sleep 40
  key Escape; sleep 1
  for _ in 1 2 3; do maximize empty; sleep 3; done
  acadus_open; sleep 3; s empty-overview
  click 1148 226 4; s initialize-dialog
  key Return; sleep 12; s initialized
}

"${1:-iris}"
