import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))

from acadus_kb.cli import main  # noqa: E402
from acadus_kb.init import init  # noqa: E402
from acadus_kb.kb import KB  # noqa: E402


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
