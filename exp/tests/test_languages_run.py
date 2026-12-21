"""Runs of producers in R, Julia, MATLAB, Octave, and Stata through fake interpreters, and of `command` producers with
`build` and `toolchain`. The fakes (see `langfakes.py`) run the script as Python, so no real tool is needed."""
import json
import sys

import langfakes
import pytest

from acadus_exp import cli, fingerprint


def run_cli(capsys, *argv):
    code = cli.main(["-q", *argv])
    out = capsys.readouterr().out
    return code, json.loads(out.strip().splitlines()[-1])


@pytest.fixture
def tools(exp, tmp_path, monkeypatch):
    """The `exp` project with fake interpreters on PATH."""
    bin_dir = tmp_path / "fakebin"
    langfakes.install(bin_dir)
    langfakes.put_on_path(monkeypatch, bin_dir, tmp_path / "calls")
    exp.calls = tmp_path / "calls"
    exp.bin = bin_dir
    return exp


def stdout_of(exp, out):
    return (exp.root / ".acadus" / "runs" / out["stdout_file"]).read_text()


def identity_of(exp, out):
    return exp.record(out["run_id"])["environment_identity"]


SCRIPT = """\
    import os
    print("ran", os.environ.get("ACADUS_PARAM_N"))
    os.makedirs("results", exist_ok=True)
    open("results/out.txt", "w").write("result")
"""


def project(exp, kind, script, extra=""):
    exp.manifest(f"""\
        version: 2
        producers:
          - id: p
            run: {{kind: {kind}, script: {script}{extra}}}
            params:
              n: {{default: 3, type: int}}
            artifacts:
              - {{id: out, kind: figure, path: results/out.txt}}
        """)
    exp.write(script, SCRIPT)


# R ---------------------------------------------------------------------------------------------------


def test_an_r_run_records_the_version_and_the_renv_lock(tools, capsys):
    project(tools, "r", "analysis/main.R")
    tools.write("renv.lock", '{"R": {"Version": "4.4.1"}}\n')
    code, out = run_cli(capsys, "run", "p", "--param", "n=5")
    assert code == 0 and out["state"] == "finished", out
    assert stdout_of(tools, out).strip() == "ran 5"
    rec = tools.record(out["run_id"])
    assert rec["command"][0].endswith("Rscript") and rec["command"][1:] == ["analysis/main.R", "--n", "5"]
    lock = fingerprint.hash_file(tools.root / "renv.lock")
    assert rec["environment_identity"] == {"kind": "bare", "identity": f"lock={lock};r=4.4.1", "details": {"lock_source": "renv.lock"}}
    assert "python_version" not in (rec.get("env_signature") or {}) and (rec["env_signature"] or {}).get("deps_hash") == lock
    assert set(rec["outputs_hash"]) == {"out"} and rec["inputs_hash"].startswith("sha256:")
    assert rec["script"] == "analysis/main.R"
    (call,) = langfakes.calls(tools.calls)
    assert call["env"] == {"ACADUS_PARAM_N": "5"}


def test_the_r_script_is_a_fingerprint_input(tools, capsys):
    project(tools, "r", "analysis/main.R")
    a = run_cli(capsys, "run", "p")[1]
    tools.write("analysis/main.R", SCRIPT + "\nprint('changed')\n")
    b = run_cli(capsys, "run", "p")[1]
    assert tools.record(a["run_id"])["inputs_hash"] != tools.record(b["run_id"])["inputs_hash"]


def test_a_changed_lock_file_changes_the_identity_and_the_inputs_hash(tools, capsys):
    project(tools, "r", "analysis/main.R")
    tools.write("renv.lock", "one\n")
    a = run_cli(capsys, "run", "p")[1]
    tools.write("renv.lock", "two\n")
    b = run_cli(capsys, "run", "p")[1]
    ra, rb = tools.record(a["run_id"]), tools.record(b["run_id"])
    assert ra["environment_identity"]["identity"] != rb["environment_identity"]["identity"] and ra["inputs_hash"] != rb["inputs_hash"]


def test_without_a_lock_file_the_identity_is_the_version_alone(tools, capsys):
    project(tools, "r", "analysis/main.R")
    out = run_cli(capsys, "run", "p")[1]
    assert identity_of(tools, out) == {"kind": "bare", "identity": "r=4.4.1"}


def test_an_explicit_interpreter_is_used_and_probed(tools, capsys):
    project(tools, "r", "analysis/main.R", f", interpreter: {tools.bin}/Rscript")
    out = run_cli(capsys, "run", "p")[1]
    assert out["state"] == "finished" and tools.record(out["run_id"])["command"][0] == f"{tools.bin}/Rscript"


