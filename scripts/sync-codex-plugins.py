#!/usr/bin/env python3
"""Build the Codex plugins in codex/ from the Claude Code plugins in claude/.

The skills, the commands and the MCP launcher are written once, in claude/. This script copies them into the
Codex plugin layout (Agent Plugins 1.0.0, https://agent-plugins.org) with a short list of reviewed
substitutions where Codex differs, turns each command into a skill, and writes each plugin's `plugin.json`,
`mcp.json` and the marketplace `.agents/plugins/marketplace.json`. Standard library only.

    python3 scripts/sync-codex-plugins.py           write codex/ and the marketplace
    python3 scripts/sync-codex-plugins.py --check   exit 1 when they differ from what this script writes

Every substitution must match its source text. When a Claude skill changes so that one no longer matches,
the script stops and names it, so the Codex text is reviewed again. Hand-written files (README.md) are left
alone.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CLAUDE = ROOT / "claude"
CODEX = ROOT / "codex"
MARKETPLACE = ROOT / ".agents" / "plugins" / "marketplace.json"

PLUGIN_SCHEMA = "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json"
MCP_SCHEMA = "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json"
BRAND = "#f2431b"
ICON = "./assets/icon.png"

# Paths inside a plugin folder that this script owns. Anything else there (README.md) is hand-written.
GENERATED = ("plugin.json", "mcp.json", "skills", "bin", "assets")

PROJECT_PATH = (
    "In Codex, pass `projectPath`, the absolute path of the folder you work in, on every `acadus_*` call. The "
    "plugin's server starts in the plugin's own folder and does not know the project."
)

KB_SETUP = """\
## Setup in Codex

The Codex plugin carries this skill only. A plugin cannot tell a server which knowledge base to open, so the
person registers the server once, with the folder that holds `acadus-kb.toml`:

```sh
codex mcp add acadus-kb -- acadus-kb --kb /path/to/knowledge-base serve mcp
```

If the tools below are missing, show the person that command and stop. They take effect in a new session.
"""

EXP_SETUP = """\
## Setup in Codex

The Codex plugin carries this skill only. A plugin's server starts in the plugin's own folder, so the person
registers the server once. It then serves the folder Codex was started in:

```sh
codex mcp add acadus-exp -- acadus-exp serve mcp
```

