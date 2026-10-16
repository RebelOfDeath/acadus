"""Test fixtures: synthetic papers as PDFs, and a scripted model that
answers every stage from the paper text it is given."""
from __future__ import annotations

import importlib
import json
import pkgutil
import re
import sys
from pathlib import Path

LOREM = (
    "The study was carried out over twelve weeks with professional developers working on their own code bases. "
    "Participants completed tasks with and without the assistant while we logged interactions and outcomes. "
)


def freeze_today(monkeypatch, day: str) -> None:
    """Makes `util.today()` return `day` everywhere, whatever the import order. Modules that did
    `from .util import today` hold their own reference, so every submodule is imported first (a
    module first imported while the clock is frozen would keep the frozen function for the rest of
    the process, and one imported later keeps the real one) and every name bound to the real
    function is replaced, whatever it is called there."""
    import acadus_kb
    from acadus_kb import util
    for info in pkgutil.walk_packages(acadus_kb.__path__, "acadus_kb."):
        if info.name.endswith("__main__"):
            continue
        try:
            importlib.import_module(info.name)
        except ImportError:        # an optional extra (the server) that is not installed
            pass
    real = util.today
    for name, mod in list(sys.modules.items()):
        if name.startswith("acadus_kb") and mod is not None:
            for attr, value in list(vars(mod).items()):
                if value is real:
                    monkeypatch.setattr(mod, attr, lambda: day)


def tree_state(root: Path) -> dict[str, tuple[int, int]]:
    """Every file under a folder with its size and mtime, to prove a template was only ever copied."""
    return {str(p.relative_to(root)): (st.st_size, st.st_mtime_ns)
            for p in sorted(Path(root).rglob("*")) if p.is_file() and not p.is_symlink() for st in [p.stat()]}


def assert_unchanged(root: Path, before: dict) -> None:
    after = tree_state(root)
    changed = sorted(k for k in before.keys() | after.keys() if before.get(k) != after.get(k))
    assert not changed, f"a test changed the shared template under {root}: {changed[:10]}"


def make_pdf(path: Path, title: str, authors: list[str], sections: dict[str, str], doi: str | None = None,
             affiliation: str = "Delft University of Technology, Netherlands") -> Path:
    import pymupdf

    doc = pymupdf.open()
    page = doc.new_page()
    y = 72

    def write(text, size=10, bold=False):
        nonlocal page, y
        font = "hebo" if bold else "helv"
        width = 470
        words = text.split()
        line = ""
        lines = []
        for w in words:
            trial = (line + " " + w).strip()
            if pymupdf.get_text_length(trial, fontname=font, fontsize=size) > width:
                lines.append(line)
                line = w
            else:
                line = trial
        if line:
            lines.append(line)
        for ln in lines:
            if y > 760:
                page = doc.new_page()
                y = 72
            page.insert_text((72, y), ln, fontname=font, fontsize=size)
            y += size * 1.45
        y += size * 0.6

    write(title, size=18, bold=True)
    write(", ".join(authors), size=11)
    write(affiliation, size=10)
    if doi:
        write(f"DOI: https://doi.org/{doi}", size=9)
    for heading, body in sections.items():
        write(heading, size=13, bold=True)
        for para in body.split("\n\n"):
            write(para, size=10)
    doc.set_metadata({"title": title, "author": "; ".join(authors)})
    path.parent.mkdir(parents=True, exist_ok=True)
    doc.save(str(path))
    doc.close()
    return path


def quote(text: str, needle: str, words: int = 14) -> str:
    """A verbatim quote of `words` words from the text starting at `needle`."""
    flat = re.sub(r"\s+", " ", text)
    i = flat.find(needle)
    if i == -1:
        raise AssertionError(f"needle {needle!r} not in text")
    return " ".join(flat[i:].split(" ")[:words])


