"""The federation scenario as fixtures (`template`, `world`). The three KBs and their snapshots are
built once per test module (`template`); each test gets its own copy of the
subscribing KB (`world`), mirrors and all, so a test may mark papers, delete a
mirror, or edit the config without touching the next one."""
import shutil

import pytest
from fedhelpers import TOKEN
from fedscenario import scenario

from acadus_kb.kb import KB


@pytest.fixture(scope="module")
def template(tmp_path_factory):
    mp = pytest.MonkeyPatch()
    hub, hax, lab, mine = scenario(tmp_path_factory.mktemp("fed"), mp)
    yield hub, hax, lab, mine
    hub.stop()
    mp.undo()


@pytest.fixture
def world(template, tmp_path):
    hub, hax, lab, mine = template
    hub.tokens = {TOKEN: {"*"}}
    hub.override.clear()
    hub.requests.clear()
    root = tmp_path / "mine"
    shutil.copytree(mine.root, root)
    return {"hub": hub, "hax": hax, "lab": lab, "mine": KB(root)}
