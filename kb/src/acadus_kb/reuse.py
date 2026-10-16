"""Reusing cards in the card stage: exact cache hits, near hits, and a
paper's own card when its text changes.

Before the card stage calls a model for a paper, `prepass` asks the paper
cache and the paper's own record whether the work is already done:

- an exact hit (same text, same card version) is reused at once, through the
  same evidence check and vocabulary resolution as a card that just came back
  from a model;
- a near hit is a cached card for another text of what looks like the same
  work. Under `cache.near_hit = "verify"`, a hit that shares a work id with
  the paper and whose quotes are still in this text is reused. Every other
  near hit becomes a `reuse-card` proposal and the paper waits, so no money
  is spent before a person decides;
- a paper that already has a card and whose text changed (a new arXiv
  version replaced the old text) gets its own quotes checked against the
  new text before the card is called stale. `card.on_text_change` decides
  (`verify` keeps the card when enough quotes survive and otherwise cards
  again, `ask` files a proposal, `recard` always cards again). This needs
  no cache backend.

`apply_reuse_card` is the proposal's applier: approving reuses the card with
the quotes that are not in the text dropped."""
from __future__ import annotations

import copy

from . import evidence as ev
from . import papercache as pc
from .acquire import MIN_FULL_CHARS, text_path
from .card import CardRejected, _fill_location, build_input, check_card, paper_text
from .kb import KBError
from .llm import estimate_cost, version_is_current
from .proposals import file_proposal
from .textsections import page_at, sections
from .util import now_utc

KIND = "reuse-card"


# Quotes already in a record ----------------------------------------------------------

def existing_quotes(fm: dict, vocab) -> list[tuple[str, object, str | None]]:
    """(field, index, quote) for everything in a paper record that must be
    found in its text: live claims, concept and challenge links, related
    work, mentions, and the paper's references in the pending queue."""
    items: list[tuple[str, object, str | None]] = []
    for i, c in enumerate(fm.get("claims") or []):
        if not c.get("superseded"):
            items.append(("claims", i, c.get("evidence")))
    for field in ("concepts", "challenges", "related_work", "mentions"):
        for i, x in enumerate(fm.get(field) or []):
            items.append((field, i, x.get("evidence")))
    for bucket in ("concepts", "challenges"):
        for key, entry in vocab.pending[bucket].items():
            for j, p in enumerate(entry["papers"]):
                if p["paper_id"] == fm["paper_id"]:
                    items.append((f"pending:{bucket}", (key, j), p.get("evidence")))
    return items


def _page_is_wrong(item: dict, text: str, page_map) -> bool:
    """True when an item's `p. N` location names a page this text's page map
    does not have, or a page other than the one its quote sits on."""
    if not pc.page_like(item.get("location")):
        return False
    digits = "".join(ch for ch in item["location"] if ch.isdigit())
    n = int(digits) if digits else None
    pos = ev.locate(item.get("evidence") or "", text)
    actual = page_at(page_map, pos) if pos is not None else None
    return not page_map or n not in {p[1] for p in page_map} or (actual is not None and actual != n)


def refresh_locations(card: dict, text: str, page_map) -> None:
    """A cached card's page references belong to the text it was made from.
    Where the page does not exist in this text's page map, or the quote sits
    on another page, the location is dropped so the card writer fills it from
    this text."""
    for field in pc.QUOTE_FIELDS:
        for item in card.get(field) or []:
            if _page_is_wrong(item, text, page_map):
                item["location"] = ""


# Outcomes for the card stage ----------------------------------------------------------

def _reuse_outcome(ctx, pid: str, rec: dict, text: str, page_map, kind: str, hit: dict | None):
    """('ok', clean card, rejected, 1, reuse info) for a usable cached card,
    or None when it fails the evidence check (the paper is then carded)."""
    card = copy.deepcopy(rec["card"])
    if kind != "exact":
        refresh_locations(card, text, page_map)
    try:
        clean, rejected, total = check_card(ctx.kb, card, text, page_map)
    except CardRejected:
        return None
    failed = [r for r in rejected if r.get("ratio") is not None]
    if total and len(failed) / total > float(ctx.kb.config.get("card.max_rejected_fraction") or 0.4):
        return None
    reuse = {"kind": kind, "from": rec.get("producer"), "saving_usd": float(rec.get("cost_usd") or 0.0),
             "key": rec["key"], "model": rec.get("model"), "run": ctx.log.path.stem}
    if hit is not None:
        reuse.update(relation=hit["relation"], survival=hit["survival"])
    return ("ok", clean, rejected, 1, reuse)


