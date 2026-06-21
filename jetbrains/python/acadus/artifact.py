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
                script_path = os.path.relpath(script_path)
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


def _write_run_record(ctx):
    os.makedirs(os.path.join(".acadus", "runs"), exist_ok=True)
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")
    filename = f"{ctx.producer_id}-{ts}.json"
    record = {
        "producer_id": ctx.producer_id,
        "script": ctx.script,
        "inputs": ctx.inputs,
        "artifacts": ctx.artifacts,
        "exit_code": ctx.exit_code,
        "env_signature": _get_env_signature(),
        "timestamp": ts,
    }
    path = os.path.join(".acadus", "runs", filename)
    with open(path, "w") as f:
        json.dump(record, f, indent=2)
