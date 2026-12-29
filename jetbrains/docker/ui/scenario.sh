#!/bin/bash
# The UX study walk through the Acadus plugin in PyCharm, driven with xdotool on a 1600x1000 screen.
# Writes /shots/<view>-$SUFFIX.png. Coordinates are those of PyCharm 2025.3 (New UI, Islands theme)
# on that screen; a change to the layout can need new ones (take a `shot` and read it).
#
#   scenario.sh iris     the iris example: tool window tabs, missing acadus-exp, regeneration,
#                        the .tex editor, a stale state, the rewrite review, the PDF, Settings
#   scenario.sh empty    an empty folder: the tool window before setup, Initialize Research Project
#   scenario.sh tikz     the TikZ diagram editor beside its source
#   scenario.sh slides   the slide editor: a deck, an edit, New Presentation
#   scenario.sh docs     the documentation screenshots in docs/images/jetbrains, on a 2160x1302 screen
#                        with the IDE at scale 2 (ui-screenshots.sh sets both): writes /shots/<name>.png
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
  # PyCharm offers a virtual environment, which is cancelled.
  for _ in $(seq 90); do
    if w=$(xdotool search --onlyvisible --name "Creating Virtual Environment" | head -1) && [ -n "$w" ]; then
      xdotool windowactivate --sync "$w"; key Escape; sleep 2; break
    fi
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
  # Find Action, so that the walk does not depend on where the first screen puts its rows.
  key ctrl+shift+a; sleep 3; xdotool type --delay 40 "Initialize Research Project"; sleep 3; key Return; sleep 4; s initialize-dialog
  key Return; sleep 12; s initialized
}

# The documentation screenshots: the iris example after a change to train.py, main.tex next to its PDF on
# the left and the Acadus tool window on the right. Coordinates are screen pixels on the 2160x1302 screen
# (twice the IDE's own). The runner prompt and the onboarding checklist are settled in
# the configuration beforehand, and a stand-in Zotero serves the paper's references.
docs() {
  local out=/shots
  cat > /ide/config/options/acadus.xml <<'XML'
<application>
  <component name="AcadusSettings" />
</application>
XML
  cat > /ide/config/options/acadus-runner.xml <<'XML'
<application>
  <component name="AcadusRunnerDefaults">
    <option name="runner" value="built-in" />
  </component>
</application>
XML
  project iris >/dev/null
  mkdir -p /work/iris/.idea
  cat > /work/iris/.idea/acadus.xml <<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<project version="4">
  <component name="AcadusProjectSettings">
    <option name="manuscriptRoot" value="paper/" />
    <option name="latexPdfSync" value="AUTO" />
    <option name="onboardingDismissed" value="true" />
    <option name="seededFromAppSettings" value="true" />
  </component>
</project>
XML
  zotero /work/iris/paper/references.bib >/tmp/zotero.log 2>&1 &
  ide /work/iris
  wait_for_window "^iris"
  for _ in $(seq 45); do
    if w=$(xdotool search --onlyvisible --name "Creating Virtual Environment" | head -1) && [ -n "$w" ]; then
      xdotool windowactivate --sync "$w"; key Escape; break
    fi
    sleep 2
  done
  sleep 5
  for _ in 1 2 3; do maximize; sleep 2; done
  find_action "Close All Tabs"; sleep 2
  click 40 123 1                                    # the Project tool window, open on a first start
  goto_file main.tex; key Escape; sleep 1
  click 2120 283 3                                  # the Acadus tool window
  # Wider than the default, so the header shows four tabs.
  xdotool mousemove 1375 700 sleep 0.3 mousedown 1 sleep 0.3 mousemove 1300 700 sleep 0.3 mousemove 1110 700 sleep 0.3 mouseup 1; sleep 2
  click 1608 334 75                                 # Regenerate all, then the PDF compiles
  # A realistic state: the training script changed, so its results are stale.
  goto_file train.py; goto_line 24:14; key shift+End; xdotool type 150; key ctrl+s; sleep 5
  xdotool mousemove 415 127 click 2; sleep 2        # close train.py
  goto_file main.tex; click 300 600 0.5; goto_line 95; goto_line 74; sleep 1
  click 687 209 2; click 687 209 2                  # the PDF at 25 percent
  xdotool mousemove 800 700; xdotool click --repeat 15 4; sleep 1
  click 1354 127 2                                  # Overview
  xdotool mousemove 700 1262; sleep 3
  shot overview

  click 1534 127 3                                  # Provenance
  click 1157 202 2                                  # collapse eda, so train shows
  xdotool mousemove 700 1262; sleep 2; shot provenance

  docs_tab Issues; click 1156 202 1; key Right; sleep 1
  xdotool mousemove 700 1262; sleep 2; shot issues

  docs_tab Zotero; click 1295 334 4                 # the Demo collection
  click 1190 127 0.5; key ctrl+shift+apostrophe; sleep 3   # maximize the tool window
  xdotool mousemove 700 1262; sleep 2
  shot zotero-screen; convert "$out/zotero-screen.png" -crop 1938x1130+142+86 +repage "$out/zotero.png"; rm "$out/zotero-screen.png"
  key ctrl+shift+apostrophe; sleep 2

  click 2120 283 2                                  # close the Acadus tool window
  find_action "Open Knowledge Base"; sleep 30
  xdotool mousemove 700 1262; sleep 2; shot knowledge-base
  docs_kb_paper; shot knowledge-base-paper

  find_action "Initialize Research Project"; sleep 5
  w=$(xdotool search --onlyvisible --name "Initialize" | head -1)
  [ -n "$w" ] && shot initialize "$w"
  key Escape; sleep 2
}
# The diagram editor: a paper with one picture, the editor opened beside the source with "Edit TikZ Diagram".
tikz() {
  project tikz >/dev/null
  cat > /ide/config/options/acadus.xml <<'XML'
<application>
  <component name="AcadusSettings" />
</application>
XML
  ide /work/tikz
  wait_for_window "^tikz"; sleep 40
  key Escape; sleep 1
  for _ in 1 2 3; do maximize tikz; sleep 2; done
  goto_file main.tex; goto_line 7; sleep 3; s tikz-source
  find_action "Edit TikZ Diagram"; sleep 15; s tikz-editor
}