def _file(ctx, pid: str, patch: dict, summary: str, rationale: str, evidence: list[dict]):
    """Files the proposal. None when the same evidence was rejected before:
    the person said no, so the paper is carded."""
    prop = file_proposal(ctx.store, KIND, summary, rationale, evidence, patch, created_by="cache")
    if (prop.get("decision") or {}).get("outcome") == "rejected":
        return None
    return prop


def _near_rationale(hit: dict, extra_hits: list[dict]) -> str:
    c = hit["cached"]
    parts = [f"A cached card exists for a {hit['relation'].replace('-', ' ')} of this paper: "
             f"{c.get('title')!r} ({c.get('year')}), made by {c.get('producer')} with {c.get('model')}."]
    if hit["versions"]:
        parts.append(f"arXiv versions: cached {hit['versions']['cached'] or 'unknown'}, here {hit['versions']['local'] or 'unknown'}.")
    if hit["survival"] is not None:
        parts.append(f"{hit['quotes_found']} of {hit['quotes_total']} of its quotes are in this paper's text "
                     f"({round(hit['survival'] * 100)} percent).")
    if hit["jaccard"] is not None:
        parts.append(f"The texts are {round(hit['jaccard'] * 100)} percent similar.")
    if hit["saving_usd"]:
        parts.append(f"Reusing it saves about ${hit['saving_usd']:.2f}.")
    parts.append("Approving reuses the card and drops the quotes that are not in this text. Rejecting cards the paper "
                 "with a model on the next sync.")
    if extra_hits:
        parts.append(f"{len(extra_hits)} other cached candidates matched less well.")
    return " ".join(parts)


def _defer(ctx, pid: str, hit: dict, others: list[dict], fm: dict):
    patch = {"paper_id": pid, "text_hash": fm["extraction"]["text_hash"], "source": "cache", "key": hit["key"],
             "cached_text_hash": hit["text_hash"], "card_version": hit["card_version"]}
    prop = _file(ctx, pid, patch, f"{pid} may reuse the cached card of {hit['cached'].get('title')!r}",
                 _near_rationale(hit, others[:3]),
                 [{"paper_id": pid, "quote": fm.get("title")}])
    if prop is None:
        return None
    summary = {"paper_id": pid, "proposal": prop["id"], "relation": hit["relation"], "survival": hit["survival"],
               "source": "cache"}
    ctx.cache.summary["deferred"].append(summary)
    ctx.cache.event("card-deferred", **summary)
    return ("defer", prop["id"])


def _old_text(kb, st: dict) -> str | None:
    p = text_path(kb, st["input"]) if st.get("input") else None
    return p.read_text(encoding="utf-8") if p is not None and p.exists() else None


def _was_abstract_only(kb, st: dict) -> bool:
    old = _old_text(kb, st)
    return old is not None and len(old) < MIN_FULL_CHARS


def _own_card(ctx, vocab, pid: str, fm: dict, text: str, page_map):
    """A paper with a card whose text changed: quote survival of the card
    it has. ('retain', info), ('defer', id), or None to card it again."""
    session = ctx.cache
    st = fm["extraction"]["stages"]["card"]
    if _was_abstract_only(ctx.kb, st):
        return None  # an abstract-only card never stands in for a full-text one
    items = existing_quotes(fm, vocab)
    s = pc.survival([q or "" for *_, q in items], text, session.ratio)
    if not s["total"]:
        return None
    info = {"items": items, "flags": s["flags"], "found": s["found"], "total": s["total"], "ratio": s["ratio"],
            "previous": st.get("input")}
    if session.on_text_change == "verify":
        return ("retain", info) if s["ratio"] >= session.ratio else None  # below it, card again

    patch = {"paper_id": pid, "text_hash": fm["extraction"]["text_hash"], "source": "self", "previous_text_hash": st.get("input")}
    rationale = (f"The text of {pid} changed (for example a new arXiv version replaced the old one). "
                 f"{s['found']} of {s['total']} of the quotes behind its existing card are in the new text "
                 f"({round(s['ratio'] * 100)} percent). Approving keeps the card and drops the items whose quotes "
                 "are gone. Rejecting makes the paper stale, and the next sync cards it again with a model.")
    prop = _file(ctx, pid, patch, f"{pid}: keep its card after the text changed", rationale,
                 [{"paper_id": pid, "quote": fm.get("title")}])
    if prop is None:
        return None
    summary = {"paper_id": pid, "proposal": prop["id"], "relation": "text-changed", "survival": s["ratio"], "source": "self"}
    session.summary["deferred"].append(summary)
    session.event("card-deferred", **summary)
    return ("defer", prop["id"])


