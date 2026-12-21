#!/usr/bin/env python3
"""Regenerates `cases.json` from the reference implementation.

    python fixtures/identity/generate.py          # from the exp folder, in its environment
    python fixtures/identity/generate.py --check  # exit 1 when cases.json differs

A case describes one producer of a language kind (`r`, `julia`, `matlab`, `octave`, `stata`) or a `command`
producer with a `toolchain`, the files of the project, and what each probe command prints. The expected identity
string is what `acadus_exp.languages` and `acadus_exp.runs.identity_record` make of it for a bare environment, the
steps of `probe_environment` in `acadus_exp.runs`. The cases (inputs) are written here by hand.
"""
from __future__ import annotations

import json
import sys
import tempfile
from pathlib import Path

from acadus_exp import languages
from acadus_exp.compute import EnvSpec
from acadus_exp.environments import VERSION_PROBE
from acadus_exp.environments.bare import BareEnvironment
from acadus_exp.hosts.local import LocalHost
from acadus_exp.interfaces import HostError, HostTimeout, RunResult
from acadus_exp.runs import Backend, identity_record

HERE = Path(__file__).resolve().parent
OUT = HERE / "cases.json"
NOISE = "Copyright (C) 2024 somebody\nThis is free software; see the source for copying conditions.\n"


class ScriptedHost(LocalHost):
    """A local host that answers the probe commands from a table and starts nothing else."""

    def __init__(self, probes):
        super().__init__()
        self.probes = {tuple(p["argv"]): p for p in probes}

    def run(self, argv, *, cwd=None, env=None, timeout=None, stdin=None):
        probe = self.probes.get(tuple(str(a) for a in argv))
        if probe is None or probe.get("start_error"):
            raise HostError(f"cannot start '{argv[0]}': No such file or directory")
        if probe.get("timed_out"):
            raise HostTimeout(f"'{argv[0]}' did not finish within {timeout:g} s and was stopped")
        return RunResult(probe.get("exit_code", 0), probe.get("stdout", ""), probe.get("stderr", ""))


def probe(argv, stdout="", stderr="", exit_code=0, **extra):
    out = {"argv": argv, "exit_code": exit_code, "stdout": stdout, "stderr": stderr}
    out.update(extra)
    return out


def case(name, description, kind, *, run=None, files=None, probes=(), python_version=None):
    return {"name": name, "description": description, "kind": kind, "run": run or {},
            "files": {n: {"text": t} for n, t in (files or {}).items()},
            "python_version": python_version, "probes": list(probes)}


def f(text):
    return text


