"""`acadus-kb init`: config, folders, schemas, prompts, and a git repository."""
from __future__ import annotations

import subprocess
from pathlib import Path

from .assets import asset_names, asset_text
from .config import CONFIG_NAME, TEMPLATE
from .util import dump_json

FOLDERS = ["papers", "concepts", "challenges", "briefs", "registry", "proposals/open", "proposals/resolved",
           "prompts", "schema", "inbox"]

GITIGNORE = """\
.acadus-kb/
inbox/*
!inbox/.gitkeep
.obsidian/workspace*.json
.DS_Store
.env
"""

README = """\
# {name}

A knowledge base maintained by [acadus-kb](https://github.com/JetBrains-Research/acadus-kb).

| Folder | What lives there | Who writes it |
|---|---|---|
| `papers/` | one Markdown record per paper | the pipeline, except each file's `## Notes` |
| `concepts/` | one record per promoted concept | the pipeline, except `## Discussion` (and `## What it is`, once written) |
| `challenges/` | one record per promoted open challenge | the pipeline, except `## Discussion` |
| `briefs/` | dated syntheses | generated once, then yours |
| `registry/` | the controlled vocabulary and the pending queue | the pipeline and approved proposals |
| `proposals/` | judgment calls awaiting your approval | `acadus-kb proposals` |
| `prompts/`, `schema/` | the literal model instructions and output schemas | you, deliberately |
| `inbox/` | drop PDFs and `.bib` files here | you; emptied by `acadus-kb sync` |

`.acadus-kb/` holds the derived SQLite index and caches. It is never
committed and `acadus-kb reindex` rebuilds it.

Open this folder as an Obsidian vault to browse it. Start with
`acadus-kb sync --plan`.
"""


def init(path: Path, name: str | None = None, git: bool = True, kind: str = "personal") -> dict:
    if kind not in ("personal", "shared"):
        raise ValueError("kind must be personal or shared")
    root = Path(path).resolve()
    root.mkdir(parents=True, exist_ok=True)
    created = []
    cfg = root / CONFIG_NAME
    if not cfg.exists():
        text = TEMPLATE.format(name=(name or root.name).replace('"', "'"))
        cfg.write_text(text.replace('kind = "personal"', f'kind = "{kind}"', 1), encoding="utf-8")
        created.append(CONFIG_NAME)
    for folder in FOLDERS:
        d = root / folder
        if not d.exists():
            d.mkdir(parents=True)
            created.append(folder + "/")
    for keep in ("inbox", "briefs", "proposals/open", "proposals/resolved", "concepts", "challenges", "papers"):
        (root / keep / ".gitkeep").touch()
    for rel, content in (("registry/concepts.json", "[]\n"), ("registry/challenges.json", "[]\n"),
                         ("registry/pending.json", dump_json({"concepts": {}, "challenges": {}}))):
        p = root / rel
        if not p.exists():
            p.write_text(content, encoding="utf-8")
            created.append(rel)
    for folder, suffix in (("prompts", ".md"), ("schema", ".json")):
        for fname in asset_names(folder):
            if not fname.endswith(suffix):
                continue
            p = root / folder / fname
            if not p.exists():
                p.write_text(asset_text(f"{folder}/{fname}"), encoding="utf-8")
                created.append(f"{folder}/{fname}")
    for rel, content in ((".gitignore", GITIGNORE + ("overlay/\n" if kind == "shared" else "")), ("README.md", README.format(name=name or root.name))):
        p = root / rel
        if not p.exists():
            p.write_text(content, encoding="utf-8")
            created.append(rel)
    (root / ".acadus-kb").mkdir(exist_ok=True)
    git_status = "skipped"
    if git and not (root / ".git").exists():
        try:
            subprocess.run(["git", "init", "-q", str(root)], check=True, capture_output=True)
            # Without a git identity every commit fails; a machine with none
            # gets one for this repository only.
            for key, value in (("user.name", "acadus-kb"), ("user.email", "acadus-kb@localhost")):
                if subprocess.run(["git", "-C", str(root), "config", key], capture_output=True, text=True).returncode:
                    subprocess.run(["git", "-C", str(root), "config", key, value], check=True, capture_output=True)
            subprocess.run(["git", "-C", str(root), "add", "-A"], check=True, capture_output=True)
            subprocess.run(["git", "-C", str(root), "commit", "-q", "-m", "acadus-kb init"], check=True, capture_output=True)
            git_status = "initialized"
        except (OSError, subprocess.CalledProcessError) as e:
            git_status = f"failed: {e}"
    elif (root / ".git").exists():
        git_status = "existing"
    return {"status": "success", "root": str(root), "created": created, "git": git_status}


def update_assets(root: Path, force: bool = False) -> list[str]:
    """Copies packaged prompts and schemas that are missing (or all, with force)."""
    written = []
    for folder in ("prompts", "schema"):
        for fname in asset_names(folder):
            p = root / folder / fname
            if force or not p.exists():
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text(asset_text(f"{folder}/{fname}"), encoding="utf-8")
                written.append(f"{folder}/{fname}")
    return written