def test_a_version_that_cannot_be_read_is_unknown_with_a_problem(tools, capsys, monkeypatch):
    project(tools, "r", "analysis/main.R")
    monkeypatch.setenv("FAKE_VERSION_FAILS", "1")
    out = run_cli(capsys, "run", "p")[1]
    assert out["state"] == "finished"  # the version probe fails, the script (a fake) runs
    ident = identity_of(tools, out)
    assert ident["identity"] == "r=unknown" and "no license" in ident["details"]["problem"]


def test_a_missing_interpreter_fails_the_run_not_the_start(tools, capsys, monkeypatch):
    project(tools, "r", "analysis/main.R", ", interpreter: /nonexistent/Rscript")
    code, out = run_cli(capsys, "run", "p")
    assert code != 0 and out["status"] == "failure" and out["code"] == "interpreter-missing"


def test_a_missing_script_is_reported_before_the_run_starts(tools, capsys):
    project(tools, "r", "analysis/main.R")
    (tools.root / "analysis" / "main.R").unlink()
    code, out = run_cli(capsys, "run", "p")
    assert code != 0 and out["code"] == "script-missing" and not tools.run_ids()


# Julia -----------------------------------------------------------------------------------------------


def test_a_julia_run_uses_the_project_and_the_manifest(tools, capsys):
    project(tools, "julia", "src/main.jl")
    tools.write("Manifest.toml", "julia_version = \"1.11.2\"\n")
    out = run_cli(capsys, "run", "p")[1]
    assert out["state"] == "finished"
    rec = tools.record(out["run_id"])
    assert rec["command"][1:3] == ["--project=.", "src/main.jl"]
    lock = fingerprint.hash_file(tools.root / "Manifest.toml")
    assert rec["environment_identity"]["identity"] == f"julia=1.11.2;lock={lock}"


def test_julia_falls_back_to_julia_manifest_toml(tools, capsys):
    project(tools, "julia", "src/main.jl")
    tools.write("JuliaManifest.toml", "x = 1\n")
    out = run_cli(capsys, "run", "p")[1]
    lock = fingerprint.hash_file(tools.root / "JuliaManifest.toml")
    assert identity_of(tools, out)["identity"] == f"julia=1.11.2;lock={lock}"
    tools.write("Manifest.toml", "y = 2\n")  # the first name wins when both exist
    out = run_cli(capsys, "run", "p")[1]
    assert identity_of(tools, out)["identity"] == f"julia=1.11.2;lock={fingerprint.hash_file(tools.root / 'Manifest.toml')}"


# Octave and MATLAB -----------------------------------------------------------------------------------


def test_an_octave_run(tools, capsys):
    project(tools, "octave", "src/main.m")
    out = run_cli(capsys, "run", "p", "--param", "n=7")
    assert out[0] == 0 and out[1]["state"] == "finished"
    rec = tools.record(out[1]["run_id"])
    assert rec["command"][1:] == ["--no-gui", "--quiet", "src/main.m", "--n", "7"]
    assert rec["environment_identity"]["identity"] == "octave=9.2.0"


def test_a_matlab_run_gets_parameters_through_the_environment_only(tools, capsys):
    project(tools, "matlab", "src/main.m")
    out = run_cli(capsys, "run", "p", "--param", "n=9")[1]
    assert out["state"] == "finished" and stdout_of(tools, out).strip() == "ran 9"
    rec = tools.record(out["run_id"])
    assert rec["command"][1:] == ["-batch", "run('src/main.m')"]
    assert rec["environment_identity"]["identity"] == "matlab=24.2.0.2740171 (R2024b) Update 1"
    (call,) = langfakes.calls(tools.calls)
    assert call["argv"] == ["-batch", "run('src/main.m')"] and call["env"] == {"ACADUS_PARAM_N": "9"}


# Stata -----------------------------------------------------------------------------------------------

STATA_OK = """\
    log.write("running\\n. display 1\\n1\\n")
    import os
    os.makedirs("results", exist_ok=True)
    open("results/out.txt", "w").write("result")
"""
STATA_FAIL = """\
    log.write(". regress y x\\nvariable y not found\\nr(111);\\n")
"""


def stata_project(exp, do=STATA_OK, extra=""):
    exp.manifest(f"""\
        version: 2
        producers:
          - id: s
            run: {{kind: stata, script: do/main.do{extra}}}
            artifacts:
              - {{id: out, kind: figure, path: results/out.txt}}
        """)
    exp.write("do/main.do", do)


