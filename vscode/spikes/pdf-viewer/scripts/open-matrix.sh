#!/bin/bash
# Cold open time of three PDFs, three launches each. Prints open-done ms and the webview-side breakdown.
cd "$(dirname "$0")/.."
for doc in "iris /tmp/f4spike/iris/paper/main.pdf /tmp/f4spike/iris" "long /tmp/f4spike/long2/main.pdf /tmp/f4spike/long2" "book /tmp/f4spike/big/book.pdf /tmp/f4spike/big"; do
  read -r name pdf folder <<<"$doc"
  for i in 1 2 3; do
    cat > ".bench/open-$name.json" <<JSON
{"steps":[{"op":"marker","name":"baseline"},{"op":"open","pdf":"$pdf","mode":"editor","name":"$name"},{"op":"sleep","ms":1500},{"op":"marker","name":"opened"}]}
JSON
    node scripts/run-vscode.mjs --scenario ".bench/open-$name.json" --theme dark --retain 0 --out ".bench/open-$name-$i" --folder "$folder" --timeout 90 >/dev/null
    node -e '
const ev=require("fs").readFileSync(process.argv[1]+"/events.jsonl","utf8").split("\n").filter(Boolean).map(JSON.parse);
const done=ev.find(e=>e.kind==="open-done"), begin=ev.find(e=>e.kind==="open-begin"), html=ev.find(e=>e.kind==="session-html-set"), l=ev.find(e=>e.kind==="webview-loaded");
const t=l.times;
console.log(process.argv[2], JSON.stringify({openMs:done.ms, toHtml:html.t-begin.t, htmlToScript:t.scriptStart-html.t, scriptToFetchStart:t.loadStart-t.scriptStart, fetchMs:t.fetchDone-t.loadStart, docMs:t.docReady-t.fetchDone, firstRenderMs:t.firstPaint-t.docReady, pages:l.pages}))' ".bench/open-$name-$i" "$name#$i"
  done
done
