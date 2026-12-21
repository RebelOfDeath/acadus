"""Language producers, builds, and the Stata log check on a remote target (`fakehost.FakeSsh`). `test_languages_slurm.py` has the Slurm side."""
import json
import sys

import langfakes
from acadus_exp import cli
from test_remote_pipeline import remote  # noqa: F401  (the fixture)

R_SCRIPT = "import os\nprint('remote', os.getcwd())\nopen('out.txt', 'w').write('x')\n"

MANIFEST = f"""\
version: 2
producers:
  - id: rr
    run: {{kind: r, script: analysis/main.R}}
    artifacts:
      - {{id: out, kind: figure, path: out.txt}}
  - id: st
    run: {{kind: stata, script: do/main.do}}
    artifacts: []
  - id: sim
    run:
      kind: command
      build: [{sys.executable}, -c, "open('sim.bin', 'w').write('b'); print('compiled on the host')"]
      argv: [{sys.executable}, -c, "import os; print('has binary:', os.path.exists('sim.bin')); open('out.txt', 'w').write('x')"]
      toolchain: [[{sys.executable}, --version]]
    inputs: [src/**]
    artifacts:
      - {{id: out, kind: figure, path: out.txt}}
  - id: bad
    run: {{kind: command, build: [{sys.executable}, -c, "import sys; print('no compiler'); sys.exit(2)"], argv: [{sys.executable}, -c, "open('ran', 'w')"]}}
    artifacts: []
"""


def go(exp, remote, tmp_path, monkeypatch):  # noqa: F811
    bin_dir = tmp_path / "fakebin"
    langfakes.install(bin_dir)
    langfakes.put_on_path(monkeypatch, bin_dir, tmp_path / "calls")
    exp.manifest(MANIFEST)
    exp.write("analysis/main.R", R_SCRIPT)
    exp.write("do/main.do", "log.write('stata ran\\n')\n")
    exp.write("src/a.c", "x\n")
    exp.write("renv.lock", "{}\n")
    exp.write(".gitignore", "out.txt\n.acadus/jobs/\n.acadus/work/\n.acadus/runs/\n")
    remote.set_target("")
    exp.commit_all()


def run(capsys, producer):
    code = cli.main(["-q", "run", producer, "--target", "rt"])
    return code, json.loads(capsys.readouterr().out.strip().splitlines()[-1])


def text(exp, out, stream="stdout_file"):
    return (exp.root / ".acadus" / "runs" / out[stream]).read_text()


def test_an_r_run_on_the_host_records_the_r_identity(exp, remote, tmp_path, monkeypatch, capsys):  # noqa: F811
    go(exp, remote, tmp_path, monkeypatch)
    code, out = run(capsys, "rr")
    assert code == 0 and out["state"] == "finished", out
    rec = exp.record(out["run_id"])
    assert rec["environment_identity"]["identity"].startswith("lock=sha256:") and ";r=4.4.1" in rec["environment_identity"]["identity"]
    assert "remote" in text(exp, out) and rec["outputs_hash"].keys() == {"out"} and rec["inputs_hash"].startswith("sha256:")


def test_the_build_runs_on_the_host_and_the_toolchain_joins_the_identity(exp, remote, tmp_path, monkeypatch, capsys):  # noqa: F811
    go(exp, remote, tmp_path, monkeypatch)
    code, out = run(capsys, "sim")
    assert code == 0 and out["state"] == "finished", out
    assert text(exp, out).splitlines() == ["compiled on the host", "has binary: True"]
    rec = exp.record(out["run_id"])
    assert f"tool1=Python {sys.version.split()[0]}" in rec["environment_identity"]["identity"]
    assert not (exp.root / "sim.bin").exists()  # the binary stayed on the host


def test_a_failing_build_on_the_host_is_build_failed(exp, remote, tmp_path, monkeypatch, capsys):  # noqa: F811
    go(exp, remote, tmp_path, monkeypatch)
    code, out = run(capsys, "bad")
    assert code != 0 and out["code"] == "build-failed" and out["exit_code"] == 2 and text(exp, out) == "no compiler\n"


def test_the_stata_log_is_checked_on_the_host(exp, remote, tmp_path, monkeypatch, capsys):  # noqa: F811
    go(exp, remote, tmp_path, monkeypatch)
    code, out = run(capsys, "st")
    assert code == 0 and text(exp, out) == "stata ran\n"
    exp.write("do/main.do", "log.write('x\\nr(459);\\n')\n")
    exp.commit_all()
    code, out = run(capsys, "st")
    assert code != 0 and out["code"] == "stata-error" and out["reason"].endswith("r(459);")


def test_a_build_and_the_stata_log_reach_the_helper_through_the_batch_script():
    from acadus_exp.interfaces import Command, JobSpec
    from acadus_exp.schedulers import slurm
    job = JobSpec(Command(("stata-mp", "-b", "do", "m.do")), "/r", "n", ("module load stata",), "/c", (), None, ("make", "-j2"), "m.log")
    argv = slurm.helper_argv(job, run_dir="/r", code_dir="/c", cwd="/c", python="python3", helper="/r/h.py", grace=10)
    assert argv[argv.index("--stata-log") + 1] == "m.log"
    build = json.loads(argv[argv.index("--build") + 1])
    assert build[:3] == ["bash", "-c", "set -e\nmodule load stata\nexec \"$@\""] and build[-2:] == ["make", "-j2"]
    plain = JobSpec(Command(("x",)), "/r", "n")
    assert "--build" not in slurm.helper_argv(plain, run_dir="/r", code_dir="/c", cwd="/c", python="python3", helper="/r/h.py", grace=10)
