"""Copying a paper from an upstream into this KB without a model call.

The mirror of an upstream already holds the paper's card, as the record the
upstream's pipeline wrote. `MirrorCards` presents that record to the card
stage as a paper-cache entry: the raw card is rebuilt from the record (the
claims, the concept and challenge links with the labels and definitions the
upstream's registry gives them, the mentions, the prose sections), keyed by
the text hash the upstream recorded. The card stage then treats it like any
cache hit: an exact hit needs this KB to have fetched the same text, and runs
the usual evidence check against it; a hit on another version of the work
goes through the near-hit rules; vocabulary resolution happens against this
KB's registry. Nothing about the upstream's own links, claim links, or
reading state is copied.

The backend is read-only (publishing answers False) and is used only by
`acadus-kb copy`, through `sync(cache_extra=...)`, so an ordinary sync never
reads a mirror."""
from __future__ import annotations

from . import papercache as pc
from .kb import KBError, Store
from .llm import version_is_current
from .render import LIMITATIONS, split_paper_body
from .upstreams import LOCAL, get_upstream, layer_kb

CONTRIB_SPLIT = "\n\n**Contributions**\n"


def _labels(store, kind: str) -> dict[str, dict]:
    return {e["slug"]: e for e in store.registry(kind)}


def card_from_record(fm: dict, body: str, store) -> dict:
    """The raw card (the schema the model answers) behind a finished record."""
    secs = split_paper_body(body)
    concepts, challenges = _labels(store, "concept"), _labels(store, "challenge")
    summary, _, contributions = (secs.get("Summary") or "").partition(CONTRIB_SPLIT)
    contribs = [ln[2:].strip() for ln in contributions.splitlines() if ln.startswith("- ")]
    cand_concepts = []
    for c in fm.get("concepts") or []:
        entry = concepts.get(c["slug"]) or {}
        parents = [(concepts.get(p) or {}).get("label") for p in entry.get("parents") or []]
        parents = [p for p in parents if p]
        cand_concepts.append({"label": entry.get("label") or c["slug"].replace("-", " "), "relation": c["relation"],
                              "evidence": c.get("evidence") or "", "location": c.get("location") or "",
                              "definition": entry.get("definition") if parents else None, "parents": parents})
    cand_challenges = []
    for c in fm.get("challenges") or []:
        entry = challenges.get(c["slug"]) or {}
        about = [(concepts.get(a) or {}).get("label") for a in entry.get("about") or []]
        about = [a for a in about if a]
        cand_challenges.append({"label": entry.get("label") or c["slug"].replace("-", " "), "stance": c["stance"],
                                "evidence": c.get("evidence") or "", "location": c.get("location") or "",
                                "statement": (entry.get("statement") or entry.get("definition")) if about else None,
                                "about": about})
    return {
        "affiliations": list(fm.get("affiliations") or []),
        "summary": summary.strip(),
        "method": (secs.get("Method") or "").strip(),
        "contributions": contribs,
        "limitations": (secs.get(LIMITATIONS) or "").strip(),
        "conclusions": (secs.get("Conclusions") or "").strip(),
        "metadata": {"title": fm.get("title"), "authors": list(fm.get("authors") or []), "year": fm.get("year"),
                     "venue": fm.get("venue")},
        "claims": [{"kind": c["kind"], "text": c["text"], "strength": c["strength"], "evidence": c.get("evidence") or "",
                    "location": c.get("location") or ""} for c in fm.get("claims") or [] if not c.get("superseded")],
        "concept_candidates": cand_concepts,
        "challenge_candidates": cand_challenges,
        "related_work_mentions": [{"citation_text": m.get("citation_text") or "", "doi": m.get("doi"), "arxiv": m.get("arxiv"),
                                   "title": m.get("title"), "relation": m["relation"], "evidence": m.get("evidence") or "",
                                   "location": m.get("location") or ""} for m in fm.get("mentions") or []],
    }