CASES = [
    case("r-with-renv-lock", "R prints its version on standard error before 4.2; renv.lock is hashed", "r",
         files={"renv.lock": '{"R": {"Version": "4.4.1"}}\n'},
         probes=[probe(["Rscript", "--version"], stderr="R scripting front-end version 4.4.1 (2024-06-14)\n")]),
    case("r-version-on-stdout", "R 4.2 and later print the version on standard output; there is no lock file", "r",
         probes=[probe(["Rscript", "--version"], stdout="R scripting front-end version 4.5.0 (2025-04-11)\n")]),
    case("r-custom-interpreter", "the run block's interpreter is probed, not Rscript", "r", run={"interpreter": "/opt/R/4.3.3/bin/Rscript"},
         probes=[probe(["/opt/R/4.3.3/bin/Rscript", "--version"], stdout="R scripting front-end version 4.3.3 (2024-02-29)\n"),
                 probe(["Rscript", "--version"], stdout="R scripting front-end version 9.9.9 (never asked)\n")]),
    case("r-patched-build", "the version pattern takes the first word after 'version'", "r",
         probes=[probe(["Rscript", "--version"], stdout="R scripting front-end version 4.5.0 Patched (2025-04-01 r88000)\n")]),
    case("r-python-lock-files-ignored", "only renv.lock counts for R, not uv.lock", "r",
         files={"uv.lock": "x", "renv.lock": "renv"},
         probes=[probe(["Rscript", "--version"], stdout="R scripting front-end version 4.4.1 (2024-06-14)\n")]),
    case("r-version-not-in-output", "an unreadable version is unknown, and the lock file still counts", "r",
         files={"renv.lock": "{}"}, probes=[probe(["Rscript", "--version"], stdout="hello from a wrapper\n")]),
    case("r-probe-exits-nonzero", "a failing probe gives unknown", "r",
         probes=[probe(["Rscript", "--version"], stderr="no license\n", exit_code=3, stdout="R scripting front-end version 4.4.1\n")]),
    case("r-not-installed", "an interpreter that does not start gives unknown", "r", probes=[probe(["Rscript", "--version"], start_error=True)]),
    case("r-probe-times-out", "a probe that times out gives unknown", "r", probes=[probe(["Rscript", "--version"], timed_out=True)]),
    case("julia-with-manifest", "Julia sorts before lock", "julia", files={"Manifest.toml": "julia_version = \"1.11.2\"\n", "JuliaManifest.toml": "other"},
         probes=[probe(["julia", "--version"], stdout="julia version 1.11.2\n")]),
    case("julia-juliamanifest-fallback", "JuliaManifest.toml is hashed when Manifest.toml is missing", "julia", files={"JuliaManifest.toml": "[deps]\n"},
         probes=[probe(["julia", "--version"], stdout="julia version 1.10.5\n")]),
    case("julia-dev-build", "the rest of the word after the digits stays in the version", "julia",
         probes=[probe(["julia", "--version"], stdout="julia version 1.12.0-DEV.1234\n")]),
    case("octave", "Octave has no lock file", "octave", files={"renv.lock": "x", "Manifest.toml": "y"},
         probes=[probe(["octave", "--version"], stdout="GNU Octave, version 9.2.0\n" + NOISE)]),
    case("matlab-last-line", "MATLAB's answer is the last non-empty line of standard output", "matlab",
         probes=[probe(["matlab", "-batch", "disp(version)"], stdout="\nStarting the desktop runtime\n24.2.0.2740171 (R2024b) Update 1\n\n", stderr="warning: license server slow\n")]),
    case("matlab-whitespace-and-semicolon", "runs of whitespace become one space and ';' becomes '_'", "matlab",
         probes=[probe(["matlab", "-batch", "disp(version)"], stdout="9.13.0 \t (R2022b);  Update\u00a07\n")]),
    case("matlab-empty-output", "an empty answer is unknown", "matlab", probes=[probe(["matlab", "-batch", "disp(version)"], stdout="\n")]),
    case("matlab-custom-interpreter", "an interpreter given in the run block is the one probed", "matlab", run={"interpreter": "/Applications/MATLAB_R2024b.app/bin/matlab"},
         probes=[probe(["/Applications/MATLAB_R2024b.app/bin/matlab", "-batch", "disp(version)"], stdout="24.2.0.2740171 (R2024b) Update 1\n")]),
    case("stata-declared-version", "Stata is not probed; interpreter_version is the version", "stata", run={"interpreter_version": "18.0"}),
    case("stata-declared-version-sanitized", "the declared version gets the same whitespace and ';' rules", "stata", run={"interpreter_version": " 18.0  MP;4 cores "}),
    case("stata-no-version", "without interpreter_version the pair is stata=unknown", "stata"),
    case("command-toolchain-rust", "toolchain lines join the identity after python, in order", "command",
         run={"toolchain": [["cargo", "--version"], ["rustc", "--version"]]}, python_version="3.12.4",
         probes=[probe(["cargo", "--version"], stdout="cargo 1.83.0 (5ffbef321 2024-10-29)\n"),
                 probe(["rustc", "--version"], stdout="rustc 1.83.0 (90b35a623 2024-11-26)\n")]),
    case("command-toolchain-java-stderr", "java -version prints on standard error, so its first non-empty line counts", "command",
         run={"toolchain": [["java", "-version"]]}, python_version="3.11.9",
         probes=[probe(["java", "-version"], stderr='openjdk version "21.0.5" 2024-10-15\nOpenJDK Runtime Environment (build 21.0.5+11)\n')]),
    case("command-toolchain-stdout-preferred", "standard output wins over standard error when it has a line", "command",
         run={"toolchain": [["cc", "--version"]]}, python_version="3.12.4",
         probes=[probe(["cc", "--version"], stdout="\n\ncc (GCC) 14.2.0\nCopyright\n", stderr="note: something\n")]),
    case("command-toolchain-failures", "a command that fails or prints nothing is tool<N>=unknown", "command",
         run={"toolchain": [["gcc", "--version"], ["nvcc", "--version"], ["gfortran", "--version"], ["cmake", "--version"]]}, python_version="3.12.4",
         probes=[probe(["gcc", "--version"], start_error=True), probe(["nvcc", "--version"], stdout="nvcc 12\n", exit_code=1),
                 probe(["gfortran", "--version"]), probe(["cmake", "--version"], stdout="cmake version 3.31.2\n")]),
    case("command-toolchain-sanitized", "the line gets whitespace collapsed (no-break space too) and ';' replaced", "command",
         run={"toolchain": [["gcc", "--version"]]}, python_version="3.12.4",
         probes=[probe(["gcc", "--version"], stdout="gcc (Ubuntu 13.2.0-23ubuntu4; x)\u00a0 13.2.0\t\n")]),
    case("command-toolchain-sorted-as-text", "tool10 sorts before tool2, as text", "command",
         run={"toolchain": [["t", str(i)] for i in range(1, 12)]}, python_version="3.12.4",
         probes=[probe(["t", str(i)], stdout=f"tool {i}\n") for i in range(1, 12)]),
    case("command-toolchain-python-unknown", "a python that does not run is python=unknown next to the tools", "command",
         run={"toolchain": [["make", "--version"]]}, python_version=None,
         probes=[probe(["make", "--version"], stdout="GNU Make 4.4.1\n")]),
]


