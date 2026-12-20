"""Renders every kustomization under deploy/k8s with `kubectl kustomize` and
checks what a render can show without a cluster:

- every document parses as YAML and has apiVersion, kind, and a name;
- the base applies no Secret (so applying it never overwrites a real one), and
  only overlays/secrets-template renders Secrets, with REPLACE_WITH placeholders;
- the Deployment keeps one replica, Recreate, a non-root user, a read-only root
  filesystem, and probes on /livez and /healthz;
- each rendered server.toml loads through the server's own config loader;
- no file under deploy/ or docker/ holds an em dash or an en dash.

    python deploy/k8s/check.py          # needs kubectl and acadus-kb[server]

Exit status 1 lists every problem found."""
from __future__ import annotations

import subprocess
import sys
import tomllib
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parent.parent
RENDERABLE = ["base", *sorted(f"overlays/{p.name}" for p in (ROOT / "overlays").iterdir() if p.is_dir())]
problems: list[str] = []


def problem(msg: str) -> None:
    problems.append(msg)
    print(f"  FAIL {msg}")


def render(target: str) -> list[dict]:
    r = subprocess.run(["kubectl", "kustomize", str(ROOT / target)], capture_output=True, text=True)
    if r.returncode != 0:
        problem(f"{target}: kubectl kustomize failed: {r.stderr.strip().splitlines()[-1] if r.stderr.strip() else r.returncode}")
        return []
    try:
        docs = [d for d in yaml.safe_load_all(r.stdout) if d is not None]
    except yaml.YAMLError as e:
        problem(f"{target}: the output is not valid YAML: {e}")
        return []
    for d in docs:
        if not isinstance(d, dict) or not all(d.get(k) for k in ("apiVersion", "kind")) or not (d.get("metadata") or {}).get("name"):
            problem(f"{target}: a document lacks apiVersion, kind, or metadata.name: {str(d)[:80]}")
    return docs


def check_deployment(target: str, docs: list[dict]) -> None:
    deps = [d for d in docs if d["kind"] == "Deployment"]
    if not deps:
        return
    spec = deps[0]["spec"]
    pod = spec["template"]["spec"]
    c = pod["containers"][0]
    checks = {
        "one replica": spec.get("replicas") == 1,
        "Recreate strategy": spec.get("strategy", {}).get("type") == "Recreate",
        "runAsNonRoot": pod.get("securityContext", {}).get("runAsNonRoot") is True,
        "readOnlyRootFilesystem": c.get("securityContext", {}).get("readOnlyRootFilesystem") is True,
        "liveness on /livez": c.get("livenessProbe", {}).get("httpGet", {}).get("path") == "/livez",
        "readiness on /healthz": c.get("readinessProbe", {}).get("httpGet", {}).get("path") == "/healthz",
        "resource requests and limits": bool(c.get("resources", {}).get("requests")) and bool(c.get("resources", {}).get("limits")),
        "terminationGracePeriodSeconds of at least 30": pod.get("terminationGracePeriodSeconds", 0) >= 30,
    }
    for what, ok in checks.items():
        if not ok:
            problem(f"{target}: the Deployment lacks {what}")


def check_config(target: str, docs: list[dict]) -> None:
    from acadus_kb.server import config
    for d in docs:
        if d["kind"] == "ConfigMap" and "server.toml" in (d.get("data") or {}):
            try:
                cfg = config.from_dict(tomllib.loads(d["data"]["server.toml"]), base=Path("/"))
            except Exception as e:  # KBError or TOML error: both are problems with the file
                problem(f"{target}: server.toml does not load: {e}")
                continue
            if cfg.mode != "oidc" or cfg.allowed_domains != ["jetbrains.com"]:
                problem(f"{target}: server.toml should use oidc mode and allow only jetbrains.com")


def main() -> int:
    for target in RENDERABLE:
        print(f"{target}")
        docs = render(target)
        kinds = [d["kind"] for d in docs]
        print(f"  {len(docs)} documents: {', '.join(kinds)}")
        secrets = [d for d in docs if d["kind"] == "Secret"]
        if target == "overlays/secrets-template":
            for s in secrets:
                for k, v in (s.get("stringData") or {}).items():
                    if "REPLACE_WITH" not in v and "example.org" not in v:
                        problem(f"{target}: Secret {s['metadata']['name']} key {k} does not look like a placeholder")
        elif secrets:
            problem(f"{target}: renders a Secret; only overlays/secrets-template may")
        check_deployment(target, docs)
        check_config(target, docs)
    dashes = {"\u2014": "an em dash", "\u2013": "an en dash"}
    for folder in ("deploy", "docker"):
        for path in sorted((REPO / folder).rglob("*")):
            if not path.is_file() or path.name == "check.py":
                continue
            text = path.read_text(errors="ignore")
            for ch, name in dashes.items():
                if ch in text:
                    problem(f"{path.relative_to(REPO)}: has {name}")
    print("ok" if not problems else f"{len(problems)} problem(s)")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
