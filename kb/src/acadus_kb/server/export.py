"""Git export: after a job that committed, push the hosted KB to its export
remote. A failed push is recorded on the job and never fails the job.

Credentials come from the environment, never from the remote URL or the
command line (which other processes on the machine can read): an HTTPS
token goes in as an `http.extraHeader` through GIT_CONFIG_* variables, an
SSH deploy key through GIT_SSH_COMMAND. GIT_ALLOW_PROTOCOL limits git to
https and ssh (plus file with `export.allow_local`), and the remote was
checked when it was saved and is checked again here
(`admin.check_export_remote`): no transport helper can run a command, and
the token only goes to a remote under `export.allowed_remote_prefixes`. An
SSH host key is checked against `export.known_hosts_file`, or accepted on
first use only with `export.ssh_accept_new`. Error text has the token
removed before it is stored.

The push sends the hosted KB's whole history (`HEAD`), so everything ever
committed in it reaches the remote; an import starts a fresh history by
default for that reason (hosting.import_folder)."""
from __future__ import annotations

import base64
import os
import shlex
import subprocess
from pathlib import Path

PUSH_TIMEOUT_S = 300


def redact(text: str, secrets_: list[str]) -> str:
    for s in secrets_:
        if s:
            text = text.replace(s, "[redacted]")
    return text


def push(cfg, root: Path, remote: str, branch: str | None) -> dict:
    """{"status": "pushed" | "failed", "error"?}."""
    from .admin import OpError, check_export_remote, is_ssh_remote
    branch = branch or cfg.export_branch or "main"
    try:
        check_export_remote(remote, cfg)
    except OpError as e:
        return {"status": "failed", "error": f"refused: {e}"}
    env = {k: v for k, v in os.environ.items() if k not in cfg.secret_env_names()}
    env.update({"GIT_TERMINAL_PROMPT": "0", "GIT_ALLOW_PROTOCOL": "https:ssh" + (":file" if cfg.export_allow_local else ""),
                "GIT_CONFIG_NOSYSTEM": "1"})
    token = cfg.secret(cfg.export_token_env)
    hidden = [token] if token else []
    if token and remote.startswith("https://"):
        basic = base64.b64encode(f"{cfg.export_token_user}:{token}".encode()).decode()
        hidden.append(basic)
        env.update({"GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "http.extraHeader",
                    "GIT_CONFIG_VALUE_0": f"Authorization: Basic {basic}"})
    if is_ssh_remote(remote):
        ssh = ["ssh", "-o", "BatchMode=yes"]
        if cfg.export_ssh_key_file:
            ssh += ["-i", cfg.export_ssh_key_file, "-o", "IdentitiesOnly=yes"]
        if cfg.export_known_hosts_file:
            ssh += ["-o", f"UserKnownHostsFile={cfg.export_known_hosts_file}", "-o", "StrictHostKeyChecking=yes"]
        else:
            ssh += ["-o", "StrictHostKeyChecking=accept-new"]
        env["GIT_SSH_COMMAND"] = " ".join(shlex.quote(a) for a in ssh)
    try:
        r = subprocess.run(["git", "-C", str(root), "push", "--porcelain", "--", remote, f"HEAD:refs/heads/{branch}"],
                           capture_output=True, text=True, env=env, timeout=PUSH_TIMEOUT_S, stdin=subprocess.DEVNULL)
    except (OSError, subprocess.TimeoutExpired) as e:
        return {"status": "failed", "error": redact(f"{type(e).__name__}: {e}", hidden)[:2000]}
    if r.returncode != 0:
        return {"status": "failed", "error": redact((r.stderr or r.stdout).strip(), hidden)[:2000]}
    return {"status": "pushed"}
