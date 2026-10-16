"""Builds tests/golden/kb: a small, frozen knowledge base with mixed reading
states, citation edges, unresolved mentions, a human_reviewed record, and
hand-written notes. Run once; the output is committed so the golden
comparisons in tests/test_golden_personal.py stay stable.

    .venv/bin/python tests/golden/build_fixture.py
"""
from __future__ import annotations

import shutil
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from helpers import LOREM, FakeModel, make_pdf  # noqa: E402

from acadus_kb import metadata  # noqa: E402
from acadus_kb.init import init  # noqa: E402
from acadus_kb.kb import KB, Store  # noqa: E402
from acadus_kb.net import Net, Offline  # noqa: E402
from acadus_kb.pipeline import sync  # noqa: E402
from acadus_kb.providers.scripted import ScriptedProvider  # noqa: E402
from acadus_kb.reading import mark  # noqa: E402
from acadus_kb.records import update_paper  # noqa: E402
from acadus_kb.render import Labels  # noqa: E402
from acadus_kb.validate import Validator  # noqa: E402

X_DOI = "10.5555/target.1"
PAPERS = {
    "target": ("Target Study of Review Latency", "Ada Lovelace", "10.5555/target.1",
               "Review latency dropped by half when bots triaged pull requests in our field deployment."),
    "r1": ("First Reader Study", "Grace Hopper", "10.5555/r1", "Building on the triage deployment of Lovelace we add ranking of reviewers."),
    "r2": ("Second Reader Study", "Barbara Liskov", "10.5555/r2", "Contrary to Lovelace we found review latency unchanged after bot triage."),
    "r3": ("Third Reader Study", "Edsger Dijkstra", "10.5555/r3", "We compare our reviewer ranking against several triage baselines today."),
    "other": ("Unrelated Unread Paper", "Donald Knuth", None, "Typesetting quality improved with our new line breaking rules."),
    "sixth": ("Sixth Frozen Study", "Alan Turing", "10.5555/six", "Bots that triage pull requests also change who reviews the code."),
}
YEARS = {"target": 2025, "r1": 2024, "r2": 2023, "r3": 2022, "other": 2021, "sixth": 2025}
ADDED = {"target": "2026-01-05", "r1": "2026-01-06", "r2": "2026-01-07", "r3": "2026-01-08", "other": "2026-01-09", "sixth": "2026-01-10"}
STATES = {"target": ("unread", None), "r1": ("read", None), "r2": ("read", None), "r3": ("skimmed", None),
          "other": ("reading", 3), "sixth": ("unread", 1.5)}


def spec(key):
    sentence = PAPERS[key][3]
    needle = " ".join(sentence.split()[:4])
    s = {"claims": [{"text": sentence, "needle": needle}],
         "concepts": [{"label": "Pull request triage", "needle": needle, "definition": "Sorting pull requests before review.",
                       "parents": ["Code review"]}]}
    if key == "r1":
        s["mentions"] = [{"citation_text": "Lovelace (2025) Target Study", "doi": X_DOI, "relation": "builds-on", "needle": needle}]
    if key == "r2":
        s["mentions"] = [{"citation_text": "Lovelace (2025)", "title": "Target Study of Review Latency", "relation": "contradicts",
                          "needle": needle}]
    if key == "sixth":
        s["mentions"] = [{"citation_text": "Elsewhere (2020) Unlisted", "title": "An Unlisted Study of Bots", "relation": "extends",
                          "needle": needle}]
    return s


def build(dest: Path) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp) / "kb"
        init(root, name="Golden KB", git=False)
        cfg = root / "acadus-kb.toml"
        cfg.write_text(cfg.read_text().replace('claude_bin = "claude"', 'claude_bin = "/nonexistent/claude"'))
        kb = KB(root)
        def refuse(self, url, **kw):
            raise Offline(url)
        Net.request = refuse
        refs = {"10.5555/r1": [{"doi": X_DOI, "title": "Target Study of Review Latency", "year": 2025},
                               {"doi": "10.9999/elsewhere", "title": "A Paper Outside The KB", "year": 2024}],
                "10.5555/r2": [{"doi": X_DOI.upper()}, {"doi": "10.9999/elsewhere"}],
                "10.5555/r3": [{"title": "Target study of review latency"}]}
        metadata.openalex_references = lambda net, ids: (
            ([{"arxiv": None, "openalex": None, "s2": None, "year": None, "title": None, **r} for r in refs.get(ids.get("doi"), [])], 7)
            if ids.get("doi") else (None, None))
        specs = {PAPERS[k][0].split()[0]: spec(k) for k in PAPERS}
        provider = ScriptedProvider(FakeModel(specs))
        import acadus_kb.intake as intake_mod
        for key, (title, author, doi, sentence) in PAPERS.items():
            pdf = make_pdf(root / "inbox" / f"{key}.pdf", title, [author], {
                "Abstract": f"{title}. " + LOREM, "1 Introduction": sentence + " " + LOREM}, doi=doi)
            surname = author.split()[-1]
            (root / "inbox" / f"{key}.bib").write_text(
                f"@article{{{key}, title={{{title}}}, author={{{surname}, {author.split()[0]}}}, year={{{YEARS[key]}}}, "
                f"{'doi={' + doi + '}, ' if doi else ''}file={{{pdf}}}}}\n")
            intake_mod.today = lambda d=ADDED[key]: d
            res = sync(kb, offline=False, provider=provider)
            assert res["status"] == "success", res

        store = Store(kb)
        by_key = {next(k for k in PAPERS if PAPERS[k][0] == fm["title"]): fm["paper_id"] for _, fm, _ in store.papers()}
        for key, (status, priority) in STATES.items():
            mark(kb, by_key[key], status, priority)
        # r2 was read on a later day than it was added.
        store = Store(kb)
        update_paper(store, by_key["r2"], lambda fm: fm["reading"].update({"read_at": "2026-02-01"}), Labels.from_store(store), machine=False)
        for key in ("r1",):
            update_paper(store, by_key[key], lambda fm: fm["reading"].update({"read_at": "2026-02-02"}), Labels.from_store(store), machine=False)
        assert store.commit(Validator(kb))["status"] == "success"
        # Hand-written notes on two papers, one of them human_reviewed.
        for key, note in (("r1", "\nMy private reading notes on r1.\n\nSecond paragraph.\n"), ("other", "\nSkim again before citing.\n")):
            p = root / store.paper_rel(by_key[key])
            p.write_text(p.read_text() + note)
        p = root / store.paper_rel(by_key["r3"])
        p.write_text(p.read_text().replace("human_reviewed: false", "human_reviewed: true"))
        assert Validator(kb).run(Store(kb)) == [], Validator(kb).run(Store(kb))

        if dest.exists():
            shutil.rmtree(dest)
        dest.mkdir(parents=True)
        shutil.copy(cfg, dest / "acadus-kb.toml")
        for folder in ("papers", "concepts", "challenges", "registry", "proposals", "briefs"):
            if (root / folder).exists():
                shutil.copytree(root / folder, dest / folder)
        print("fixture ids:", by_key)


if __name__ == "__main__":
    build(HERE / "kb")
