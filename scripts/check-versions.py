#!/usr/bin/env python3
"""Check that every Acadus package declares the same version.

All packages share one version and are released together with one tag, `vX.Y.Z`. This script reads the
version from every place that records one and exits 1 when they differ. Standard library only.

    python3 scripts/check-versions.py            print every version, exit 1 when they differ
    python3 scripts/check-versions.py --tag v3.0.0   also require the tag to be `v` plus that version
    python3 scripts/check-versions.py --quiet    print only the shared version (for the release workflow)

Each package changelog must also have a section for the version. Private npm packages that are never
published (`@acadus/core`, `@acadus/webview-ui`, `@acadus/test-fixtures`) keep their own number and are
not checked.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def read(rel: str) -> str:
    return (ROOT / rel).read_text(encoding="utf-8")


def pyproject(rel: str) -> str:
    return tomllib.loads(read(rel))["project"]["version"]


def dunder(rel: str) -> str:
    m = re.search(r'^__version__\s*=\s*"([^"]+)"', read(rel), re.M)
    if not m:
        raise ValueError("no __version__")
    return m.group(1)


def json_version(rel: str) -> str:
    return json.loads(read(rel))["version"]


def lock_entry(name: str) -> str:
    for package in tomllib.loads(read("uv.lock"))["package"]:
        if package["name"] == name:
            return package["version"]
    raise ValueError(f"{name} is not in uv.lock")


def npm_lock(path: str) -> str:
    return json.loads(read("vscode/package-lock.json"))["packages"][path]["version"]


def gradle_properties(rel: str) -> str:
    m = re.search(r"^version\s*=\s*(\S+)", read(rel), re.M)
    if not m:
        raise ValueError("no version line")
    return m.group(1)


def sources() -> list[tuple[str, object]]:
    items: list[tuple[str, object]] = [
        ("kb/pyproject.toml", lambda: pyproject("kb/pyproject.toml")),
        ("kb/src/acadus_kb/__init__.py", lambda: dunder("kb/src/acadus_kb/__init__.py")),
        ("uv.lock (acadus-kb)", lambda: lock_entry("acadus-kb")),
        ("exp/pyproject.toml", lambda: pyproject("exp/pyproject.toml")),
        ("exp/src/acadus_exp/__init__.py", lambda: dunder("exp/src/acadus_exp/__init__.py")),
        ("uv.lock (acadus-exp)", lambda: lock_entry("acadus-exp")),
        ("vscode/package.json", lambda: json_version("vscode/package.json")),
        ("vscode/packages/extension/package.json", lambda: json_version("vscode/packages/extension/package.json")),
        ("vscode/packages/cli/package.json", lambda: json_version("vscode/packages/cli/package.json")),
        # Published as @acadus-io/tikz, with the version of the CLI that loads it.
        ("vscode/packages/tikz-engine/package.json", lambda: json_version("vscode/packages/tikz-engine/package.json")),
        ("vscode/package-lock.json (root)", lambda: npm_lock("")),
        ("vscode/package-lock.json (extension)", lambda: npm_lock("packages/extension")),
        ("vscode/package-lock.json (cli)", lambda: npm_lock("packages/cli")),
        ("vscode/package-lock.json (tikz-engine)", lambda: npm_lock("packages/tikz-engine")),
        ("jetbrains/gradle.properties", lambda: gradle_properties("jetbrains/gradle.properties")),
    ]
    manifests = [*(ROOT / "claude").glob("*/.claude-plugin/plugin.json"), *(ROOT / "codex").glob("*/plugin.json")]
    for manifest in sorted(manifests):
        rel = manifest.relative_to(ROOT).as_posix()
        items.append((rel, lambda rel=rel: json_version(rel)))
    return items


CHANGELOGS = [
    "kb/CHANGELOG.md",
    "exp/CHANGELOG.md",
    "vscode/CHANGELOG.md",
    "jetbrains/CHANGELOG.md",
    "vscode/packages/cli/CHANGELOG.md",
    "CHANGELOG.md",
]


def has_section(rel: str, version: str) -> bool:
    """A level 2 heading for the version: `## 3.0.0 (...)`, `## [3.0.0] - ...` or `## 3.0.0`."""
    pattern = re.compile(r"^## \[?" + re.escape(version) + r"\]?(\s|$)", re.M)
    return bool(pattern.search(read(rel)))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--tag", help="a release tag, which must be v plus the shared version")
    parser.add_argument("--quiet", action="store_true", help="print only the shared version on success")
    args = parser.parse_args(argv)

    found: list[tuple[str, str]] = []
    problems: list[str] = []
    for label, read_version in sources():
        try:
            found.append((label, read_version()))  # type: ignore[operator]
        except (OSError, KeyError, ValueError, json.JSONDecodeError, tomllib.TOMLDecodeError) as e:
            problems.append(f"cannot read the version of {label}: {e!r}")

    versions = sorted({v for _, v in found})
    if len(versions) > 1:
        problems.append("the versions differ: " + ", ".join(versions))
    version = versions[0] if len(versions) == 1 else None

    if version is not None:
        for rel in CHANGELOGS:
            if not has_section(rel, version):
                problems.append(f"{rel} has no section for {version}")
        if args.tag is not None and args.tag != f"v{version}":
            problems.append(f"the tag {args.tag} is not v{version}")

    if problems:
        width = max((len(label) for label, _ in found), default=0)
        for label, v in found:
            print(f"{label.ljust(width)}  {v}", file=sys.stderr)
        for problem in problems:
            print(f"error: {problem}", file=sys.stderr)
        return 1

    if args.quiet:
        print(version)
    else:
        width = max(len(label) for label, _ in found)
        for label, v in found:
            print(f"{label.ljust(width)}  {v}")
        print(f"ok: {len(found)} places, all {version}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
