#!/bin/bash
# Memory and restore time of a hidden viewer: retain without trim, retain with a 30 s trim, no retain (getState/setState).
cd "$(dirname "$0")/.."
for cfg in "1 0 retain" "1 30000 retain-trim" "0 0 getstate"; do
  read -r retain trim name <<<"$cfg"
  node scripts/run-vscode.mjs --scenario scripts/scenarios/hide-show.json --theme dark --retain "$retain" --trim "$trim" \
    --out ".bench/hide-$name" --folder /tmp/f4spike/long2 --timeout 150 | cut -c1-60
  echo "== $name"; node scripts/summarize-samples.mjs ".bench/hide-$name" | tr -d '\n'; echo
  grep -E '"kind":"(shown-done|webview-error|scenario-error)"' ".bench/hide-$name/events.jsonl" | cut -c1-300
done
