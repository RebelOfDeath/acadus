"""Producers run with real tools. Marked `lang`: opt in with `pytest -m lang`; never part of CI.

R runs through the `Rscript` on PATH. Julia, Octave, and the Cargo and Make builds run in Docker images (`julia:1.11`,
`gnuoctave/octave`, `rust:1`, `gcc`), which are pulled on first use. A test is skipped when its tool or image is missing.
Stata and MATLAB are licensed, so they only have the fakes of `test_languages_run.py`.
"""
import json
import re
import shutil
import subprocess

import pytest

from acadus_exp import cli

pytestmark = pytest.mark.lang


def run_cli(capsys, *argv):
    code = cli.main(["-q", *argv])
    out = capsys.readouterr().out
    return code, json.loads(out.strip().splitlines()[-1])


def stdout_of(exp, out):
    return (exp.root / ".acadus" / "runs" / out["stdout_file"]).read_text()


def need_docker(image: str, platform: str | None = None) -> None:
    if shutil.which("docker") is None:
        pytest.skip("docker is not installed")
    if subprocess.run(["docker", "info", "--format", "{{.ServerVersion}}"], capture_output=True).returncode != 0:
        pytest.skip("the docker daemon is not running")
    if subprocess.run(["docker", "image", "inspect", image], capture_output=True).returncode == 0:
        return
    try:
        res = subprocess.run(["docker", "pull", "--quiet", *(["--platform", platform] if platform else []), image], capture_output=True, text=True, timeout=1500)
    except subprocess.TimeoutExpired:
        pytest.skip(f"pulling {image} took too long")
    if res.returncode != 0:
        pytest.skip(f"cannot pull {image}: {res.stderr.strip()[-100:]}")


@pytest.fixture
def docker_target(exp, monkeypatch):
    monkeypatch.setenv("XDG_CACHE_HOME", str(exp.root.parent / "cache"))

    def use(image: str, platform: str | None = None) -> None:
        """A docker target on `image`; `platform` is for an image that exists for one architecture only (run emulated)."""
        need_docker(image, platform)
        extra = f", extra_args: [--platform, {platform}]" if platform else ""
        exp.compute(f"targets:\n  c: {{host: local, scheduler: direct, env: {{kind: docker, image: \"{image}\"{extra}}}}}\ndefault: c\n")

    return use


# R, with the Rscript of this machine ------------------------------------------------------------------

R_SCRIPT = """\
args <- commandArgs(trailingOnly = TRUE)
n <- as.integer(Sys.getenv("ACADUS_PARAM_N"))
cat("n =", n, "args =", args, "\\n")
dir.create("results", showWarnings = FALSE)
writeLines(as.character(n * 2), "results/double.txt")
"""


@pytest.fixture
def rscript(exp):
    path = shutil.which("Rscript")
    if path is None:
        pytest.skip("Rscript is not on PATH")
    exp.interpreter = path
    return path


def test_rscript_runs_a_producer_and_the_identity_has_its_version(exp, rscript, capsys):
    exp.manifest("""\
        version: 2
        producers:
          - id: r
            run: {kind: r, script: analysis/double.R, args: [x]}
            params: {n: {default: 4, type: int}}
            artifacts:
              - {id: double, kind: value, path: results/double.txt}
        """)
    exp.write("analysis/double.R", R_SCRIPT)
    exp.write("renv.lock", "{}\n")
    code, out = run_cli(capsys, "run", "r", "--param", "n=21")
    assert code == 0 and out["state"] == "finished", out
    assert stdout_of(exp, out).startswith("n = 21 args = x --n 21")
    assert (exp.root / "results" / "double.txt").read_text().strip() == "42"
    real = subprocess.run([rscript, "--version"], capture_output=True, text=True)
    version = re.search(r"version (\d+(?:\.\d+)+)", real.stdout + real.stderr).group(1)
    rec = exp.record(out["run_id"])
    assert rec["environment_identity"]["identity"].endswith(f";r={version}") and "lock=sha256:" in rec["environment_identity"]["identity"]
    assert set(rec["outputs_hash"]) == {"double"}


def test_a_failing_r_script_fails_the_run(exp, rscript, capsys):
    exp.manifest("version: 2\nproducers:\n  - id: r\n    run: {kind: r, script: bad.R}\n    artifacts: []\n")
    exp.write("bad.R", 'stop("this script fails")\n')
    code, out = run_cli(capsys, "run", "r")
    assert code != 0 and out["state"] == "failed" and out["exit_code"] == 1
    assert "this script fails" in (exp.root / ".acadus" / "runs" / out["stderr_file"]).read_text()


# Julia and Octave, in their Docker images -------------------------------------------------------------

def test_julia_runs_in_its_image_and_the_identity_is_the_image(exp, docker_target, capsys):
    docker_target("julia:1.11")
    exp.manifest("""\
        version: 2
        producers:
          - id: j
            run: {kind: julia, script: src/main.jl}
            env: {JULIA_DEPOT_PATH: /tmp/julia}
            artifacts:
              - {id: out, kind: value, path: out.txt}
        """)
    exp.write("src/main.jl", 'println("julia ", VERSION)\nwrite("out.txt", "ok")\n')
    code, out = run_cli(capsys, "run", "j")
    assert code == 0 and out["state"] == "finished", out
    assert stdout_of(exp, out).startswith("julia 1.11")
    rec = exp.record(out["run_id"])
    assert rec["environment_identity"]["kind"] == "docker" and rec["environment_identity"]["identity"].startswith("image=sha256:")
    assert rec["command"][-3:] == ["julia", "--project=.", "src/main.jl"]