def test_a_stata_run_has_the_log_as_its_stdout_and_an_unknown_version(tools, capsys):
    stata_project(tools)
    code, out = run_cli(capsys, "run", "s")
    assert code == 0 and out["state"] == "finished", out
    assert stdout_of(tools, out) == "running\n. display 1\n1\n"
    rec = tools.record(out["run_id"])
    assert rec["command"][1:] == ["-b", "do", "do/main.do"] and rec["command"][0].endswith("stata-mp")
    assert rec["environment_identity"]["identity"] == "stata=unknown"
    assert "interpreter_version" in rec["environment_identity"]["details"]["problem"]


def test_a_declared_stata_version_is_recorded(tools, capsys):
    stata_project(tools, extra=", interpreter_version: '18.0'")
    out = run_cli(capsys, "run", "s")[1]
    assert identity_of(tools, out) == {"kind": "bare", "identity": "stata=18.0"}


def test_a_do_file_that_fails_fails_the_run_though_stata_exits_zero(tools, capsys):
    stata_project(tools, STATA_FAIL)
    code, out = run_cli(capsys, "run", "s")
    assert code != 0 and out["status"] == "failure" and out["state"] == "failed"
    assert out["code"] == "stata-error" and out["reason"] == "stata-error: Stata stopped with r(111);"
    rec = tools.record(out["run_id"])
    assert rec["state"] == "failed" and rec["exit_code"] == 1 and rec["failure"] == "stata-error"
    assert rec["failure_detail"] == "Stata stopped with r(111);"
    assert "variable y not found" in stdout_of(tools, out) and rec["stdout_hash"] == fingerprint.hash_file(tools.root / ".acadus" / "runs" / rec["stdout_file"])


def test_only_a_line_of_its_own_counts_as_a_stata_error(tools, capsys):
    stata_project(tools, 'log.write("the string r(111); inside a line is fine\\n  r(1);  \\n")\n')
    out = run_cli(capsys, "run", "s")[1]
    assert out["state"] == "failed"  # `  r(1);  ` is a whole line once trimmed, so this one is an error
    stata_project(tools, 'log.write("note: r(111); is not alone on this line\\n")\n')
    assert run_cli(capsys, "run", "s")[1]["state"] == "finished"


def test_a_stale_log_does_not_decide_the_next_run(tools, capsys):
    stata_project(tools, STATA_FAIL)
    assert run_cli(capsys, "run", "s")[1]["state"] == "failed"
    stata_project(tools, STATA_OK)
    out = run_cli(capsys, "run", "s")[1]
    assert out["state"] == "finished" and "r(111)" not in stdout_of(tools, out)


def test_a_run_without_a_stata_log_fails(tools, capsys):
    stata_project(tools, "log.close()\nimport os\nos.remove('main.log')\n")
    out = run_cli(capsys, "run", "s")[1]
    assert out["state"] == "failed" and out["code"] == "stata-error" and "wrote no log" in out["reason"]


def test_stata_falls_back_to_stata_se_and_then_stata(tools, capsys):
    (tools.bin / "stata-mp").unlink()
    stata_project(tools)
    out = run_cli(capsys, "run", "s")[1]
    assert tools.record(out["run_id"])["command"][0] == "stata-se"
    (tools.bin / "stata-se").unlink()
    out = run_cli(capsys, "run", "s")[1]
    assert tools.record(out["run_id"])["command"][0] == "stata"


def test_stata_parameters_are_environment_only(tools, capsys):
    tools.manifest("version: 2\nproducers:\n  - id: s\n    run: {kind: stata, script: do/main.do}\n    params: {n: 4}\n")
    tools.write("do/main.do", "log.write('ok\\n')\n")
    out = run_cli(capsys, "run", "s")[1]
    assert tools.record(out["run_id"])["command"][1:] == ["-b", "do", "do/main.do"]
    assert langfakes.calls(tools.calls)[0]["env"] == {"ACADUS_PARAM_N": "4"}


# command: build and toolchain ------------------------------------------------------------------------

CMD = f"""\
    version: 2
    producers:
      - id: sim
        run:
          kind: command
          build: BUILD
          argv: [{sys.executable}, -c, "import os; print('built' if os.path.exists('sim.bin') else 'NOT BUILT'); open('result.txt','w').write('r')"]
        inputs: [src/**]
        artifacts:
          - {{id: res, kind: figure, path: result.txt}}
"""


def command_project(exp, build, extra=""):
    exp.manifest(CMD.replace("BUILD", build).replace("        inputs:", extra + "        inputs:"))
    exp.write("src/a.c", "int main(){}\n")


