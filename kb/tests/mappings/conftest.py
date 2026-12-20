import shutil

import pytest
from helpers import assert_unchanged, tree_state
from mapscenario import scenario

from acadus_kb.kb import KB


@pytest.fixture(scope="session")
def template(tmp_path_factory):
    """Built once per session (per xdist worker); tests only ever read it, `world` copies it."""
    base = tmp_path_factory.mktemp("maps")
    hax, mine = scenario(base)
    before = tree_state(base)
    yield hax, mine
    assert_unchanged(base, before)


@pytest.fixture
def world(template, tmp_path):
    """Each test gets its own copy of both KBs, so one can edit, merge, or pull without touching the next."""
    hax, mine = template
    shutil.copytree(hax.root, tmp_path / "hax")
    shutil.copytree(mine.root, tmp_path / "mine")
    mine2 = KB(tmp_path / "mine")
    cfg = mine2.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace(str(hax.root), str(tmp_path / "hax")))
    return {"hax": KB(tmp_path / "hax"), "mine": KB(mine2.root)}
