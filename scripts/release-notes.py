#!/usr/bin/env python3
"""Print the release notes of one version: its section of every changelog.

    python3 scripts/release-notes.py 3.0.0 > notes.md

Standard library only. Exits 1 when the repository changelog has no section for the version.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

CHANGELOGS = [
    ("Acadus", "CHANGELOG.md"),
    ("acadus-kb", "kb/CHANGELOG.md"),
    ("acadus-exp", "exp/CHANGELOG.md"),
    ("VS Code extension", "vscode/CHANGELOG.md"),
    ("JetBrains plugin", "jetbrains/CHANGELOG.md"),
    ("@acadus-io/cli (npm)", "vscode/packages/cli/CHANGELOG.md"),
]


def section(text: str, version: str) -> str | None:
    """The body under the `## ` heading of the version, up to the next `## ` heading."""
    start = re.search(r"^## \[?" + re.escape(version) + r"\]?(\s|$).*\n", text, re.M)
    if not start:
        return None
    rest = text[start.end():]
    end = re.search(r"^## ", rest, re.M)
    return (rest[: end.start()] if end else rest).strip()


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print(__doc__, file=sys.stderr)
        return 2
    version = argv[1].removeprefix("v")
    parts: list[str] = []
    for title, rel in CHANGELOGS:
        body = section((ROOT / rel).read_text(encoding="utf-8"), version)
        if body is None:
            print(f"error: {rel} has no section for {version}", file=sys.stderr)
            return 1
        parts.append(f"## {title}\n\n{body}\n")
    print("\n".join(parts))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
