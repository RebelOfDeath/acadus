"""A pair of knowledge bases for the vocabulary mapping tests: `hall`, a shared
vocabulary, and `mine`, a personal KB that subscribes to it by folder path.
Their vocabularies overlap on purpose:

- `Human-AI interaction` is a root in both, with the same label (a lexical exactMatch).
- `Trust calibration` (hall) and `Calibrated trust` (mine) are linked to the same
  work (a preprint here, another version upstream), which is the shared-paper evidence.
- `Developer productivity` (hall) and `Productivity of developers` (mine) are
  similar by label and share no paper.
- `Over-reliance on assistants` (hall) and `Reliance on suggestions` (mine) are
  challenges that share the same work.
- `Code review bots` (mine) has nothing alike upstream."""
from __future__ import annotations

import json
from pathlib import Path

from cachehelpers import DEF, make_kb, paper_pdf, provider, run_sync
from fedhelpers import commit_all, subscribe

from acadus_kb import mappings, upstreams
from acadus_kb.proposals import open_proposals
from acadus_kb.kb import KB, Store
from acadus_kb.validate import Validator

OTHER_DEF = "Reliance on a tool that fits how reliable the tool really is, as people come to judge it."
PRODUCTIVITY_DEF = "How much useful work developers finish in a given time."
PRODUCTIVITY_DEF_MINE = "The amount of useful work that a developer gets done per unit of time."
BOTS_DEF = "Automated accounts that comment on and triage pull requests."

HALL_SPECS = {
    "Code Assistants": {
        "concepts": [{"label": "Trust calibration", "needle": "Trust calibration describes", "relation": "introduces",
                      "definition": DEF, "parents": ["Human-AI interaction"]}],
        "challenges": [{"label": "Over-reliance on assistants", "stance": "raises", "needle": "Developers over-relied",
                        "statement": "People accept suggestions that are wrong.", "about": ["Trust calibration"]}],
    },
    "Throughput": {
        "concepts": [{"label": "Developer productivity", "needle": "Participants were twelve", "relation": "evaluates",
                      "definition": PRODUCTIVITY_DEF, "parents": ["Human-AI interaction"]}],
    },
}
MINE_SPECS = {
    "Code Assistants": {
        "concepts": [{"label": "Calibrated trust", "needle": "Trust calibration describes", "relation": "introduces",
                      "definition": OTHER_DEF, "parents": ["Human-AI interaction"]}],
        "challenges": [{"label": "Reliance on suggestions", "stance": "raises", "needle": "Developers over-relied",
                        "statement": "People follow suggestions without checking them.", "about": ["Calibrated trust"]}],
    },
    "Drift": {
        "concepts": [{"label": "Productivity of developers", "needle": "Participants were twelve", "relation": "evaluates",
                      "definition": PRODUCTIVITY_DEF_MINE, "parents": ["Human-AI interaction"]},
                     {"label": "Code review bots", "needle": "Appendix material", "relation": "applies",
                      "definition": BOTS_DEF, "parents": ["Human-AI interaction"]}],
    },
}


def _one_paper_promotes(kb: KB) -> KB:
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace("min_papers = 2", "min_papers = 1"))
    return KB(kb.root)


def build_hall(tmp_path: Path) -> KB:
    kb = _one_paper_promotes(make_kb(tmp_path, "hall", None))
    paper_pdf(kb.root / "inbox", "a", doi="10.1000/hall.1")
    paper_pdf(kb.root / "inbox", "b", title="Throughput of Teams Under Time Pressure", authors=["Grace Hopper"], arxiv=None,
              doi="10.1000/hall.2")
    run_sync(kb, provider(HALL_SPECS))
    return kb


def build_mine(tmp_path: Path) -> KB:
    kb = _one_paper_promotes(make_kb(tmp_path, "mine", None))
    paper_pdf(kb.root / "inbox", "a", arxiv="2401.00001v2")        # the same work as hall's first paper
    paper_pdf(kb.root / "inbox", "l", title="Drift in Long Sessions", authors=["Edsger Dijkstra"], arxiv=None,
              doi="10.1000/mine.1", extra="Appendix material covers the bots that triage pull requests in detail.")
    run_sync(kb, provider(MINE_SPECS))
    return kb


def scenario(tmp_path: Path, pull: bool = True) -> tuple[KB, KB]:
    hall = build_hall(tmp_path)
    mine = subscribe(build_mine(tmp_path), {"name": "hall", "path": str(hall.root)})
    if pull:
        res = upstreams.pull(mine)
        assert res["status"] == "success", res
    return hall, mine


