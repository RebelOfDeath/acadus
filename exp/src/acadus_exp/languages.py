"""The script languages besides Python (`r`, `julia`, `matlab`, `octave`, `stata`) and the toolchain of a `command` producer.

Three things live here, all of them about what a run's environment identity says for these producers:

- `LANGUAGES` describes each language: its default interpreter, the command that prints its version, how to
  read the version, and the lock files that are hashed into `lock=`.
- `probe_language` runs the version probe through the target's environment (so a `venv`, a `conda`
  environment, or loaded modules apply) and hashes the lock file in the code directory.
- `probe_toolchain` runs the `toolchain` commands of a `command` producer, one version line each, for the
  `tool1=...`, `tool2=...` pairs of the identity.

A container environment keeps `image=<digest>`: its image pins the interpreter and the compilers, so nothing
is probed inside it.
"""
from __future__ import annotations

import posixpath
import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass

from .interfaces import AcadusExpPluginError, Command, HostError
from .manifest import LANGUAGE_KINDS

CONTAINER_KINDS = ("docker", "podman", "apptainer")
STATA_CANDIDATES = ("stata-mp", "stata-se", "stata")
PROBE_TIMEOUT = 300
SLOW_PROBE_TIMEOUT = 900  # MATLAB starts its desktop runtime for every call


@dataclass(frozen=True)
class Language:
    kind: str
    label: str
    interpreter: str  # the default executable
    version_args: tuple[str, ...]  # appended to the interpreter
    version_pattern: re.Pattern | None  # group 1 is the version; None: the last non-empty line of the output
    lock_files: tuple[str, ...]  # the first one that exists is hashed
    timeout: int = PROBE_TIMEOUT


LANGUAGES: dict[str, Language] = {
    "r": Language("r", "R", "Rscript", ("--version",), re.compile(r"\bversion\s+(\d+(?:\.\d+)+\S*)"), ("renv.lock",)),
    "julia": Language("julia", "Julia", "julia", ("--version",), re.compile(r"\bversion\s+(\d+(?:\.\d+)+\S*)"), ("Manifest.toml", "JuliaManifest.toml")),
    "matlab": Language("matlab", "MATLAB", "matlab", ("-batch", "disp(version)"), None, (), SLOW_PROBE_TIMEOUT),
    "octave": Language("octave", "Octave", "octave", ("--version",), re.compile(r"\bversion\s+(\d+(?:\.\d+)+\S*)"), ()),
    "stata": Language("stata", "Stata", STATA_CANDIDATES[0], (), None, ()),
}
assert tuple(LANGUAGES) == LANGUAGE_KINDS


def identity_value(text: str) -> str:
    """A tool's output as the value of an identity pair: one line, with `;` (the pair separator) replaced."""
    return " ".join(text.split()).replace(";", "_")


def wrapped_argv(wrapped) -> list[str]:
    """The argv that runs a `WrappedCommand` in one shell when it has prelude lines (`module load ...`)."""
    argv = list(wrapped.argv)
    if not wrapped.prelude:
        return argv
    return ["bash", "-c", "set -e\n" + "\n".join(wrapped.prelude) + '\nexec "$@"', "acadus", *argv]


def run_in_environment(backend, argv: Sequence[str], *, cwd: str | None, timeout: float):
    """Runs `argv` on the target's host inside its environment (without a container's run directory)."""
    wrapped = backend.env.wrap(Command(tuple(argv), {}, None, ()), run_dir=cwd or "")
    return backend.host.run(wrapped_argv(wrapped), cwd=cwd, env=dict(wrapped.env) or None, timeout=timeout)


def parse_version(language: Language, text: str) -> str | None:
    if language.version_pattern is not None:
        m = language.version_pattern.search(text)
        return m.group(1) if m else None
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    return lines[-1] if lines else None


