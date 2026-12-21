"""A build and an R run through the `slurm` scheduler against `fakeslurm.py`; the helper gets the same options as under `direct`."""
from test_languages_remote import MANIFEST, go, run, text  # noqa: F401
from test_slurm_pipeline import quick_settle, remote  # noqa: F401  (fixtures)


def test_a_build_runs_on_the_host_through_slurm(exp, remote, tmp_path, monkeypatch, capsys):  # noqa: F811
    go(exp, remote, tmp_path, monkeypatch)
    code, out = run(capsys, "sim")
    assert code == 0 and out["state"] == "finished", out
    assert text(exp, out).splitlines() == ["compiled on the host", "has binary: True"]
    assert exp.record(out["run_id"])["scheduler_state"] == "COMPLETED"


def test_a_failing_build_through_slurm_is_build_failed(exp, remote, tmp_path, monkeypatch, capsys):  # noqa: F811
    go(exp, remote, tmp_path, monkeypatch)
    code, out = run(capsys, "bad")
    assert code != 0 and out["code"] == "build-failed" and out["exit_code"] == 2


def test_the_stata_log_decides_a_slurm_run(exp, remote, tmp_path, monkeypatch, capsys):  # noqa: F811
    go(exp, remote, tmp_path, monkeypatch)
    exp.write("do/main.do", "log.write('x\\nr(111);\\n')\n")
    exp.commit_all()
    code, out = run(capsys, "st")
    assert code != 0 and out["code"] == "stata-error"