class FakeModel:
    """Answers each stage from a per-paper spec keyed by a word in the anchor.

    spec[key] = {"claims": [...], "concepts": [...], "challenges": [...], "mentions": [...]}
    where each item's "needle" is a phrase in the paper text that the quote
    starts at, or "evidence" is given literally (to test rejection)."""

    def __init__(self, specs: dict[str, dict], adjudicate=None, claim_links=None, synth=None, complete=None, mapper=None):
        self.specs = specs
        self.adjudicate = adjudicate
        self.complete = complete
        self.mapper = mapper
        self.calls: list[str] = []
        self.claim_links_fn = claim_links
        self.synth = synth
        self.cards = 0

    def __call__(self, stage, system_prompt, user_text, schema, anchor):
        self.calls.append(stage)
        if stage == "complete":
            pack = json.loads(user_text)
            if self.complete:
                return self.complete(pack)
            return {"completions": [{"key": c["key"], "definition": None, "parents": [], "about": [], "reason": "unsure"}
                                    for c in pack["candidates"]]}
        if stage == "card":
            return self.card(user_text, anchor)
        if stage == "adjudicate":
            pack = json.loads(user_text)
            if self.adjudicate:
                return self.adjudicate(pack)
            return {"decisions": [{"key": c["key"], "same_as_registry": None, "same_as_pending": None, "reason": "distinct"}
                                  for c in pack["candidates"]]}
        if stage == "map":
            pack = json.loads(user_text)
            if self.mapper:
                return self.mapper(pack)
            return {"decisions": [{"key": e["key"], "matches": []} for e in pack["entries"]]}
        if stage == "claim_links":
            pack = json.loads(user_text)
            if self.claim_links_fn:
                return self.claim_links_fn(pack)
            return {"links": []}
        if self.synth:
            return self.synth(stage, json.loads(user_text))
        pack = json.loads(user_text)
        if stage == "synth_concept":
            pids = [p["paper_id"] for p in pack["papers"]]
            return {"established": [{"text": f"Several papers agree ({', '.join(pids[:2])}).", "papers": pids[:2], "claims": []}],
                    "contested": [], "recent_shifts": []}
        if stage == "synth_challenge":
            pids = [p["paper_id"] for p in pack["papers"]]
            return {"narrative": f"Raised by {pids[0]}.", "papers": pids[:1],
                    "status_proposal": {"status": "none", "rationale": "", "papers": []}}
        if stage == "brief":
            return {"opening": "A quiet period.", "new_papers": "", "concepts": "", "challenges": "", "contradictions": "", "queue": ""}
        raise AssertionError(f"unexpected stage {stage}")

    def card(self, text, anchor):
        self.cards += 1
        key = next((k for k in self.specs if k.lower() in anchor.lower()), None)
        spec = self.specs.get(key, {}) if key else {}

        def ev(item):
            if "evidence" in item:
                return item["evidence"]
            return quote(text, item["needle"], item.get("words", 14))

        return {
            "affiliations": spec.get("affiliations", ["Delft University of Technology, Netherlands"]),
            "summary": spec.get("summary", "The paper studies AI assistance for developers."),
            "method": spec.get("method", "A controlled study with professional developers."),
            "contributions": spec.get("contributions", ["An empirical study."]),
            "limitations": spec.get("limitations", "The sample is small (Section Limitations)."),
            "conclusions": spec.get("conclusions", "Assistance helps in some tasks."),
            "metadata": spec.get("metadata", {"title": None, "authors": [], "year": None, "venue": None}),
            "claims": [{"kind": c.get("kind", "finding"), "text": c["text"], "strength": c.get("strength", "qualitative"),
                        "evidence": ev(c), "location": c.get("location", "Results")} for c in spec.get("claims", [])],
            "concept_candidates": [{"label": c["label"], "relation": c.get("relation", "evaluates"), "evidence": ev(c),
                                    "location": c.get("location", "Introduction"), "definition": c.get("definition"),
                                    "parents": c.get("parents", [])} for c in spec.get("concepts", [])],
            "challenge_candidates": [{"label": c["label"], "stance": c["stance"], "evidence": ev(c),
                                      "location": c.get("location", "Discussion"), "statement": c.get("statement"),
                                      "about": c.get("about", [])} for c in spec.get("challenges", [])],
            "related_work_mentions": [{"citation_text": m["citation_text"], "doi": m.get("doi"), "arxiv": m.get("arxiv"),
                                       "title": m.get("title"), "relation": m["relation"], "evidence": ev(m),
                                       "location": m.get("location", "Related Work")} for m in spec.get("mentions", [])],
        }