def find_stata(backend, cwd: str | None) -> str:
    """The first of `stata-mp`, `stata-se`, `stata` that the target's environment can run, else `stata-mp`.

    Not used for a container, whose image decides what exists inside it."""
    if backend.env.kind in CONTAINER_KINDS:
        return STATA_CANDIDATES[0]
    for name in STATA_CANDIDATES:
        try:
            res = run_in_environment(backend, ["bash", "-c", 'command -v "$1" >/dev/null 2>&1', "acadus", name], cwd=cwd, timeout=60)
        except (HostError, AcadusExpPluginError):
            continue
        if res.returncode == 0:
            return name
    return STATA_CANDIDATES[0]


def _lock_hash(host, code_dir: str | None, names: Sequence[str]) -> tuple[str | None, str | None]:
    from .environments import file_hash_on_host
    if not code_dir:
        return None, None
    for name in names:
        digest = file_hash_on_host(host, posixpath.join(code_dir, name))
        if digest:
            return digest, name
    return None, None


def probe_language(backend, kind: str, interpreter: str, *, version_override: str | None, cwd: str | None) -> dict:
    """The environment identity of a producer of language `kind`: `interpreter_version`, `lockfile_hash`,
    and informational `lock_source`, `interpreter_path`, and `problem` (set when the version is unknown).

    `version_override` is the version a person declared (the `interpreter_version` of a Stata run block)."""
    language = LANGUAGES[kind]
    out: dict[str, str | None] = {"interpreter_version": None, "lockfile_hash": None, "lock_source": None}
    out["lockfile_hash"], source = _lock_hash(backend.host, backend.code_dir, language.lock_files)
    out["lock_source"] = source
    if kind == "stata":
        if version_override:
            out["interpreter_version"] = identity_value(version_override)
        else:
            out["problem"] = "Stata's version cannot be read in batch mode; set `interpreter_version` in the run block to record it"
        return out
    try:
        res = run_in_environment(backend, [interpreter, *language.version_args], cwd=cwd, timeout=language.timeout)
    except (HostError, AcadusExpPluginError) as e:
        out["problem"] = f"cannot run '{interpreter}' to read the {language.label} version: {e}"
        return out
    text = res.stdout if kind == "matlab" else f"{res.stdout}\n{res.stderr}"  # R printed its version on stderr before 4.2
    if res.returncode != 0:
        tail = (res.stderr or res.stdout).strip().splitlines()
        out["problem"] = f"'{interpreter} {' '.join(language.version_args)}' failed: {tail[-1] if tail else 'exit ' + str(res.returncode)}"
        return out
    version = parse_version(language, text)
    if version is None:
        first = next((line.strip() for line in text.splitlines() if line.strip()), "")
        out["problem"] = f"no {language.label} version in the output of '{interpreter} {' '.join(language.version_args)}'" + (f" (it printed '{first[:80]}')" if first else "")
        return out
    out["interpreter_version"] = identity_value(version)
    return out


def probe_toolchain(backend, toolchain: Sequence[Sequence[str]], *, cwd: str | None,
                    progress: Callable[[str], None] = lambda m: None) -> tuple[dict[str, str], list[str]]:
    """Runs each toolchain command and returns `{"tool1": first line, ...}` and the problems.

    The first non-empty line of stdout counts, else of stderr (`java -version` prints there). A command that does not
    run gives `unknown` for its pair and a problem."""
    pairs: dict[str, str] = {}
    problems: list[str] = []
    for i, argv in enumerate(toolchain, start=1):
        key = f"tool{i}"
        shown = " ".join(argv)
        try:
            res = run_in_environment(backend, argv, cwd=cwd, timeout=PROBE_TIMEOUT)
        except (HostError, AcadusExpPluginError) as e:
            pairs[key] = "unknown"
            problems.append(f"toolchain command {i} ('{shown}') did not run: {e}")
            continue
        text = next((line for line in res.stdout.splitlines() if line.strip()), None) or next((line for line in res.stderr.splitlines() if line.strip()), None)
        if res.returncode != 0 or text is None:
            pairs[key] = "unknown"
            reason = f"exit {res.returncode}" if res.returncode != 0 else "it printed nothing"
            problems.append(f"toolchain command {i} ('{shown}') gave no version line ({reason})")
            continue
        pairs[key] = identity_value(text)
    return pairs, problems