def prepass(ctx, vocab, order: list[str], texts: dict) -> dict[str, tuple]:
    """Outcomes for the papers in `order` that need no model call: reused
    cards, retained cards, and papers deferred to a proposal."""
    session = ctx.cache
    pre: dict[str, tuple] = {}
    for pid in order:
        if pid in ctx.recard:
            continue  # re-carding on purpose must not hand back the old card
        fm, _ = ctx.store.doc(ctx.store.paper_rel(pid))
        text, page_map = texts[pid]
        ex = fm["extraction"]
        rec = session.lookup_exact(ex["text_hash"])
        if rec is not None:
            outcome = _reuse_outcome(ctx, pid, rec, text, page_map, "exact", None)
            if outcome:
                pre[pid] = outcome
                continue
        if ex.get("status") != "full":
            continue
        st = (ex.get("stages") or {}).get("card")
        if st and version_is_current(ctx.kb, "card", st) and st.get("input") != ex["text_hash"]:
            outcome = _own_card(ctx, vocab, pid, fm, text, page_map) if session.on_text_change != "recard" else None
        elif session.lookups:
            outcome = _near(ctx, pid, fm, text, page_map)
        else:
            outcome = None
        if outcome:
            pre[pid] = outcome
    return pre


def _near(ctx, pid: str, fm: dict, text: str, page_map):
    session = ctx.cache
    hits = session.near_hits(fm, text)
    if not hits:
        return None
    best = hits[0]
    if best["decision"] == "reuse":
        rec = session.lookup_exact_key(best)
        outcome = _reuse_outcome(ctx, pid, rec, text, page_map, "near", best) if rec else None
        if outcome:
            return outcome
    return _defer(ctx, pid, best, hits[1:], fm)


# Applying outcomes ---------------------------------------------------------------------

def record_reuse(ctx, pid: str, reuse: dict) -> None:
    session = ctx.cache
    entry = {"paper_id": pid, "kind": reuse["kind"], "from": reuse.get("from"), "saving_usd": reuse["saving_usd"],
             "model": reuse.get("model"), "key": reuse.get("key"), "relation": reuse.get("relation"),
             "survival": reuse.get("survival")}
    session.summary["reused"].append(entry)
    session.summary["saved_usd"] = round(session.summary["saved_usd"] + reuse["saving_usd"], 6)
    session.event("card-reused", **entry)


def retain_card(ctx, vocab, pid: str, info: dict, text: str, page_map, source: str = "sync") -> dict:
    """Keeps a paper's card for its new text. Items whose quotes are not in
    the new text are dropped (claims are marked superseded, as a re-card does),
    page references are re-derived, and the stage record's `input` moves to the
    new text with a note of how many quotes survived."""
    store = ctx.store
    items, flags = info["items"], info["flags"]
    dropped = {(field, idx) for (field, idx, _), ok in zip(items, flags) if not ok}
    fm, _ = store.doc(store.paper_rel(pid))
    gone_claims = {c["id"] for i, c in enumerate(fm.get("claims") or []) if ("claims", i) in dropped}
    saving = estimate_cost(ctx.kb, "card", build_input(ctx.kb, fm, text)[0])
    secs = sections(text)

    def mutate(f):
        for field in ("concepts", "challenges", "related_work", "mentions"):
            f[field] = [x for i, x in enumerate(f.get(field) or []) if (field, i) not in dropped]
        for i, c in enumerate(f.get("claims") or []):
            if ("claims", i) in dropped:
                c["superseded"] = True
        live = {c["id"] for c in f.get("claims") or [] if not c.get("superseded")}
        f["claim_links"] = [l for l in f.get("claim_links") or [] if l["src"] in live]
        for field in ("claims", "concepts", "challenges", "related_work", "mentions"):
            for x in f.get(field) or []:
                if field == "claims" and x.get("superseded"):
                    continue
                if _page_is_wrong(x, text, page_map):
                    x["location"] = ""
                    _fill_location(x, text, secs, page_map)
        st = f["extraction"]["stages"]["card"]
        st["input"] = f["extraction"]["text_hash"]
        st["note"] = f"text changed; {info['found']} of {info['total']} quotes survived"
        st["retained"] = {"survival": info["ratio"], "quotes_found": info["found"], "quotes_total": info["total"],
                          "previous_input": info.get("previous"), "saving_usd": round(saving, 6),
                          "saving_estimated": True, "run": ctx.log.path.stem}

    from .records import update_paper
    update_paper(store, pid, mutate, ctx.labels())
    new_hash = fm["extraction"]["text_hash"]
    for bucket in ("concepts", "challenges"):
        for key in list(vocab.pending[bucket]):
            entry = vocab.pending[bucket][key]
            before = len(entry["papers"])
            kept = []
            for j, p in enumerate(entry["papers"]):
                if p["paper_id"] != pid:
                    kept.append(p)
                elif (f"pending:{bucket}", (key, j)) not in dropped:
                    kept.append({**p, "text_hash": new_hash})
            if len(kept) != before or kept != entry["papers"]:
                entry["papers"] = kept
                vocab.touched_pending[bucket].add(key)
                if not kept:
                    del vocab.pending[bucket][key]
    vocab.save()
    if gone_claims:
        _prune_links_to(ctx, pid, gone_claims)
    model = store.doc(store.paper_rel(pid))[0]["extraction"]["stages"]["card"].get("model")
    entry = {"paper_id": pid, "kind": "self", "model": model, "saving_usd": round(saving, 6), "survival": info["ratio"],
             "quotes_found": info["found"], "quotes_total": info["total"], "estimated": True, "source": source}
    ctx.cache.summary["retained"].append(entry)
    ctx.cache.summary["saved_usd"] = round(ctx.cache.summary["saved_usd"] + saving, 6)
    ctx.cache.event("card-retained", **entry)
    return entry


