"""`acadus-kb agent install|uninstall claude|codex`: copies the acadus-kb
skill to where the agent looks for skills and registers this knowledge
base's MCP server with the agent's own CLI.

| Agent | Skill, user scope | Skill, project scope | MCP registration |
|---|---|---|---|
| Claude Code | ~/.claude/skills/ | ./.claude/skills/ | claude mcp add --scope user, project, or local |
| Codex | ~/.agents/skills/ | ./.agents/skills/ | codex mcp add (user config) |

`local` is Claude Code's private, per-directory scope: the server is
registered for this directory only and stored in the user's own config, so
the absolute `--kb` path it carries is never committed. The skill goes to
./.claude/skills as with `project`. A tool that keeps one knowledge base per
project (the Acadus IDE plugin) uses it.
"""
from __future__ import annotations

import shutil
import subprocess
import sys
from importlib import resources
from pathlib import Path

from .kb import KBError

SKILL = "acadus-kb"


def skill_source():
    """The packaged copy in a wheel; the plugin's skills folder (claude/acadus-kb/) in a checkout."""
    packaged = resources.files("acadus_kb").joinpath(f"assets/skills/{SKILL}")
    if packaged.joinpath("SKILL.md").is_file():
        return packaged
    return Path(__file__).resolve().parents[3] / "claude" / "acadus-kb" / "skills" / SKILL


def skill_dir(agent: str, scope: str) -> Path:
    base = Path.home() if scope == "user" else Path.cwd()
    return base / (".claude" if agent == "claude" else ".agents") / "skills" / SKILL


def server_command(kb=None, docker: str | None = None, read_only: bool = False) -> list[str]:
    tail = ["serve", "mcp", *(["--read-only"] if read_only else [])]
    if docker:
        return ["docker", "exec", "-i", docker, "acadus-kb", "--kb", "/kb", *tail]
    if kb is None:
        raise KBError("no knowledge base: run inside one, pass --kb, or use --docker")
    return [sys.executable, "-m", "acadus_kb", "--kb", str(kb.root), *tail]


def _run(cmd: list[str], steps: list[str], dry_run: bool, check: bool = True) -> bool:
    steps.append(" ".join(cmd))
    if dry_run:
        return True
    if shutil.which(cmd[0]) is None:
        steps.append(f"{cmd[0]} is not on PATH; run the command above yourself once it is installed")
        return False
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0 and check:
        steps.append(f"failed: {(res.stderr or res.stdout).strip()[:300]}")
        return False
    return True


def _mcp_add(agent: str, name: str, scope: str, command: list[str]) -> list[str]:
    if agent == "claude":
        return ["claude", "mcp", "add", "--scope", scope, name, "--", *command]
    return ["codex", "mcp", "add", name, "--", *command]


def _mcp_remove(agent: str, name: str, scope: str) -> list[str]:
    if agent == "claude":
        return ["claude", "mcp", "remove", "--scope", scope, name]
    return ["codex", "mcp", "remove", name]


def install(agent: str, scope: str = "user", kb=None, docker: str | None = None, name: str = SKILL,
            dry_run: bool = False, read_only: bool = False) -> dict:
    steps: list[str] = []
    dest = skill_dir(agent, scope)
    steps.append(f"copy the {SKILL} skill to {dest}")
    if not dry_run:
        if dest.exists():
            shutil.rmtree(dest)
        with resources.as_file(skill_source()) as src:
            shutil.copytree(src, dest, ignore=shutil.ignore_patterns("__pycache__"))
    command = server_command(kb, docker, read_only)
    _run(_mcp_remove(agent, name, scope), [], dry_run, check=False)
    ok = _run(_mcp_add(agent, name, scope, command), steps, dry_run)
    if agent == "codex" and scope != "user":
        steps.append("note: codex mcp add writes the user config (~/.codex/config.toml); the skill is project-scoped")
    return {"status": "success" if ok else "partial", "agent": agent, "scope": scope, "skill": str(dest),
            "server": name, "command": command, "steps": steps}


def uninstall(agent: str, scope: str = "user", kb=None, docker: str | None = None, name: str = SKILL,
              dry_run: bool = False) -> dict:
    steps: list[str] = []
    dest = skill_dir(agent, scope)
    steps.append(f"remove {dest}")
    if not dry_run and dest.exists():
        shutil.rmtree(dest)
    ok = _run(_mcp_remove(agent, name, scope), steps, dry_run, check=False)
    return {"status": "success" if ok else "partial", "agent": agent, "scope": scope, "steps": steps}
