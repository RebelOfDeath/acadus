#!/bin/sh
# Builds fixtures/long into a temp dir and prints the PDF path. Usage: make-long-pdf.sh [outdir]
set -e
here=$(cd "$(dirname "$0")/.." && pwd)
out=${1:-$(mktemp -d)}
mkdir -p "$out"
cp -R "$here/fixtures/long/." "$out/"
cd "$out"
latexmk -pdf -interaction=nonstopmode -synctex=1 main.tex >latexmk.log 2>&1
echo "$out/main.pdf"
