"""The federation scenario as fixtures (`template`, `world`). The three KBs and their snapshots are
built once per test session, or once per xdist worker (`template`). Each test gets its own copy of
the whole folder (`world`): the hosted `hall`, the folder `lab`, the subscribing KB with its mirrors,
and the PDFs, so a test may mark papers, delete a mirror, edit the config, or add a paper upstream
without touching the next one or the template."""
import shutil

import pytest
from fedhelpers import TOKEN
from helpers import assert_unchanged, tree_state
from fedscenario import scenario

from acadus_kb.kb import KB


@pytest.fixture(scope="session")
def template(tmp_path_factory):
    mp = pytest.MonkeyPatch()
    base = tmp_path_factory.mktemp("fed")
    hub, hall, lab, mine = scenario(base, mp)
    mp.undo()           # the token variable is set per test, in `world`
    before = tree_state(base)
    yield base, hub
    hub.stop()
    assert_unchanged(base, before)


@pytest.fixture
def world(template, tmp_path, monkeypatch):
    base, hub = template
    monkeypatch.setenv("HALL_TOKEN", TOKEN)
    hub.tokens = {TOKEN: {"*"}}
    hub.override.clear()
    hub.requests.clear()
    root = tmp_path / "w"
    shutil.copytree(base, root, symlinks=True)
    mine = root / "mine"
    cfg = mine / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace(str(base), str(root)))      # the `lab` folder is a path in the config
    hub.repos["hall"] = root / "hall"
    return {"hub": hub, "hall": KB(root / "hall"), "lab": KB(root / "lab"), "mine": KB(mine)}