class MirrorCards(pc.CacheBackend):
    """One paper of an upstream's mirror as a read-only cache."""

    name = "mirror"

    def __init__(self, kb, layer: str, paper_id: str):
        super().__init__()
        from .llm import stage_version
        if layer == LOCAL:
            raise KBError("copy needs an upstream, not the local layer")
        self.kb, self.layer, self.paper_id = kb, layer, paper_id
        mkb = layer_kb(kb, layer)
        store = Store(mkb)
        rel = store.paper_rel(paper_id)
        if rel is None:
            raise KBError(f"no paper {paper_id!r} in upstream {layer}")
        self.fm, body = store.doc(rel)
        self.version = stage_version(kb, "card")
        self.card_note = None
        ex = self.fm.get("extraction") or {}
        st = (ex.get("stages") or {}).get("card")
        if not st or not ex.get("text_hash"):
            self.card_note = "the upstream has not carded this paper"
        elif ex.get("status") != "full":
            self.card_note = "the upstream's card rests on the abstract only"
        elif not version_is_current(kb, "card", st):
            self.card_note = "the upstream carded it with a different card prompt or schema than this knowledge base uses"
        self._record = None
        if self.card_note is None:
            from .heal import card_estimate
            self._record = {
                "format": pc.FORMAT, "key": pc.key_digest(ex["text_hash"], self.version), "text_hash": ex["text_hash"],
                "card_version": self.version, "model": st.get("model"), "effort": None, "producer": f"upstream {layer}",
                "cost_usd": card_estimate(kb), "created_at": st.get("at"), "meta": pc.paper_meta(self.fm, None),
                "fingerprint": None, "card": card_from_record(self.fm, body, store)}

    @property
    def usable(self) -> bool:
        return self._record is not None

    def lookup_exact(self, text_hash, card_version):
        r = self._record
        return r if r and r["text_hash"] == text_hash and r["card_version"] == card_version else None

    def candidates(self, card_version, work_ids, fingerprint, title=None, authors=None, year=None, jaccard_min=0.8,
                   limit=pc.CANDIDATE_LIMIT):
        r = self._record
        return [pc.entry_of(r)] if r and r["card_version"] == card_version else []

    def publish(self, record):
        return False

    def stats(self):
        return {"backend": self.name, "layer": self.layer, "records": 1 if self._record else 0}


def candidate_for(kb, layer: str, paper_id: str):
    """An intake candidate for an upstream's paper: its identifiers and
    metadata, not its Zotero key or file hash, which belong to the
    upstream's own library."""
    from .sources import Candidate
    store = Store(layer_kb(kb, layer))
    rel = store.paper_rel(paper_id)
    if rel is None:
        raise KBError(f"no paper {paper_id!r} in upstream {layer}")
    fm, _ = store.doc(rel)
    ids = {k: v for k, v in (fm.get("source_ids") or {}).items() if k in ("doi", "arxiv", "openalex", "s2") and v}
    return Candidate(source="upstream", origin=f"{layer}:{paper_id}", title=fm.get("title"), authors=list(fm.get("authors") or []),
                     year=fm.get("year"), venue=fm.get("venue"), abstract=fm.get("abstract"), url=fm.get("url"),
                     source_ids=ids, tags=list(fm.get("tags") or []))


def parse_ref(kb, ref: str) -> tuple[str, str]:
    """`hall:paper-id` to ('hall', 'paper-id'). The layer may be left out when
    exactly one upstream holds the paper."""
    from .upstreams import has_upstreams, upstream_list
    if not has_upstreams(kb):
        raise KBError("this knowledge base has no [[upstreams]] to copy from")
    layer, sep, pid = ref.partition(":")
    if sep:
        get_upstream(kb, layer)
        return layer, pid
    holders = [u.name for u in upstream_list(kb)
               if (m := layer_kb(kb, u.name)) is not None and Store(m).paper_rel(ref) is not None]
    if len(holders) != 1:
        raise KBError(f"{ref!r} is in {len(holders)} upstreams; say which: <upstream>:{ref}" if holders
                      else f"no upstream holds a paper {ref!r}")
    return holders[0], ref


def copy_paper(kb, ref: str, plan: bool = False, budget_usd: float | None = None, offline: bool = False,
               user=None, provider=None, pdf: str | None = None) -> dict:
    """Imports an upstream's paper into this KB: intake from its identifiers,
    the text acquired here, and the card taken from the mirror (no model
    call) when the text matches or its quotes survive; vocabulary resolved
    against this KB's registry. `pdf` is the person's own copy of the paper,
    used for the text instead of fetching it. A paper this KB already holds (by
    work id) is reported and left alone."""
    from .layered import identities, identity_keys
    from .pipeline import sync
    layer, pid = parse_ref(kb, ref)
    backend = MirrorCards(kb, layer, pid)
    cand = candidate_for(kb, layer, pid)
    if pdf:
        from pathlib import Path
        if not Path(pdf).expanduser().is_file():
            raise KBError(f"no such file: {pdf}")
        cand.pdf_path = Path(pdf).expanduser().resolve()
    by_key, _ = identities(kb)
    keys = identity_keys(cand.source_ids)
    held = next((by_key[k] for k in sorted(keys) if k in by_key), None) or (
        pid if Store(kb).paper_rel(pid) else None)
    if held:
        return {"status": "no-op", "reason": f"this knowledge base already has it as {held}", "paper_id": held,
                "layer": layer, "upstream_id": pid}
    if kb.config.get("cache.near_hit") != "off":
        kb.config.set("cache.near_hit", "verify")   # the person chose this paper; a hit with surviving quotes is reused
    note = {"upstream": layer, "upstream_id": pid, "card_from_upstream": backend.usable,
            **({"card_note": backend.card_note} if backend.card_note else {})}
    res = sync(kb, plan=plan, budget_usd=budget_usd, offline=offline, extra_candidates=[cand], only=set(),
               include_sources=False, command="copy", user=user, provider=provider, cache_extra=backend)
    res.update(note)
    return res