If the tools below are missing, show the person that command and stop. They take effect in a new session, started
in the project folder.
"""

PLUGINS: dict[str, dict] = {
    "acadus": {
        "display": "Acadus",
        "short": "Keep a LaTeX paper in step with the code behind its numbers",
        "description": (
            "Keeps a LaTeX manuscript in step with the code that produced its results: the Acadus MCP server, a "
            "skill for the regenerate and review loop, skills for TikZ figures, slides and plain writing, and the skills acadus:setup, acadus:init, "
            "acadus:status and acadus:regenerate. Needs Node 20 or newer and the acadus command (npm install -g @acadus-io/cli)."
        ),
        "mcp": {
            "acadus": {
                "type": "stdio",
                "command": "node",
                "args": ["${PLUGIN_ROOT}/bin/acadus-mcp.mjs"],
                "env": {"ACADUS_MCP_CLIENT": "codex"},
            }
        },
        "bin": ["acadus-mcp.mjs"],
        "skills": ["acadus", "citations", "tikz-diagrams", "slides", "figure-options", "plain-writing", "style-counts"],
        "commands": {
            "setup": (
                "Show what Acadus can do in this folder with the state of each part, and set up one part. Use when "
                "the person asks what Acadus offers, how to start, or how to begin with one part such as "
                "references, figures, papers, experiments or Overleaf."
            ),
            "init": (
                "Set up Acadus in the current folder with a manifest, a manuscript from a venue template and the "
                "agent instructions. Use when the person asks to start or initialize an Acadus project, in a "
                "folder that has no .acadus/ folder yet."
            ),
            "status": (
                "Show which numbers and figures in the paper are out of date, and why. Use when the person asks "
                "for the state of an Acadus project, which results are stale, or whether the paper matches its "
                "results. Changes nothing."
            ),
            "regenerate": (
                "Rerun what is stale in an Acadus project, then check the sentences whose numbers changed. Use "
                "when the person asks to regenerate, rerun or update the results of the paper, for everything "
                "stale or for named producers and artifacts."
            ),
        },
    },
    "acadus-kb": {
        "display": "acadus-kb",
        "short": "Answer from your research paper knowledge base, with cited quotes",
        "description": (
            "Answer from your research paper knowledge base with cited claims: the skill for the acadus-kb MCP "
            "server. Needs acadus-kb installed (uv tool install acadus-kb) and its server registered with "
            "codex mcp add."
        ),
        "skills": ["acadus-kb"],
    },
    "acadus-exp": {
        "display": "acadus-exp",
        "short": "Run experiments locally or on remote machines and read the results",
        "description": (
            "Run a research project's experiments locally or on remote machines and read the results: a skill "
            "for starting, following and comparing runs with the acadus-exp MCP server. Needs acadus-exp with its "
            "mcp extra and its server registered with codex mcp add."
        ),
        "skills": ["acadus-exp"],
    },
    "overleaf": {
        "display": "Overleaf for Acadus",
        "short": "Push Acadus values and rewrites to Overleaf as tracked changes",
        "description": (
            "Overleaf's official MCP server and a skill that pushes Acadus values and prose rewrites to an "
            "Overleaf project. Needs an individual Overleaf premium plan, and Overleaf decides which clients may "
            "sign in."
        ),
        "mcp": {"overleaf": {"type": "streamable-http", "url": "https://mcp.overleaf.com/mcp"}},
        "skills": ["overleaf"],
    },
}

# (plugin, path inside the generated plugin, old text, new text). Each must match at least once.
SUBSTITUTIONS: list[tuple[str, str, str, str]] = [
    (
        "acadus",
        "skills/acadus/SKILL.md",
        "Pass `projectPath` only when the session works with several Acadus projects.",
        PROJECT_PATH,
    ),
    ("acadus", "skills/acadus/SKILL.md", "`/acadus:init`", "`$acadus:init`"),
    (
        "acadus",
        "skills/setup/SKILL.md",
        'If "$ARGUMENTS" names a feature or describes one, take that one.',
        "If the person named a feature or described one, take that one.",
    ),
    ("acadus", "skills/setup/SKILL.md", "/acadus:init", "`$acadus:init`"),
    ("acadus", "skills/setup/SKILL.md", "/acadus:regenerate", "`$acadus:regenerate`"),
    (
        "acadus",
        "skills/init/SKILL.md",
        'Use the template named in "$ARGUMENTS". Without one, use `plain` and say that `/acadus:init neurips` (or\n'
        "   another venue from `acadus_list_templates`) sets up a venue template.",
        "Use the template the person named. Without one, use `plain` and say that asking for a venue template\n"
        "   (`neurips`, or another venue from `acadus_list_templates`) sets one up.",
    ),
    (
        "acadus",
        "skills/tikz-diagrams/SKILL.md",
        "Pass `projectPath` only when the session works with several Acadus projects.",
        PROJECT_PATH,
    ),
    (
        "acadus",
        "skills/slides/SKILL.md",
        "Pass `projectPath` only when the session works with several Acadus projects.",
        PROJECT_PATH,
    ),
    (
        "acadus",
        "skills/figure-options/SKILL.md",
        "Pass `projectPath` only when the session works with several Acadus projects.",
        PROJECT_PATH,
    ),
    ("acadus", "skills/init/SKILL.md", "`/acadus:regenerate`", "`$acadus:regenerate`"),
    ("acadus", "skills/status/SKILL.md", "`/acadus:regenerate`", "`$acadus:regenerate`"),
    (
        "acadus",
        "skills/regenerate/SKILL.md",
        'If nothing is stale and "$ARGUMENTS" names nothing, say so and stop.',
        "If nothing is stale and the person named nothing, say so and stop.",
    ),
    (
        "acadus",
        "skills/regenerate/SKILL.md",
        'With ids in "$ARGUMENTS", call',
        "With ids the person named, call",
    ),
    (
        "overleaf",
        "skills/overleaf/SKILL.md",
        "It works with Claude Code and a short list\nof other clients. If the sign-in fails or the tools are missing, the "
        "account probably lacks access.",
        "Overleaf admits a short list of clients,\nand it may refuse the sign-in from Codex. If the sign-in fails or the "
        "tools are missing, the account probably\nlacks access.",
    ),
]

# Text added before a skill's first section: (plugin, path, text).
INSERTS: list[tuple[str, str, str]] = [
    ("acadus", "skills/citations/SKILL.md", PROJECT_PATH + "\n"),
    ("acadus-kb", "skills/acadus-kb/SKILL.md", KB_SETUP),
    ("acadus-exp", "skills/acadus-exp/SKILL.md", EXP_SETUP),
]


def dump(value: object) -> bytes:
    return (json.dumps(value, indent=2, ensure_ascii=False) + "\n").encode("utf-8")


def command_skill(name: str, description: str, source: str) -> str:
    """A Claude command as a Codex skill: new front matter, the projectPath note, then the command's body."""
    if ": " in description or "\n" in description:
        raise ValueError(f"the description of {name} must be one line without ': ', since it is plain YAML")
    match = re.match(r"^---\n.*?\n---\n", source, re.S)
    if not match:
        raise ValueError(f"commands/{name}.md has no front matter")
    body = source[match.end() :].lstrip("\n")
    return f"---\nname: {name}\ndescription: {description}\n---\n\n{PROJECT_PATH}\n\n{body}"


