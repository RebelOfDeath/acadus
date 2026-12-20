import shutil

import pytest
from contribscenario import scenario
from helpers import assert_unchanged, tree_state

from acadus_kb.kb import KB


@pytest.fixture(scope="session")
def template(tmp_path_factory):
    """Built once per session (per xdist worker); tests only ever read it, `world` copies it."""
    mp = pytest.MonkeyPatch()
    mp.delenv("ACADUS_USER", raising=False)
    base = tmp_path_factory.mktemp("contrib")
    try:
        hall, mine = scenario(base)
    finally:
        mp.undo()
    before = tree_state(base)
    yield hall, mine
    assert_unchanged(base, before)


@pytest.fixture
def world(template, tmp_path, monkeypatch):
    """Each test gets its own copy of both knowledge bases, mirrors and all."""
    monkeypatch.delenv("ACADUS_USER", raising=False)
    hall, mine = template
    shutil.copytree(hall.root, tmp_path / "hall", symlinks=True)
    shutil.copytree(mine.root, tmp_path / "mine", symlinks=True)
    cfg = tmp_path / "mine" / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace(str(hall.root), str(tmp_path / "hall")))
    return {"hall": KB(tmp_path / "hall"), "mine": KB(tmp_path / "mine")}
