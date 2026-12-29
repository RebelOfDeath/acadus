#!/usr/bin/env python3
"""Copy the slide templates of the VS Code core to the JetBrains plugin.

The source is `vscode/packages/core/resources/slide-templates/<id>/`. The copy has `files.json`, the files of each
template, because a jar cannot be listed. Standard library only.

    python3 scripts/sync-slide-templates.py           write the copy and the list
    python3 scripts/sync-slide-templates.py --check   exit 1 when they differ from what this script writes
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "vscode" / "packages" / "core" / "resources" / "slide-templates"
TARGET = ROOT / "jetbrains" / "src" / "main" / "resources" / "slide-templates"


def files_of(template: Path) -> list[str]:
    """The files of a template, relative to its folder, sorted."""
    found = [p.relative_to(template) for p in template.rglob("*") if p.is_file()]
    return sorted(p.as_posix() for p in found if not any(part.startswith(".") for part in p.parts))


def outputs() -> dict[Path, bytes]:
    """Every file this script owns, with the content it should have."""
    listed = {p.name: files_of(p) for p in sorted(SOURCE.iterdir()) if (p / "main.tex").is_file()}
    result = {TARGET / "files.json": (json.dumps(listed, indent=2) + "\n").encode()}
    for template, names in listed.items():
        for name in names:
            result[TARGET / template / name] = (SOURCE / template / name).read_bytes()
    return result


def extra(wanted: dict[Path, bytes]) -> list[Path]:
    """Files in the copy that the source no longer has."""
    return [path for path in TARGET.rglob("*") if path.is_file() and path not in wanted]


def main() -> int:
    parser = argparse.ArgumentParser(description="Copy the slide templates to the JetBrains plugin.")
    parser.add_argument("--check", action="store_true", help="change nothing, exit 1 when a file is out of date")
    check = parser.parse_args().check
    wanted = outputs()
    stale = [path for path, data in wanted.items() if not path.is_file() or path.read_bytes() != data]
    gone = extra(wanted)
    if check:
        for path in stale + gone:
            print(f"out of date: {path.relative_to(ROOT)}", file=sys.stderr)
        if stale or gone:
            print("run: python3 scripts/sync-slide-templates.py", file=sys.stderr)
            return 1
        return 0
    for path in stale:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(wanted[path])
    for path in gone:
        path.unlink()
    print(f"wrote {len(stale)} files, removed {len(gone)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
