import json
import shutil
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))

from acadus_kb.cli import main  # noqa: E402
from acadus_kb.init import init  # noqa: E402
from acadus_kb.kb import KB  # noqa: E402
from helpers import freeze_today  # noqa: E402

# The org server's fixtures (server_support.py) need the `server` extra; a
# core install skips the server tests instead of failing to collect them.
try:
    import psycopg  # noqa: F401
    import sqlalchemy  # noqa: F401
    pytest_plugins = ["server_support"]
except ImportError:
    pass


def pytest_configure(config):
    config.addinivalue_line("markers", "live: asks the real Crossref, OpenAlex, or arXiv; skipped unless ACADUS_KB_LIVE=1, never in CI")


# Under `pytest -n auto --dist loadgroup` the tests that share one expensive scenario run on one worker,
# so the scenario is built once for the run instead of once per worker. Everything else is spread freely.
SCENARIO_GROUPS = (("federation", "federation"), ("mappings", "mappings"), ("contributions", "contributions"),
                   ("test_server_contributions", "server-contributions"))


@pytest.hookimpl(tryfirst=True)      # xdist reads the marks in its own tryfirst hook
def pytest_collection_modifyitems(items):
    for item in items:
        parts = Path(str(item.fspath)).relative_to(Path(__file__).parent).with_suffix("").parts
        for part, group in SCENARIO_GROUPS:
            if part in parts:
                item.add_marker(pytest.mark.xdist_group(group))


@pytest.fixture
def kb(tmp_path, monkeypatch):
    root = tmp_path / "kb"
    init(root, name="Test KB")
    # No test ever reaches a real model: the claude-cli provider fails fast.
    cfg = root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace('claude_bin = "claude"', 'claude_bin = "/nonexistent/claude"'))
    monkeypatch.chdir(root)
    monkeypatch.setenv("ACADUS_KB_ROOT", str(root))
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    return KB(root)


@pytest.fixture
def run(capsys):
    """Runs the CLI and returns the parsed final JSON line."""
    def _run(*argv):
        code = main(["-q", *argv])
        out = capsys.readouterr().out.strip().splitlines()
        assert out, "command printed nothing"
        result = json.loads(out[-1])
        result["_exit"] = code
        return result
    return _run


GOLDEN_DIR = Path(__file__).parent / "golden"


@pytest.fixture
def golden_kb(tmp_path, monkeypatch):
    """A copy of tests/golden/kb (six papers in every reading state, citation
    edges, notes) with today's date frozen, so output is stable."""
    root = tmp_path / "kb"
    shutil.copytree(GOLDEN_DIR / "kb", root)
    freeze_today(monkeypatch, "2026-10-16")
    monkeypatch.setenv("ACADUS_KB_ROOT", str(root))
    monkeypatch.delenv("ACADUS_USER", raising=False)
    monkeypatch.chdir(root)
    return KB(root)