def expected(c) -> dict:
    with tempfile.TemporaryDirectory(prefix="acadus-identity-") as tmp:
        root = Path(tmp)
        for name, spec in c["files"].items():
            (root / name).write_text(spec["text"], encoding="utf-8")
        probes = list(c["probes"])
        if c["kind"] == "command":
            if c["python_version"] is not None:
                probes.append(probe(["python3", "-c", VERSION_PROBE], stdout=c["python_version"] + "\n"))
        host = ScriptedHost(probes)
        env = BareEnvironment(EnvSpec("bare", {}), host)
        backend = Backend(None, host, None, env, str(root))
        env.code_dir = str(root)
        run = c["run"]
        if c["kind"] in languages.LANGUAGES:
            interpreter = run.get("interpreter") or languages.LANGUAGES[c["kind"]].interpreter
            ident = languages.probe_language(backend, c["kind"], interpreter, version_override=run.get("interpreter_version"), cwd=str(root))
            lang = c["kind"]
        else:
            ident = dict(env.identity())
            tools, problems = languages.probe_toolchain(backend, run["toolchain"], cwd=str(root))
            ident.update(tools)
            if problems:
                ident["problem"] = "; ".join(filter(None, [ident.get("problem"), *problems]))
            lang = "python"
        record = identity_record("bare", ident, lang)
        return {"identity": record["identity"], "problem": "problem" in record.get("details", {})}


def build() -> dict:
    cases = []
    for c in CASES:
        out = dict(c)
        out["expect"] = expected(c)
        cases.append(out)
    return {
        "description": "Environment identity strings of the language kinds and of command producers with a toolchain, for a bare environment. "
                       "Generated by exp/fixtures/identity/generate.py; see README.md",
        "cases": cases,
    }


def render() -> str:
    return json.dumps(build(), indent=2, ensure_ascii=False) + "\n"


if __name__ == "__main__":
    text = render()
    if "--check" in sys.argv:
        sys.exit(0 if OUT.exists() and OUT.read_text(encoding="utf-8") == text else 1)
    OUT.write_text(text, encoding="utf-8")
    print(f"wrote {OUT} ({len(CASES)} cases)")
