import shutil

import pytest
from contribscenario import scenario

from acadus_kb.kb import KB


@pytest.fixture(scope="module")
def template(tmp_path_factory):
    mp = pytest.MonkeyPatch()
    mp.delenv("ACADUS_USER", raising=False)
    yield scenario(tmp_path_factory.mktemp("contrib"))
    mp.undo()


@pytest.fixture
def world(template, tmp_path, monkeypatch):
    """Each test gets its own copy of both knowledge bases, mirrors and all."""
    monkeypatch.delenv("ACADUS_USER", raising=False)
    hax, mine = template
    shutil.copytree(hax.root, tmp_path / "hax", symlinks=True)
    shutil.copytree(mine.root, tmp_path / "mine", symlinks=True)
    cfg = tmp_path / "mine" / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace(str(hax.root), str(tmp_path / "hax")))
    return {"hax": KB(tmp_path / "hax"), "mine": KB(tmp_path / "mine")}
