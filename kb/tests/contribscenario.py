"""Two knowledge bases for the contribution tests: `hall`, a shared knowledge
base with one paper of its own (a throughput study), and `mine`, a personal
one that subscribes to it by folder path. `mine` holds:

- the trust calibration paper (arXiv 2401.00001), carded, with personal notes
  and a reading block whose dates and priority appear nowhere else;
- a paper with a non-ASCII title and quotes;
- the concept `Calibrated trust` under `Human-AI interaction` (which hall has
  too) and the challenge `Reliance on suggestions` about it.

`mine` is a git repository with its own identity, so a contribution to the
folder is filed as `alice@example.org`."""
from __future__ import annotations

from pathlib import Path

from cachehelpers import DEF, make_kb, paper_pdf, provider, run_sync
from fedhelpers import commit_all, git, subscribe

from acadus_kb import upstreams
from acadus_kb.cli import main
from acadus_kb.kb import KB, Store
from acadus_kb.records import refresh_vocabulary, update_paper
from acadus_kb.render import Labels
from acadus_kb.validate import Validator

ALICE, MAINT = "alice@example.org", "maint@example.org"
SECRET_NOTE = "ALICE-SECRET-NOTE-58213: I think the method is flawed and I am skeptical of the authors."
READ_ADDED, READ_AT, PRIORITY = "2019-03-14", "2019-04-01", 4242.5
UNICODE_TITLE = "Vertrauenskalibrierung für Code-Assistenten: ein Überblick über 信頼 und Zuverlässigkeit"
UNICODE_RESULT = "Die Entwickler vertrauten den Vorschlägen in 41 Prozent der Sitzungen, sagt Dr. Müller über 信頼."

MINE_SPECS = {
    "Calibration": {
        "concepts": [{"label": "Calibrated trust", "needle": "Trust calibration describes", "relation": "introduces",
                      "definition": DEF, "parents": ["Human-AI interaction"]}],
        "claims": [{"text": "Over-reliance on suggestions appeared in 41% of sessions.", "needle": "Developers over-relied",
                    "strength": "reported-statistic"},
                   {"text": "The study had twelve participants.", "needle": "Participants were twelve"}],
        "challenges": [{"label": "Reliance on suggestions", "stance": "raises", "needle": "Developers over-relied",
                        "statement": "People follow suggestions without checking them.", "about": ["Calibrated trust"]}],
    },
    "Vertrauenskalibrierung": {
        "claims": [{"text": "Vertrauen in 41 Prozent der Sitzungen (Müller).", "needle": "Die Entwickler vertrauten", "words": 12}],
    },
}
HALL_SPECS = {"Throughput": {"concepts": [{"label": "Developer productivity", "needle": "Participants were twelve",
                                          "relation": "evaluates", "definition": "How much useful work developers finish.",
                                          "parents": ["Human-AI interaction"]}]}}


def one_paper_promotes(kb: KB) -> KB:
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace("min_papers = 2", "min_papers = 1"))
    return KB(kb.root)


def identity(root: Path, email: str) -> None:
    git(root, "config", "user.email", email)
    git(root, "config", "user.name", email.split("@")[0])


def build_hall(tmp_path: Path) -> KB:
    kb = one_paper_promotes(make_kb(tmp_path, "hall", None))
    identity(kb.root, MAINT)
    paper_pdf(kb.root / "inbox", "b", title="Throughput of Teams Under Time Pressure", authors=["Grace Hopper"], arxiv=None,
              doi="10.1000/hall.2")
    run_sync(kb, provider(HALL_SPECS))
    commit_all(kb, "hall")
    assert main(["-q", "--kb", str(kb.root), "kind", "set", "shared", "--owner", MAINT]) == 0
    return KB(kb.root)


def pid_by_title(kb: KB, start: str) -> str:
    return next(fm["paper_id"] for _, fm, _ in Store(kb).papers() if fm["title"].startswith(start))


def build_mine(tmp_path: Path) -> KB:
    kb = one_paper_promotes(make_kb(tmp_path, "mine", None))
    identity(kb.root, ALICE)
    paper_pdf(kb.root / "inbox", "a", arxiv="2401.00001v2")
    paper_pdf(kb.root / "inbox", "u", title=UNICODE_TITLE, authors=["Jürgen Müller", "李 小龍"], arxiv=None,
              doi="10.1000/mine.ü1", results=UNICODE_RESULT)
    run_sync(kb, provider(MINE_SPECS))
    pid = pid_by_title(kb, "Trust Calibration")
    store = Store(kb)
    reading = {"status": "reading", "added_at": READ_ADDED, "read_at": READ_AT, "priority": PRIORITY}
    update_paper(store, pid, lambda fm: fm.__setitem__("reading", reading), Labels.from_store(store), machine=False,
                 prose={"Notes": f"\n{SECRET_NOTE}\n"})
    refresh_vocabulary(store)
    assert store.commit(Validator(kb))["status"] == "success"
    assert SECRET_NOTE in (kb.root / store.paper_rel(pid)).read_text()
    commit_all(kb, "mine")
    return kb


def scenario(tmp_path: Path) -> tuple[KB, KB]:
    hall = build_hall(tmp_path)
    mine = subscribe(build_mine(tmp_path), {"name": "hall", "path": str(hall.root)})
    commit_all(mine, "subscribe")
    res = upstreams.pull(mine)
    assert res["status"] == "success", res
    return hall, mine


def proposals_of(kb: KB, folder: str = "open") -> list[dict]:
    store = Store(kb)
    return [store.read_json(r) for r in store.list(f"proposals/{folder}", ".json")]


def everything_under(root: Path) -> str:
    """Every byte under a folder, decoded leniently, for leak checks."""
    out = []
    for p in sorted(root.rglob("*")):
        if p.is_file():
            out.append(p.read_bytes().decode("utf-8", "replace"))
    return "\n".join(out)


def leaks(text: str) -> list[str]:
    """Which of the personal markers appear in a text."""
    marks = {"note": "ALICE-SECRET-NOTE-58213", "skeptical": "skeptical of the authors", "added": READ_ADDED,
             "read_at": READ_AT, "priority": "4242.5"}
    return [k for k, v in marks.items() if v in text]