# The slide editor: a deck opened beside its source, a title typed in the page and undone, and a deck from a template.
slides() {
  project slides >/dev/null
  cat > /ide/config/options/acadus.xml <<'XML'
<application>
  <component name="AcadusSettings" />
</application>
XML
  ide /work/slides
  wait_for_window "^slides"; sleep 40
  key Escape; sleep 1
  for _ in 1 2 3; do maximize slides; sleep 2; done
  click 697 83 1                                    # What's New
  click 21 81 1                                     # the Project tool window, open on a first start
  goto_file main.tex; goto_line 25; sleep 3; s slides-source
  find_action "Edit Slides"; sleep 20
  click 697 83 1                                    # the source without the PDF
  # A wider page, so that it shows the inspector.
  xdotool mousemove 801 500 sleep 0.3 mousedown 1 sleep 0.3 mousemove 700 500 sleep 0.3 mousemove 560 500 sleep 0.3 mouseup 1; sleep 3
  s slides-editor
  xdotool mousemove 1475 227 click --repeat 3 1; sleep 1; type_slow "Typed in the page"; key Return; sleep 6; s slides-edited
  click 660 124 5; s slides-undone
  find_action "New Presentation"; sleep 8; s slides-new
  key ctrl+a; type_slow "team-talk"; key Return; sleep 25; s slides-from-template
}

# docs_tab NAME: selects the Acadus tab NAME through the header's list of hidden tabs.
docs_tab() { xdotool mousemove 1600 600 sleep 0.5 mousemove 1828 127 sleep 0.7 click 1 sleep 1.5; xdotool type --delay 120 "$1"; key Return; sleep 3; }
# docs_kb_paper: opens the Adam paper in the knowledge base view.
docs_kb_paper() {
  click 250 770 4                                   # Papers
  click 1945 530 3                                  # sorted by title, so Adam comes first
  click 1240 732 5
  xdotool mousemove 700 1262; sleep 2
}

"${1:-iris}"
