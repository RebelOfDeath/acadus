"""Fake interpreters for the language tests: executables on a temporary PATH.

Each fake answers its version probe the way the real tool does (R on stderr, Julia and Octave on stdout, MATLAB
through `disp(version)`) and, when it is run on a script, executes that script as Python with `log` (a file named
after the script, as Stata writes one) in scope. It appends one JSON line per call to `calls.jsonl` in the folder named by
`FAKE_CALLS`, so a test can see the command line and the parameters it received.
"""
import os
import stat
import sys
import textwrap
from pathlib import Path

TEMPLATE = '''\
#!@PYTHON@
import json, os, sys
args = sys.argv[1:]
VERSION = @VERSION@
STREAM = @STREAM@
VERSION_ARGS = @VERSION_ARGS@
if args == VERSION_ARGS:
    if os.environ.get("FAKE_VERSION_FAILS"):
        print("no license", file=sys.stderr)
        sys.exit(3)
    print(VERSION, file=sys.stderr if STREAM == "stderr" else sys.stdout)
    sys.exit(0)
script = @SCRIPT@
env = {k: v for k, v in os.environ.items() if k.startswith("ACADUS_PARAM_")}
with open(os.path.join(os.environ["FAKE_CALLS"], "calls.jsonl"), "a") as f:
    f.write(json.dumps({"tool": @NAME@, "argv": args, "cwd": os.getcwd(), "env": env}) + "\\n")
stem = os.path.splitext(os.path.basename(script))[0]
log = open(stem + ".log", "w") if @LOG@ else None
exec(compile(open(script).read(), script, "exec"))
if log:
    log.close()
'''

FAKES = {
    # name: (version output, stream, version args, expression for the script argument, writes a Stata-style log)
    "Rscript": ("R scripting front-end version 4.4.1 (2024-06-14)", "stderr", ["--version"], "args[0]", False),
    "julia": ("julia version 1.11.2", "stdout", ["--version"], "args[1]", False),
    "octave": ("GNU Octave, version 9.2.0", "stdout", ["--version"], "args[2]", False),
    "matlab": ("24.2.0.2740171 (R2024b) Update 1", "stdout", ["-batch", "disp(version)"], "args[1][5:-2]", False),
    "stata-mp": ("", "stdout", ["-q", "-b"], "args[2]", True),
    "stata-se": ("", "stdout", ["-q", "-b"], "args[2]", True),
    "stata": ("", "stdout", ["-q", "-b"], "args[2]", True),
}


def install(bin_dir: Path, *names: str) -> None:
    """Writes the fakes `names` (default: all) into `bin_dir`."""
    bin_dir.mkdir(parents=True, exist_ok=True)
    for name in names or FAKES:
        version, stream, version_args, script_expr, writes_log = FAKES[name]
        path = bin_dir / name
        text = TEMPLATE
        for key, value in (("PYTHON", sys.executable), ("VERSION", repr(version)), ("STREAM", repr(stream)), ("VERSION_ARGS", repr(version_args)),
                           ("SCRIPT", script_expr), ("NAME", repr(name)), ("LOG", repr(writes_log))):
            text = text.replace(f"@{key}@", value)
        path.write_text(text, encoding="utf-8")
        path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


def calls(folder: Path) -> list[dict]:
    import json
    file = Path(folder) / "calls.jsonl"
    return [json.loads(line) for line in file.read_text().splitlines()] if file.exists() else []


def put_on_path(monkeypatch, bin_dir: Path, calls_dir: Path, *, keep: bool = True) -> None:
    """`bin_dir` first on PATH. Without `keep` only it and the system folders are on PATH, so a real tool cannot answer."""
    calls_dir.mkdir(parents=True, exist_ok=True)
    system = os.pathsep.join(p for p in ("/usr/bin", "/bin") if os.path.isdir(p))
    monkeypatch.setenv("PATH", str(bin_dir) + os.pathsep + (os.environ.get("PATH", "") if keep else system))
    monkeypatch.setenv("FAKE_CALLS", str(calls_dir))


def dedent(text: str) -> str:
    return textwrap.dedent(text)
