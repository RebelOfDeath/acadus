"""A small, realistic federation: a hosted `hall` KB (three papers on trust in
code assistants, over HTTP), a local-folder `lab` KB (tests/golden/kb as a
shared KB), and `mine`, a personal KB that subscribes to both and holds its own
papers, one of them a twin of a `hall` paper under a different id."""
from __future__ import annotations

import shutil
from pathlib import Path

from cachehelpers import DEF, make_kb, paper_pdf, provider, run_sync
from fedhelpers import TOKEN, Hub, git, subscribe

from acadus_kb.cli import main
from acadus_kb.kb import KB

GOLDEN = Path(__file__).parent / "golden" / "kb"
CAL = {
    "concepts": [{"label": "Trust calibration", "needle": "Trust calibration describes", "relation": "introduces",
                  "definition": DEF, "parents": ["Human-AI interaction"]}],
    "claims": [{"text": "Over-reliance on suggestions appeared in 41% of sessions.", "needle": "Developers over-relied",
                "strength": "reported-statistic"}],
    "challenges": [{"label": "Over-reliance on assistants", "stance": "raises", "needle": "Developers over-relied",
                    "statement": "People accept suggestions that are wrong.", "about": ["Trust calibration"]}],
}
SPECS = {"Calibration": CAL, "Annual": {"claims": [
    {"text": "Adoption grew.", "needle": "Adoption grew in every region", "words": 6}]}}
ANNUAL = "Annual State of AI Report"


def build_hall(tmp_path) -> KB:
    kb = make_kb(tmp_path, "hall", None)
    pdfs = tmp_path / "pdfs"        # the papers' PDFs stay here, for a reader who copies a paper and has the file
    paper_pdf(pdfs, "a", doi="10.1000/hall.1")
    paper_pdf(pdfs, "b", title="Calibration Under Time Pressure", authors=["Grace Hopper"], arxiv=None, doi="10.1000/hall.3")
    paper_pdf(pdfs, "r", title=ANNUAL, authors=["Barbara Liskov"], arxiv=None, doi="10.1000/hall.2",
              results="Adoption grew in every region of the survey. Spending doubled across the industry.")
    for f in pdfs.glob("*.pdf"):
        shutil.copy(f, kb.root / "inbox" / f.name)
    run_sync(kb, provider(SPECS))
    return kb


def build_lab(tmp_path, capsys=None) -> KB:
    root = tmp_path / "lab"
    shutil.copytree(GOLDEN, root)
    for sub in ("inbox",):
        (root / sub).mkdir(exist_ok=True)
    (root / ".gitignore").write_text(".acadus-kb/\ninbox/*\n")
    git(root, "init", "-q")
    git(root, "config", "user.email", "t@example.org")
    git(root, "config", "user.name", "t")
    git(root, "add", "-A")
    git(root, "commit", "-qm", "base")
    assert main(["-q", "--kb", str(root), "kind", "set", "shared", "--owner", "lab@example.org"]) == 0
    return KB(root)


def build_mine(tmp_path) -> KB:
    kb = make_kb(tmp_path, "mine", None)
    # The twin of hall's first paper: same arXiv id, no DOI, so its paper id differs.
    paper_pdf(kb.root / "inbox", "a", arxiv="2401.00001v2")
    paper_pdf(kb.root / "inbox", "l", title="Calibration Drift in Long Sessions", authors=["Edsger Dijkstra"], arxiv=None,
              doi="10.1000/mine.2")
    run_sync(kb, provider(SPECS))
    return kb


def scenario(tmp_path, monkeypatch, pull: bool = True):
    from acadus_kb import upstreams
    hub = Hub().start()
    hall = build_hall(tmp_path)
    hub.repos["hall"] = hall.root
    lab = build_lab(tmp_path)
    monkeypatch.setenv("HALL_TOKEN", TOKEN)
    mine = subscribe(build_mine(tmp_path), {"name": "hall", "url": hub.url("hall"), "token_env": "HALL_TOKEN"},
                     {"name": "lab", "path": str(lab.root)})
    if pull:
        res = upstreams.pull(mine)
        assert res["status"] == "success", res
    return hub, hall, lab, mine
