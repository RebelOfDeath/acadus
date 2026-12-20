"""What `KB.find` and the CLI say when `--kb` names no knowledge base: the path as it was given,
the knowledge bases in its subfolders, and (for `serve mcp` on stdio) a status line kept off stdout."""
import json
import os

import pytest

from acadus_kb.cli import main
from acadus_kb.init import init
from acadus_kb.kb import KB, KBError


@pytest.fixture(autouse=True)
def no_env_root(monkeypatch):
    monkeypatch.delenv("ACADUS_KB_ROOT", raising=False)


def test_error_names_the_path_as_given_and_the_resolved_one(tmp_path):
    real = tmp_path / "real"
    real.mkdir()
    link = tmp_path / "link"
    os.symlink(real, link)
    with pytest.raises(KBError) as e:
        KB.find(link)
    msg = str(e.value)
    assert f"in {link} (which resolves to {real.resolve()})" in msg
    assert "acadus-kb init" in msg


def test_error_without_a_symlink_names_the_path_once(tmp_path):
    d = (tmp_path / "plain").resolve()
    d.mkdir()
    with pytest.raises(KBError) as e:
        KB.find(d)
    assert f"in {d} or any parent" in str(e.value)
    assert "resolves to" not in str(e.value)


def test_error_lists_knowledge_bases_in_subfolders(tmp_path):
    parent = tmp_path / "kbs"
    for name in ("general", "ai4se"):
        init(parent / name, name=name)
    (parent / "notes").mkdir()                       # a plain folder is not listed
    with pytest.raises(KBError) as e:
        KB.find(parent)
    msg = str(e.value)
    assert "did you mean one of: ai4se, general?" in msg
    assert f"--kb {parent / 'ai4se'}" in msg
    assert "notes" not in msg
    assert "acadus-kb init" not in msg


def test_serve_mcp_on_stdio_reports_a_startup_failure_on_stderr(tmp_path, capsys):
    parent = tmp_path / "kbs"
    init(parent / "general", name="general")
    code = main(["--kb", str(parent), "serve", "mcp"])
    cap = capsys.readouterr()
    assert code != 0
    assert cap.out == ""                             # stdout is the protocol channel
    result = json.loads(cap.err.strip().splitlines()[-1])
    assert result["status"] == "failure"
    assert "did you mean one of: general?" in result["reason"]


def test_other_commands_still_report_failures_on_stdout(tmp_path, capsys):
    d = tmp_path / "empty"
    d.mkdir()
    code = main(["--kb", str(d), "queue"])
    cap = capsys.readouterr()
    assert code != 0
    assert json.loads(cap.out.strip().splitlines()[-1])["status"] == "failure"