def insert_before_sections(text: str, addition: str) -> str:
    """Puts `addition` before the first level 2 heading, after the skill's introduction."""
    match = re.search(r"^## ", text, re.M)
    if not match:
        raise ValueError("no level 2 heading")
    return text[: match.start()] + addition + "\n" + text[match.start() :]


def manifest(name: str, spec: dict) -> dict:
    claude = json.loads((CLAUDE / name / ".claude-plugin" / "plugin.json").read_text(encoding="utf-8"))
    author = claude["author"] if isinstance(claude.get("author"), dict) else {"name": str(claude.get("author"))}
    return {
        "$schema": PLUGIN_SCHEMA,
        "name": name,
        "version": claude["version"],
        "description": spec["description"],
        "author": {"name": author["name"], "url": author.get("url", "https://acadus.io")},
        "homepage": claude.get("homepage", "https://acadus.io"),
        "repository": claude["repository"],
        "license": claude["license"],
        "keywords": claude.get("keywords", []),
        "extensions": {
            "com.openai": {
                "interface": {
                    "displayName": spec["display"],
                    "shortDescription": spec["short"],
                    "longDescription": spec["description"],
                    "developerName": author["name"],
                    "category": "Research",
                    "websiteURL": "https://acadus.io",
                    "brandColor": BRAND,
                    "composerIcon": ICON,
                    "logo": ICON,
                }
            }
        },
    }


def expected() -> dict[Path, bytes]:
    """Every generated file, by path, with its content."""
    files: dict[Path, bytes] = {}
    texts: dict[tuple[str, str], str] = {}
    for name, spec in PLUGINS.items():
        src = CLAUDE / name
        out = CODEX / name
        files[out / "plugin.json"] = dump(manifest(name, spec))
        if "mcp" in spec:
            files[out / "mcp.json"] = dump({"$schema": MCP_SCHEMA, "mcpServers": spec["mcp"]})
        files[out / "assets" / "icon.png"] = (src / ".claude-plugin" / "icon.png").read_bytes()
        for script in spec.get("bin", []):
            files[out / "bin" / script] = (src / "bin" / script).read_bytes()
        for skill in spec["skills"]:
            for path in sorted((src / "skills" / skill).rglob("*")):
                if path.is_file() and "__pycache__" not in path.parts:
                    rel = path.relative_to(src).as_posix()
                    if path.suffix == ".md":
                        texts[(name, rel)] = path.read_text(encoding="utf-8")
                    else:
                        files[out / rel] = path.read_bytes()
        for command, description in spec.get("commands", {}).items():
            source = (src / "commands" / f"{command}.md").read_text(encoding="utf-8")
            texts[(name, f"skills/{command}/SKILL.md")] = command_skill(command, description, source)

    for plugin, rel, old, new in SUBSTITUTIONS:
        key = (plugin, rel)
        if key not in texts or old not in texts[key]:
            raise ValueError(f"substitution for {plugin}/{rel} no longer matches: {old[:60]!r}")
        texts[key] = texts[key].replace(old, new)
    for plugin, rel, addition in INSERTS:
        texts[(plugin, rel)] = insert_before_sections(texts[(plugin, rel)], addition)

    for (plugin, rel), text in texts.items():
        files[CODEX / plugin / rel] = text.encode("utf-8")

    files[MARKETPLACE] = dump(
        {
            "name": "acadus",
            "interface": {"displayName": "Acadus"},
            "plugins": [
                {
                    "name": name,
                    "source": {"source": "local", "path": f"./codex/{name}"},
                    "policy": {"installation": "AVAILABLE", "authentication": "ON_INSTALL"},
                    "category": "Research",
                }
                for name in PLUGINS
            ],
        }
    )
    return files


def present() -> set[Path]:
    """The files on disk that this script owns."""
    found = {MARKETPLACE} if MARKETPLACE.exists() else set()
    if CODEX.exists():
        for plugin in CODEX.iterdir():
            if not plugin.is_dir():
                continue
            for entry in GENERATED:
                path = plugin / entry
                if path.is_file():
                    found.add(path)
                elif path.is_dir():
                    found.update(p for p in path.rglob("*") if p.is_file())
    return found


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="fail when codex/ is not what this script writes")
    args = parser.parse_args(argv)
    try:
        want = expected()
    except (OSError, KeyError, ValueError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    have = present()
    changed = sorted(p for p, data in want.items() if not p.is_file() or p.read_bytes() != data)
    extra = sorted(have - set(want))
    if args.check:
        if changed or extra:
            for path in changed:
                print(f"stale: {path.relative_to(ROOT)}", file=sys.stderr)
            for path in extra:
                print(f"not generated: {path.relative_to(ROOT)}", file=sys.stderr)
            print("error: run python3 scripts/sync-codex-plugins.py", file=sys.stderr)
            return 1
        print(f"ok: {len(want)} files in codex/ and .agents/ are current")
        return 0
    for path in changed:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(want[path])
    for path in extra:
        path.unlink()
    print(f"wrote {len(changed)} files, removed {len(extra)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