def labels(kb: KB, kind: str) -> dict[str, str]:
    return {e["label"]: e["slug"] for e in Store(kb).registry(kind)}


def mapping_rows(kb: KB, upstream: str = "hall") -> list[dict]:
    p = kb.root / "registry" / "mappings" / f"{upstream}.json"
    return json.loads(p.read_text()) if p.exists() else []


def mapper(answers: dict[str, list[tuple[str, str, float]]]):
    """A `map` stage answer: key -> [(object slug, predicate, confidence)]; an
    entry not listed gets no match."""
    def respond(pack):
        return {"decisions": [{"key": e["key"], "matches": [
            {"object": o, "predicate": p, "confidence": c, "reason": f"scripted: {p}"}
            for o, p, c in answers.get(e["key"], []) if any(x["object"] == o for x in e["candidates"])]}
            for e in pack["entries"]]}
    return respond


def map_provider(answers=None):
    from helpers import FakeModel
    from acadus_kb.providers.scripted import ScriptedProvider
    return ScriptedProvider(FakeModel({}, mapper=mapper(answers or {})))


def hall_commit(hall: KB, message: str = "change") -> None:
    commit_all(hall, message)


def add_entries(kb: KB, kind: str, entries: list[dict], message: str | None = None) -> None:
    """Adds registry entries (and their record files) through the Store and the validation gate;
    with `message`, commits the KB's repository too (for an upstream)."""
    from acadus_kb.records import refresh_vocabulary
    from acadus_kb.validate import Validator
    store = Store(kb)
    reg = store.registry(kind)
    for e in entries:
        base = {"aliases": [], "first_seen": "2026-10-16", **({"parents": ["human-ai-interaction"], "related": []} if kind == "concept" else {})}
        reg.append({**base, **e})
    store.save_registry(kind, reg)
    refresh_vocabulary(store)
    res = store.commit(Validator(kb))
    assert res["status"] == "success", res
    if message:
        commit_all(kb, message)


def edit_entry(kb: KB, kind: str, slug: str, message: str | None = None, **fields) -> None:
    from acadus_kb.records import refresh_vocabulary
    from acadus_kb.validate import Validator
    store = Store(kb)
    reg = store.registry(kind)
    next(e for e in reg if e["slug"] == slug).update(fields)
    store.save_registry(kind, reg)
    from acadus_kb.records import update_paper
    from acadus_kb.render import Labels
    for _, fm, _ in list(store.papers()):        # a renamed label is printed in the papers that link to it
        update_paper(store, fm["paper_id"], lambda f: None, Labels.from_store(store))
    refresh_vocabulary(store)
    res = store.commit(Validator(kb))
    assert res["status"] == "success", res
    if message:
        commit_all(kb, message)


def delete_trust_calibration(mine, hall):
    """Upstream replaces `trust-calibration` by a concept under another slug and label, which no redirect connects."""
    add_entries(hall, "concept", [{"slug": "calibration-of-trust", "label": "Calibration of trust",
                                  "definition": "How well reliance matches reliability."}])
    reg = [e for e in Store(hall).registry("concept") if e["slug"] != "trust-calibration"]
    store = Store(hall)
    store.save_registry("concept", reg)
    store.delete("concepts/trust-calibration.md")
    # The challenge and the paper still point at it; remove those links so upstream stays valid.
    for rel, fm, _ in list(store.papers()):
        from acadus_kb.records import update_paper
        from acadus_kb.render import Labels
        update_paper(store, fm["paper_id"], lambda f: f.update(concepts=[c for c in f.get("concepts") or [] if c["slug"] != "trust-calibration"]),
                     Labels.from_store(store))
    creg = store.registry("challenge")
    for e in creg:
        e["about"] = ["human-ai-interaction"]
    store.save_registry("challenge", creg)
    from acadus_kb.records import refresh_vocabulary
    refresh_vocabulary(store)
    assert store.commit(Validator(hall))["status"] == "success"
    commit_all(hall, "delete trust calibration")
    upstreams.pull(mine)
    [r] = mappings.reconcile(mine)["upstreams"]
    assert r["missing"] == [{"subject_id": "calibrated-trust", "subject_type": "concept", "object_id": "trust-calibration"}]
    [p] = [p for p in open_proposals(Store(mine)) if p["kind"] == "remap"]
    return p