def _prune_links_to(ctx, pid: str, claim_ids: set[str]) -> None:
    """Other papers' claim links that end at a claim this paper just dropped."""
    from .records import Frozen, update_paper
    for _rel, ofm, _ in list(ctx.store.papers()):
        if ofm["paper_id"] == pid or not any(l["dst"] in claim_ids for l in ofm.get("claim_links") or []):
            continue
        try:
            update_paper(ctx.store, ofm["paper_id"],
                         lambda f: f.update(claim_links=[l for l in f["claim_links"] if l["dst"] not in claim_ids]),
                         ctx.labels())
        except Frozen:
            ctx.log.event("frozen-skip", paper_id=ofm["paper_id"], reason="claim link to a dropped claim not removed")


# The proposal's applier ---------------------------------------------------------------

def apply_reuse_card(ctx, patch: dict, data: dict) -> dict:
    """Approving a `reuse-card` proposal: the cached card (source `cache`) or
    the paper's own card (source `self`) is kept, minus the quotes that are
    not in the text. Obsolete when the paper or its text moved on."""
    from .apply import Obsolete
    from .card import card_status
    from .resolve import Vocabulary
    from .stages import apply_card
    store, kb = ctx.store, ctx.kb
    pid = patch["paper_id"]
    rel = store.paper_rel(pid)
    if rel is None:
        raise Obsolete(f"paper {pid!r} no longer exists")
    fm, _ = store.doc(rel)
    if fm.get("human_reviewed"):
        raise Obsolete(f"{pid} is human_reviewed")
    if (fm.get("extraction") or {}).get("text_hash") != patch["text_hash"]:
        raise Obsolete("the paper's text changed after the proposal was filed")
    text, page_map = paper_text(kb, fm)
    if text is None:
        raise KBError(f"the cached text of {pid} is missing; run `acadus-kb sync` to acquire it first")
    vocab = Vocabulary(store, kb.config)
    if patch["source"] == "self":
        st = ((fm.get("extraction") or {}).get("stages") or {}).get("card")
        if not st or st.get("input") != patch.get("previous_text_hash"):
            raise Obsolete("the paper's card changed after the proposal was filed")
        items = existing_quotes(fm, vocab)
        s = pc.survival([q or "" for *_, q in items], text, float(kb.config.get("card.evidence_ratio") or 0.90))
        info = {"items": items, "flags": s["flags"], "found": s["found"], "total": s["total"], "ratio": s["ratio"],
                "previous": st.get("input")}
        out = retain_card(ctx, vocab, pid, info, text, page_map, source="proposal")
        return {"paper_id": pid, "kept": s["found"], "dropped": s["total"] - s["found"], "saving_usd": out["saving_usd"]}
    if card_status(kb, fm) is None:
        raise Obsolete(f"{pid} already has a current card")
    session = ctx.cache
    if not session.enabled:
        raise Obsolete("the paper cache is not configured, so the cached card cannot be fetched")
    rec = session.lookup_exact_key({"text_hash": patch["cached_text_hash"], "card_version": patch["card_version"]})
    if rec is None:
        raise Obsolete("the cached card is no longer in the paper cache")
    card = copy.deepcopy(rec["card"])
    refresh_locations(card, text, page_map)
    try:
        clean, rejected, _total = check_card(kb, card, text, page_map)
    except CardRejected as e:
        raise KBError(f"the cached card cannot be used for {pid}: {e}")
    for r in rejected:
        ctx.log.rejected({"paper_id": pid, "card_rejected": False, "reused": True, **r})
    reuse = {"kind": "near", "from": rec.get("producer"), "saving_usd": float(rec.get("cost_usd") or 0.0),
             "key": rec["key"], "model": rec.get("model"), "run": ctx.log.path.stem, "approved": data["id"]}
    apply_card(ctx, vocab, pid, clean, reuse=reuse)
    record_reuse(ctx, pid, reuse)
    dropped = len([r for r in rejected if r.get("ratio") is not None])
    return {"paper_id": pid, "reused_from": rec["key"], "dropped_items": dropped, "saving_usd": reuse["saving_usd"],
            "at": now_utc()}


