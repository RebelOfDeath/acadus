#!/bin/sh
# usage: prepare.sh <target dir> <mode: full|nocommit|nogit> <scratch dir>
# Makes a temporary copy of the iris-classification example for the implementation probes. Never touches the original.
set -e
target="$1"; mode="$2"; scratch="$3"
rm -rf "$target"
cp -R /Users/roham.koohestani/Desktop/JetBrains/acadus/acadus-plugin/examples/iris-classification "$target"
mkdir -p "$target/.vscode" "$scratch/worktrees"
cat > "$target/.vscode/settings.json" <<EOF
{
  "acadus.knowledgeBase.executablePath": "$scratch/tool/acadus-kb",
  "acadus.implementation.worktreeRoot": "$scratch/worktrees",
  "acadus.latex.pdfSync": "off",
  "acadus.agents.claudeCli.executablePath": "/nonexistent/claude",
  "acadus.agents.codex.executablePath": "/nonexistent/codex"
}
EOF
printf '\nacadus.agents.default-engine = "fake"\n' >> "$target/.acadus/acadus.conf"
printf '\n.acadus/runs/\n.acadus/agent-jobs/\n.acadus/graph.json\n.acadus/latex-state.json\n.vscode/\n' >> "$target/.gitignore"
if [ "$mode" != "nogit" ]; then
  cd "$target"
  git init -q -b main
  git config user.name Tester; git config user.email tester@example.test
  if [ "$mode" = "full" ]; then git add -A; git commit -q -m "Start the project"; fi
fi