def test_the_build_runs_first_in_the_same_directory(tools, capsys):
    command_project(tools, f'[{sys.executable}, -c, "open(\'sim.bin\', \'w\').write(\'x\'); print(\'compiling\')"]')
    code, out = run_cli(capsys, "run", "sim")
    assert code == 0 and out["state"] == "finished", out
    assert stdout_of(tools, out).splitlines() == ["compiling", "built"]
    rec = tools.record(out["run_id"])
    assert set(rec["outputs_hash"]) == {"res"}  # the built file is not an artifact
    assert rec["environment_identity"]["identity"].startswith("python=")  # no toolchain: the identity of a command producer as before


def test_a_build_given_as_a_shell_string(tools, capsys):
    command_project(tools, "'echo building && touch sim.bin'")
    out = run_cli(capsys, "run", "sim")[1]
    assert out["state"] == "finished" and stdout_of(tools, out).splitlines() == ["building", "built"]


def test_a_failing_build_fails_the_run_with_build_failed_and_never_starts_the_command(tools, capsys):
    command_project(tools, "'echo compiling; echo \"error: no such file\" >&2; exit 3'")
    code, out = run_cli(capsys, "run", "sim")
    assert code != 0 and out["status"] == "failure" and out["state"] == "failed"
    assert out["code"] == "build-failed" and out["reason"] == "build-failed: the build exited with code 3" and out["exit_code"] == 3
    rec = tools.record(out["run_id"])
    assert rec["state"] == "failed" and rec["exit_code"] == 3 and rec["failure"] == "build-failed"
    runs = tools.root / ".acadus" / "runs"
    assert (runs / rec["stdout_file"]).read_text() == "compiling\n" and "no such file" in (runs / rec["stderr_file"]).read_text()
    assert not (tools.root / "result.txt").exists()
    assert rec["outputs_hash"] == {}


def test_a_build_that_cannot_start_is_a_failed_build(tools, capsys):
    command_project(tools, "[/nonexistent/compiler, -O2]")
    out = run_cli(capsys, "run", "sim")[1]
    assert out["state"] == "failed" and out["code"] == "build-failed" and out["exit_code"] == 127


def test_toolchain_lines_join_the_identity_in_order(tools, capsys):
    tools.write("bin/cc", f"#!{sys.executable}\nprint('cc 14.2.0; flags=a')\n")
    tools.write("bin/ld", f"#!{sys.executable}\nimport sys\nprint('ld 2.43', file=sys.stderr)\n")
    for name in ("cc", "ld"):
        (tools.root / "bin" / name).chmod(0o755)
    command_project(tools, "'touch sim.bin'", extra=f"          toolchain: [[{tools.root}/bin/cc, --version], [{tools.root}/bin/ld, --version]]\n")
    out = run_cli(capsys, "run", "sim")[1]
    assert out["state"] == "finished", out
    ident = identity_of(tools, out)
    pairs = dict(p.split("=", 1) for p in ident["identity"].split(";"))
    assert pairs["tool1"] == "cc 14.2.0_ flags=a" and pairs["tool2"] == "ld 2.43" and pairs["python"].startswith("3.")
    assert "tool1" not in ident.get("details", {})


def test_a_new_compiler_makes_the_run_stale(tools, capsys):
    tools.write("bin/cc", f"#!{sys.executable}\nprint('cc 14.2.0')\n")
    (tools.root / "bin" / "cc").chmod(0o755)
    command_project(tools, "'touch sim.bin'", extra=f"          toolchain: [[{tools.root}/bin/cc]]\n")
    a = run_cli(capsys, "run", "sim")[1]
    tools.write("bin/cc", f"#!{sys.executable}\nprint('cc 15.0.0')\n")
    b = run_cli(capsys, "run", "sim")[1]
    ra, rb = tools.record(a["run_id"]), tools.record(b["run_id"])
    assert ra["inputs_hash"] != rb["inputs_hash"] and "tool1=cc 14.2.0" in ra["environment_identity"]["identity"]


def test_a_toolchain_command_that_does_not_run_is_unknown_with_a_problem(tools, capsys):
    command_project(tools, "'touch sim.bin'", extra="          toolchain: [[/nonexistent/cc, --version]]\n")
    out = run_cli(capsys, "run", "sim")[1]
    ident = identity_of(tools, out)
    assert "tool1=unknown" in ident["identity"] and "/nonexistent/cc" in ident["details"]["problem"]


def test_a_command_producer_without_toolchain_keeps_its_identity(tools, capsys):
    tools.manifest(f"version: 2\nproducers:\n  - id: c\n    run: {{kind: command, argv: [{sys.executable}, -c, 'pass']}}\n")
    out = run_cli(capsys, "run", "c")[1]
    ident = identity_of(tools, out)
    assert set(dict(p.split("=", 1) for p in ident["identity"].split(";"))) == {"python"} and set(ident["details"]) == {"interpreter_path"}
