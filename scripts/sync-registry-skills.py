#!/usr/bin/env python3
"""Copy the skills of the Claude Code plugin that the Skill Registry offers to both editors.

The source of a skill is `claude/acadus/skills/<id>/`. The JetBrains plugin and the VS Code core each bundle a
copy, with `files.json`, the list of the files that an install writes into a project. `latex-advice` is written
in the JetBrains resources and only listed here. Standard library only.

    python3 scripts/sync-registry-skills.py           write the copies and the lists
    python3 scripts/sync-registry-skills.py --check   exit 1 when they differ from what this script writes
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "claude" / "acadus" / "skills"
TARGETS = [
    ROOT / "jetbrains" / "src" / "main" / "resources" / "skills",
    ROOT / "vscode" / "packages" / "core" / "resources" / "skills",
]
# The registry entries that come from the plugin, by id. The entries themselves are in `SkillRegistry.kt` and
# `SkillRegistry.ts`.
SKILLS = ["figure-options", "tikz-diagrams", "slides", "plain-writing", "style-counts", "citations"]
# Files of the skills that are not copied: only SKILL.md goes into a project.
OWN = {"latex-advice": ["SKILL.md"]}


def files_of(skill: str) -> list[str]:
    """The files of a skill of the plugin, relative to its folder, sorted."""
    folder = SOURCE / skill
    found = [p.relative_to(folder) for p in folder.rglob("*") if p.is_file()]
    return sorted(
        p.as_posix() for p in found if not any(part.startswith(".") or part == "__pycache__" for part in p.parts)
    )


def outputs() -> dict[Path, bytes]:
    """Every file this script owns, with the content it should have."""
    listed = {**OWN, **{skill: files_of(skill) for skill in SKILLS}}
    result: dict[Path, bytes] = {}
    for target in TARGETS:
        result[target / "files.json"] = (json.dumps(listed, indent=2) + "\n").encode()
        for skill in SKILLS:
            for name in listed[skill]:
                result[target / skill / name] = (SOURCE / skill / name).read_bytes()
    return result


def extra(wanted: dict[Path, bytes]) -> list[Path]:
    """Files in the copies that the source no longer has."""
    return [
        path
        for target in TARGETS
        for skill in SKILLS
        for path in (target / skill).rglob("*")
        if path.is_file() and path not in wanted
    ]


def main() -> int:
    parser = argparse.ArgumentParser(description="Copy the skills of the Skill Registry to both editors.")
    parser.add_argument("--check", action="store_true", help="change nothing, exit 1 when a file is out of date")
    check = parser.parse_args().check
    wanted = outputs()
    stale = [path for path, data in wanted.items() if not path.is_file() or path.read_bytes() != data]
    gone = extra(wanted)
    if check:
        for path in stale + gone:
            print(f"out of date: {path.relative_to(ROOT)}", file=sys.stderr)
        if stale or gone:
            print("run: python3 scripts/sync-registry-skills.py", file=sys.stderr)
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