def own_card_survival(kb, store, fm: dict, text: str) -> dict | None:
    """Survival of a paper's existing card against another text, for plans:
    {found, total, ratio}, or None when the record has no quotes."""
    from .resolve import Vocabulary
    items = existing_quotes(fm, Vocabulary(store, kb.config))
    s = pc.survival([q or "" for *_, q in items], text, float(kb.config.get("card.evidence_ratio") or 0.90))
    return {"found": s["found"], "total": s["total"], "ratio": s["ratio"]} if s["total"] else None


# Plans ---------------------------------------------------------------------------------

def plan_paper(session, kb, store, fm: dict, text: str, est: float) -> dict:
    """What the card stage would do for one paper that has local text:
    {"action": "card" | "reuse" | "defer", "saving_usd", "hits"}. Mirrors
    `prepass` without writing anything. `est` is the list-price estimate of
    carding the paper, used as the saving for a retained card."""
    from . import fingerprint as fp
    ex = fm["extraction"]
    rec = session.lookup_exact(ex.get("text_hash"))
    if rec is not None:
        return {"action": "reuse", "saving_usd": float(rec.get("cost_usd") or 0.0), "hits": []}
    if ex.get("status") != "full":
        return {"action": "card", "saving_usd": 0.0, "hits": []}
    st = (ex.get("stages") or {}).get("card")
    pid = fm["paper_id"]
    if st and version_is_current(kb, "card", st) and st.get("input") != ex["text_hash"]:
        if session.on_text_change == "recard":
            return {"action": "card", "saving_usd": 0.0, "hits": []}
        s = None if _was_abstract_only(kb, st) else own_card_survival(kb, store, fm, text)
        if not s:
            return {"action": "card", "saving_usd": 0.0, "hits": []}
        old = _old_text(kb, st)
        mode = session.on_text_change
        auto = mode == "verify" and s["ratio"] >= session.ratio
        hit = {"paper_id": pid, "source": "self", "relation": "text-changed", "identity": [], "dedupe_level": None,
               "reasons": ["the paper's text changed"], "versions": None,
               "jaccard": fp.jaccard(fp.fingerprint(old), fp.fingerprint(text)) if old else None,
               "survival": s["ratio"], "quotes_found": s["found"], "quotes_total": s["total"], "survival_note": None,
               "title_similarity": 1.0, "year_diff": 0, "saving_usd": round(est, 6),
               "cached": {"title": fm.get("title"), "year": fm.get("year"), "producer": "this knowledge base",
                          "model": st.get("model"), "source_ids": fm.get("source_ids") or {}},
               "local": {"title": fm.get("title"), "year": fm.get("year"), "source_ids": fm.get("source_ids") or {}},
               "decision": "reuse" if auto else ("ask" if mode == "ask" else "recard")}
        action = "reuse" if auto else ("defer" if mode == "ask" else "card")
        return {"action": action, "saving_usd": est if auto else 0.0, "hits": [hit]}
    if not session.lookups:
        return {"action": "card", "saving_usd": 0.0, "hits": []}
    hits = session.near_hits(fm, text)
    for h in hits:
        h.update(paper_id=pid, source="cache")
    if not hits:
        return {"action": "card", "saving_usd": 0.0, "hits": []}
    auto = hits[0]["decision"] == "reuse"
    return {"action": "reuse" if auto else "defer", "saving_usd": hits[0]["saving_usd"] if auto else 0.0, "hits": hits}


def plan_unacquired(session, fm_like: dict, key: dict) -> list[dict]:
    """Near hits found by work id and title for a paper or candidate that has
    no text yet. Jaccard and survival are filled in after acquire."""
    hits = session.near_hits(fm_like, None)
    for h in hits:
        h.update(key, source="cache")
        h["survival_note"] = "after acquire"
    return hits