def test_octave_runs_in_its_image(exp, docker_target, capsys):
    docker_target("gnuoctave/octave:9.4.0", platform="linux/amd64")  # the image has no arm64 build
    exp.manifest("""\
        version: 2
        producers:
          - id: o
            run: {kind: octave, script: src/main.m}
            params: {n: {default: 3, type: int}}
            artifacts:
              - {id: out, kind: value, path: out.txt}
        """)
    exp.write("src/main.m", "n = str2double(getenv('ACADUS_PARAM_N'));\nprintf('octave %d\\n', n * 2);\nfid = fopen('out.txt', 'w'); fprintf(fid, '%d', n); fclose(fid);\n")
    code, out = run_cli(capsys, "run", "o", "--param", "n=8")
    assert code == 0 and out["state"] == "finished", out
    assert "octave 16" in stdout_of(exp, out)
    assert exp.record(out["run_id"])["environment_identity"]["identity"].startswith("image=sha256:")


# Builds, in Docker images -----------------------------------------------------------------------------

def test_cargo_builds_in_the_image_and_the_binary_runs(exp, docker_target, capsys):
    docker_target("rust:1")
    exp.manifest("""\
        version: 2
        producers:
          - id: sim
            run:
              kind: command
              build: [cargo, build, --release]
              argv: [target/release/simulate]
              toolchain: [[cargo, --version], [rustc, --version]]
            env: {CARGO_HOME: /tmp/cargo}
            inputs: [src/**, Cargo.toml, Cargo.lock]
            artifacts:
              - {id: out, kind: value, path: out.txt}
        """)
    exp.write("Cargo.toml", '[package]\nname = "simulate"\nversion = "0.1.0"\nedition = "2021"\n')
    exp.write("Cargo.lock", 'version = 3\n\n[[package]]\nname = "simulate"\nversion = "0.1.0"\n')
    exp.write("src/main.rs", 'fn main() { println!("simulated"); std::fs::write("out.txt", "42").unwrap(); }\n')
    code, out = run_cli(capsys, "run", "sim")
    assert code == 0 and out["state"] == "finished", out
    assert stdout_of(exp, out).strip().endswith("simulated")
    assert (exp.root / "target" / "release" / "simulate").exists()
    assert exp.record(out["run_id"])["environment_identity"]["identity"].startswith("image=sha256:")  # the image pins the compilers


def test_a_cargo_build_error_is_build_failed(exp, docker_target, capsys):
    docker_target("rust:1")
    exp.manifest("version: 2\nproducers:\n  - id: sim\n    run: {kind: command, build: [cargo, build], argv: [target/debug/simulate]}\n    env: {CARGO_HOME: /tmp/cargo}\n    artifacts: []\n")
    exp.write("Cargo.toml", '[package]\nname = "simulate"\nversion = "0.1.0"\nedition = "2021"\n')
    exp.write("src/main.rs", "fn main() { this does not compile }\n")
    code, out = run_cli(capsys, "run", "sim")
    assert code != 0 and out["code"] == "build-failed" and out["state"] == "failed"
    assert "error" in (exp.root / ".acadus" / "runs" / out["stderr_file"]).read_text()


def test_make_builds_c_in_the_gcc_image(exp, docker_target, capsys):
    docker_target("gcc:14")
    exp.manifest("""\
        version: 2
        producers:
          - id: sim
            run: {kind: command, build: [make], argv: [./sim], toolchain: [[gcc, --version], [make, --version]]}
            inputs: [Makefile, src/**]
            artifacts: []
        """)
    exp.write("Makefile", "sim: src/main.c\n\tgcc -O2 -o sim src/main.c\n")
    exp.write("src/main.c", '#include <stdio.h>\nint main(void) { puts("hello from c"); return 0; }\n')
    code, out = run_cli(capsys, "run", "sim")
    assert code == 0 and out["state"] == "finished", out
    assert "hello from c" in stdout_of(exp, out)


def test_a_local_build_with_the_toolchain_of_this_machine(exp, capsys):
    cc = shutil.which("cc") or shutil.which("gcc") or shutil.which("clang")
    if cc is None or shutil.which("make") is None:
        pytest.skip("no C compiler or make on PATH")
    exp.manifest(f"""\
        version: 2
        producers:
          - id: sim
            run: {{kind: command, build: [make], argv: [./sim], toolchain: [[{cc}, --version]]}}
            inputs: [Makefile, src/**]
            artifacts: []
        """)
    exp.write("Makefile", f"sim: src/main.c\n\t{cc} -O2 -o sim src/main.c\n")
    exp.write("src/main.c", '#include <stdio.h>\nint main(void) { puts("hello from c"); return 0; }\n')
    code, out = run_cli(capsys, "run", "sim")
    assert code == 0 and out["state"] == "finished", out
    identity = exp.record(out["run_id"])["environment_identity"]["identity"]
    assert "tool1=" in identity and "hello from c" in stdout_of(exp, out)
