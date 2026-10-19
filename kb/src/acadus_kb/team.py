"""Committing a run: solo mode commits to the current branch;
team mode pushes a branch and opens a PR with the run summary, the flow
INGEST.md Phase 6 uses."""
from __future__ import annotations

import json
import shutil
import subprocess
import time

OWNED = ["papers", "concepts", "challenges", "briefs", "registry", "proposals"]


def owned_paths(kb) -> list[str]:
    """The folders a run commits. `overlay/` holds personal state: a personal
    KB commits it with the records, a shared KB's never reaches git. An extension's private folders are
    never committed: they hold what no one has reviewed yet."""
    from . import extensions
    return OWNED + list(extensions.public_record_dirs(kb)) + ([] if kb.is_shared else ["overlay"])


def _message(summary: dict) -> str:
    intake = summary.get("intake") or {}
    card = summary.get("card") or {}
    resolve = summary.get("resolve") or {}
    parts = [f"{intake.get('new', 0)} new papers"]
    if card:
        parts.append(f"{card.get('written', 0)} cards")
    if resolve:
        parts.append(f"{len(resolve.get('promoted_concepts') or [])} concepts and "
                     f"{len(resolve.get('promoted_challenges') or [])} challenges promoted")
    if summary.get("proposals_filed"):
        parts.append(f"{summary['proposals_filed']} proposals filed")
    return "acadus-kb sync: " + ", ".join(parts)


def _body(summary: dict) -> str:
    lines = ["Automated run of `acadus-kb sync`.", ""]
    for key in ("intake", "acquire", "card", "resolve", "adjudicate", "link", "synth"):
        if summary.get(key):
            lines.append(f"- **{key}**: `{json.dumps(summary[key], default=str)[:600]}`")
    if summary.get("new_papers"):
        lines += ["", "New papers:", *[f"- `{p}`" for p in summary["new_papers"][:100]]]
    lines += ["", f"Run log: `{summary.get('run_log')}`, cost ${summary.get('cost_usd', 0):.4f}."]
    return "\n".join(lines)


def finish_run(kb, summary: dict, pr: bool = False) -> dict:
    if not kb.is_git() or not shutil.which("git"):
        return {"status": "skipped", "reason": "not a git repository"}
    paths = [p for p in owned_paths(kb) if (kb.root / p).exists()]
    status = kb.git("status", "--porcelain", "--", *paths, check=False)
    if not status.stdout.strip():
        return {"status": "nothing-to-commit"}
    msg = _message(summary)
    branch = kb.git("rev-parse", "--abbrev-ref", "HEAD", check=False).stdout.strip()
    if pr and not branch.startswith("acadus-kb/"):
        branch = f"acadus-kb/sync-{time.strftime('%Y%m%d-%H%M%S', time.gmtime())}"
        r = kb.git("checkout", "-b", branch, check=False)
        if r.returncode != 0:
            return {"status": "failure", "reason": r.stderr.strip()}
    kb.git("add", "-A", "--", *paths, check=False)
    r = kb.git("commit", "-m", msg, "--", *paths, check=False)
    if r.returncode != 0:
        return {"status": "failure", "reason": (r.stderr or r.stdout).strip()[:500]}
    sha = kb.git("rev-parse", "HEAD", check=False).stdout.strip()
    out = {"status": "committed", "branch": branch, "commit": sha, "message": msg}
    if not pr:
        return out
    remote = kb.config.get("team.remote") or "origin"
    push = kb.git("push", "-u", remote, branch, check=False)
    if push.returncode != 0:
        return {**out, "status": "committed-not-pushed", "reason": push.stderr.strip()[:500]}
    if not shutil.which("gh"):
        return {**out, "status": "pushed", "reason": "gh not installed; open the PR by hand"}
    existing = subprocess.run(["gh", "pr", "view", branch, "--json", "url"], cwd=kb.root, capture_output=True, text=True)
    if existing.returncode == 0:
        return {**out, "status": "pushed", "pr": json.loads(existing.stdout).get("url")}
    created = subprocess.run(["gh", "pr", "create", "--base", kb.config.get("team.base_branch") or "main",
                              "--head", branch, "--title", msg, "--body", _body(summary)],
                             cwd=kb.root, capture_output=True, text=True)
    if created.returncode != 0:
        return {**out, "status": "pushed", "reason": created.stderr.strip()[:500]}
    return {**out, "status": "pr-opened", "pr": created.stdout.strip().splitlines()[-1]}
