"""
Module-level command for emitting a merged manifest from static scan.

Usage: python -m acadus.runner emit-manifest
"""
import ast
import json
import os
import sys

import yaml


def emit_manifest(project_root="."):
    """
    Merge the most recent successful run records from .acadus/runs/ into
    .acadus/manifest.yaml, then write the result.

    This does NOT perform a static AST scan — it relies on run records written
    by the acadus.artifact module during script execution.  To declare artifacts
    without running the script, use the IDE's 'Acadus: Declare as artifact'
    Alt+Enter intention on the producing call site.
    """
    manifest_path = os.path.join(project_root, ".acadus", "manifest.yaml")
    existing = {}
    if os.path.exists(manifest_path):
        with open(manifest_path) as f:
            existing = yaml.safe_load(f) or {}

    existing.setdefault("version", 1)
    existing.setdefault("producers", [])

    # Merge run records if present
    runs_dir = os.path.join(project_root, ".acadus", "runs")
    if os.path.isdir(runs_dir):
        records_by_id = {}
        for fname in sorted(os.listdir(runs_dir)):
            if not fname.endswith(".json"):
                continue
            with open(os.path.join(runs_dir, fname)) as f:
                try:
                    record = json.load(f)
                except json.JSONDecodeError:
                    continue
                if record.get("exit_code", 1) == 0:
                    pid = record.get("producer_id")
                    if pid:
                        records_by_id[pid] = record

        existing_ids = {p["id"] for p in existing["producers"]}
        for pid, record in records_by_id.items():
            fresh = {
                "script": record.get("script", ""),
                "inputs": record.get("inputs", []),
                "artifacts": record.get("artifacts", []),
            }
            if pid in existing_ids:
                # Keep what only the manifest knows (interpreter, args, env, cwd, tests).
                existing["producers"] = [
                    {**p, **fresh} if p["id"] == pid else p
                    for p in existing["producers"]
                ]
            else:
                producer = {"id": pid, **fresh}
                tests = [{k: v for k, v in t.items() if v is not None} for t in record.get("tests", []) if isinstance(t, dict)]
                if tests:
                    producer["tests"] = tests
                existing["producers"].append(producer)

    os.makedirs(os.path.dirname(manifest_path), exist_ok=True)
    with open(manifest_path, "w") as f:
        yaml.dump(existing, f, default_flow_style=False, sort_keys=False)


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "emit-manifest":
        root = sys.argv[2] if len(sys.argv) > 2 else "."
        emit_manifest(root)
    else:
        print("Usage: python -m acadus.runner emit-manifest [project_root]")
        sys.exit(1)
