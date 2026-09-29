import functools
import json
import os
import threading
from datetime import datetime, timezone

_active_context = threading.local()


class _RunContext:
    def __init__(self, producer_id, script, inputs):
        self.producer_id = producer_id
        self.script = script
        self.inputs = list(inputs) if inputs else []
        self.artifacts = []
        self.exit_code = 0

    def add_artifact(self, artifact):
        self.artifacts.append(artifact)


def run_context(producer_id, inputs=None):
    """Decorator that establishes a run context for artifact declarations."""
    def decorator(func):
        @functools.wraps(func)
        def wrapper(*args, **kwargs):
            import inspect
            script_path = inspect.getfile(func)
            try:
                script_path = os.path.relpath(script_path, _project_root()).replace(os.sep, "/")
            except ValueError:
                pass

            ctx = _RunContext(producer_id, script_path, inputs)
            _active_context.current = ctx
            try:
                result = func(*args, **kwargs)
                ctx.exit_code = 0
                return result
            except Exception:
                ctx.exit_code = 1
                raise
            finally:
                _write_run_record(ctx)
                _active_context.current = None
        return wrapper
    return decorator


def figure(id, path):
    """Register a figure artifact on the active run context."""
    ctx = getattr(_active_context, "current", None)
    if ctx is None:
        return
    ctx.add_artifact({
        "id": id,
        "kind": "figure",
        "path": path,
    })


def value(id, path, selector=None, format=None):
    """Register a value artifact on the active run context."""
    ctx = getattr(_active_context, "current", None)
    if ctx is None:
        return
    artifact = {
        "id": id,
        "kind": "value",
        "path": path,
    }
    if selector is not None:
        artifact["selector"] = selector
    if format is not None:
        artifact["format"] = format
    ctx.add_artifact(artifact)


def _get_env_signature():
    import sys
    sig = {
        "python_version": sys.version.split()[0],
        "interpreter_path": sys.executable,
    }
    try:
        import subprocess
        result = subprocess.run(
            [sys.executable, "-m", "pip", "freeze"],
            capture_output=True, text=True, timeout=10
        )
        if result.returncode == 0:
            import hashlib
            sig["deps_hash"] = "sha256:" + hashlib.sha256(
                result.stdout.encode()
            ).hexdigest()[:16]
    except Exception:
        pass
    return sig


def _project_root():
    """The directory holding the project's .acadus/ folder.

    ACADUS_PROJECT_ROOT is set when the IDE runs the script. Otherwise the nearest ancestor of
    the working directory that has an .acadus/ folder, so a run from a subdirectory still
    records into the project, falling back to the working directory itself.
    """
    root = os.environ.get("ACADUS_PROJECT_ROOT")
    if root:
        return root
    cwd = os.getcwd()
    current = cwd
    while True:
        if os.path.isdir(os.path.join(current, ".acadus")):
            return current
        parent = os.path.dirname(current)
        if parent == current:
            return cwd
        current = parent


def _write_run_record(ctx):
    runs_dir = os.path.join(_project_root(), ".acadus", "runs")
    os.makedirs(runs_dir, exist_ok=True)
    now = datetime.now(timezone.utc)
    ts = now.strftime("%Y-%m-%dT%H:%M:%S")
    record = {
        "producer_id": ctx.producer_id,
        "script": ctx.script,
        "inputs": ctx.inputs,
        "artifacts": ctx.artifacts,
        "exit_code": ctx.exit_code,
        "env_signature": _get_env_signature(),
        "timestamp": ts,
    }
    # No colons (invalid in Windows file names) and millisecond resolution plus a counter, so
    # two runs in the same second don't overwrite each other's record.
    stem = f"{ctx.producer_id}-{now.strftime('%Y-%m-%dT%H-%M-%S')}-{now.microsecond // 1000:03d}"
    path = os.path.join(runs_dir, f"{stem}.json")
    n = 2
    while os.path.exists(path):
        path = os.path.join(runs_dir, f"{stem}-{n}.json")
        n += 1
    with open(path, "w") as f:
        json.dump(record, f, indent=2)
