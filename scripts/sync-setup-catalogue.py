#!/usr/bin/env python3
"""Copy the list of Acadus features to every surface that shows it.

The list is `jetbrains/src/main/resources/setup/features.json`. The JetBrains plugin reads that file. This
script copies it to the VS Code core (which the extension and the `acadus` command line share) and writes the
table in the Claude Code command `/acadus:setup`. `scripts/sync-codex-plugins.py` then makes the Codex skill
from that command. Standard library only.

    python3 scripts/sync-setup-catalogue.py           write the copy and the table
    python3 scripts/sync-setup-catalogue.py --check   exit 1 when they differ from what this script writes
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "jetbrains" / "src" / "main" / "resources" / "setup" / "features.json"
COPY = ROOT / "vscode" / "packages" / "core" / "resources" / "setup" / "features.json"
COMMAND = ROOT / "claude" / "acadus" / "commands" / "setup.md"
BEGIN = "<!-- features: written by scripts/sync-setup-catalogue.py -->"
END = "<!-- /features -->"


def table(catalogue: dict) -> str:
    """The Markdown table of the features, in the order of the catalogue."""
    rows = ["| Name | What the person gets | What you do |", "| --- | --- | --- |"]
    for feature in catalogue["features"]:
        rows.append(f"| `{feature['id']}` | {feature['title']} | {feature['agent']} |")
    return "\n".join(rows)


def with_table(text: str, catalogue: dict) -> str:
    """`text` with the part between the markers replaced by the table."""
    if text.count(BEGIN) != 1 or text.count(END) != 1:
        raise SystemExit(f"{COMMAND.relative_to(ROOT)} needs one '{BEGIN}' and one '{END}' line")
    before, rest = text.split(BEGIN)
    _, after = rest.split(END)
    return f"{before}{BEGIN}\n\n{table(catalogue)}\n\n{END}{after}"


def outputs() -> dict[Path, str]:
    """Every file this script owns, with the text it should have."""
    source = SOURCE.read_text(encoding="utf-8")
    catalogue = json.loads(source)
    return {COPY: source, COMMAND: with_table(COMMAND.read_text(encoding="utf-8"), catalogue)}


def main() -> int:
    parser = argparse.ArgumentParser(description="Copy the list of Acadus features to every surface.")
    parser.add_argument("--check", action="store_true", help="change nothing, exit 1 when a file is out of date")
    check = parser.parse_args().check
    stale = [
        (path, text)
        for path, text in outputs().items()
        if not path.is_file() or path.read_text(encoding="utf-8") != text
    ]
    for path, text in stale:
        if check:
            print(f"out of date: {path.relative_to(ROOT)}", file=sys.stderr)
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")
            print(f"wrote {path.relative_to(ROOT)}")
    if check and stale:
        print("run: python3 scripts/sync-setup-catalogue.py", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
