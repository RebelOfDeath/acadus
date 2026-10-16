"""What a newly added paper changes (the `delta` stage): one model call per
paper, run after the link stage for papers added to a knowledge base that
already had papers in it. The fact pack holds the new paper's card and its
nearest neighbours in the knowledge base; the output says how its method
differs, how its results compare, what to take away, and what was already
known. Like synthesis, it may cite only ids in its fact pack."""
from __future__ import annotations

import re

from .kb import KBError, Lock, RunLog
from .llm import stage_model, stage_version
from .model import Snapshot, paper_date
from .records import Frozen, update_paper
from .render import LIMITATIONS, split_paper_body
from .synth import _call, pack_ids
from .util import now_utc

LISTS = ("method", "results", "takeaways", "already_known")
RESULT_RELATIONS = ("agrees", "disagrees", "extends", "first")


def has_card(fm: dict) -> bool:
    return bool(((fm.get("extraction") or {}).get("stages") or {}).get("card"))


WORD = re.compile(r"[a-z][a-z0-9-]{2,}")


def _words(fm: dict) -> set[str]:
    from .search import STOPWORDS
    text = " ".join([fm.get("title") or "", *(c.get("text") or "" for c in fm.get("claims") or [])]).lower()
    return {w for w in WORD.findall(text) if w not in STOPWORDS}


def neighbours(snap: Snapshot, pid: str, k: int) -> list[str]:
    """Other carded papers ranked by overlap with this one: a typed link or
    citation either way counts most, then shared challenges and concepts,
    then shared words in titles and claims, which still finds neighbours
    while the vocabulary is young and most candidates are single-paper."""
    fm = snap.papers[pid]
    mine_c = {c["slug"] for c in fm.get("concepts") or []}
    mine_ch = {c["slug"] for c in fm.get("challenges") or []}
    mine_w = _words(fm)
    linked = {r["paper_id"] for r in fm.get("related_work") or []} | set(fm.get("cites") or [])
    scored = []
    for other, ofm in snap.papers.items():
        if other == pid or not has_card(ofm):
            continue
        score = 3.0 * len(mine_ch & {c["slug"] for c in ofm.get("challenges") or []})
        score += 2.0 * len(mine_c & {c["slug"] for c in ofm.get("concepts") or []})
        if other in linked or pid in {r["paper_id"] for r in ofm.get("related_work") or []} | set(ofm.get("cites") or []):
            score += 6
        theirs = _words(ofm)
        if mine_w and theirs:
            jaccard = len(mine_w & theirs) / len(mine_w | theirs)
            if jaccard >= 0.06:
                score += 20 * jaccard
        if score:
            scored.append((-score, -(ofm.get("year") or 0), other))
    return [p for _, _, p in sorted(scored)[:k]]


def _paper_card(store, fm: dict, full: bool) -> dict:
    _, body = store.doc(store.paper_rel(fm["paper_id"]))
    s = split_paper_body(body)
    card = {"paper_id": fm["paper_id"], "title": fm.get("title"), "year": fm.get("year"), "venue": fm.get("venue"),
            "added": paper_date(fm), "summary": s.get("Summary", "").strip(), "method": s.get("Method", "").strip(),
            "conclusions": s.get("Conclusions", "").strip(),
            "concepts": [{"slug": c["slug"], "relation": c["relation"]} for c in fm.get("concepts") or []],
            "challenges": [{"slug": c["slug"], "stance": c["stance"]} for c in fm.get("challenges") or []],
            "claims": [{"id": c["id"], "kind": c["kind"], "strength": c["strength"], "text": c["text"]}
                       for c in fm.get("claims") or [] if not c.get("superseded")]}
    if full:
        card["limitations"] = s.get(LIMITATIONS, "").strip()
        card["extraction"] = (fm.get("extraction") or {}).get("status")
    return card


def delta_pack(store, snap: Snapshot, pid: str, k: int) -> tuple[dict, list[str]]:
    near = neighbours(snap, pid, k)
    fm = snap.papers[pid]
    rels = [{"paper_id": r["paper_id"], "relation": r["relation"], "evidence": r.get("evidence")}
            for r in fm.get("related_work") or []]
    links = [{k2: l.get(k2) for k2 in ("src", "dst", "relation", "rationale")} for l in fm.get("claim_links") or []]
    pack = {
        "new_paper": _paper_card(store, fm, full=True),
        "typed_links": rels,
        "claim_links": links,
        "knowledge_base": {"papers": len(snap.papers), "compared": len(near)},
        "neighbours": [_paper_card(store, snap.papers[p], full=False) for p in near],
    }
    return pack, near


def clean(out: dict) -> dict:
    res = {"headline": (out.get("headline") or "").strip()}
    for key in LISTS:
        items = []
        for p in out.get(key) or []:
            text = (p.get("text") or "").strip()
            if not text:
                continue
            item = {"text": text, "papers": list(p.get("papers") or []), "claims": list(p.get("claims") or [])}
            if key == "results":
                item["relation"] = p.get("relation") if p.get("relation") in RESULT_RELATIONS else "first"
            items.append(item)
        res[key] = items
    return res


def delta_one(ctx, snap: Snapshot, pid: str) -> bool:
    fm = snap.papers.get(pid)
    if fm is None or not has_card(fm) or fm.get("human_reviewed"):
        return False
    k = int(ctx.kb.config.get("delta.neighbours") or 8)
    pack, near = delta_pack(ctx.store, snap, pid, k)
    if not near:
        ctx.log.event("delta-skipped", paper_id=pid, reason="no related papers in the knowledge base yet")
        return False
    out = _call(ctx, "delta", pack, f"Write what {pid} changes relative to the knowledge base.", f"delta:{pid}",
                pack_ids(pack))
    if out is None:
        return False
    record = {**clean(out), "compared": near, "version": stage_version(ctx.kb, "delta"),
              "model": stage_model(ctx.kb, "delta")[0], "at": now_utc()}
    try:
        update_paper(ctx.store, pid, lambda f: f.__setitem__("delta", record), ctx.labels())
    except Frozen:
        return False
    snap.papers[pid]["delta"] = record
    return True


def stage_delta(ctx, pids: list[str]) -> dict:
    snap = Snapshot(ctx.store)
    written, skipped = [], []
    for pid in pids:
        (written if delta_one(ctx, snap, pid) else skipped).append(pid)
    ctx.commit("delta")
    return {"written": written, "skipped": skipped}


def delta_command(kb, ids: list[str], missing: bool = False, budget_usd: float | None = None, provider=None) -> dict:
    from . import index
    from .pipeline import Context, ValidationFailed
    with Lock(kb, "delta"):
        log = RunLog(kb, "delta")
        ctx = Context(kb, log, offline=True, budget_usd=budget_usd, provider=provider)
        snap = Snapshot(ctx.store)
        targets = list(ids)
        for pid in targets:
            if pid not in snap.papers:
                raise KBError(f"no paper {pid!r}")
        if missing:
            targets += sorted(p for p, fm in snap.papers.items() if has_card(fm) and not fm.get("delta") and p not in targets)
        try:
            out = stage_delta(ctx, targets)
        except ValidationFailed as e:
            return {"status": "failure", "errors": e.errors[:50]}
        out["cost_usd"] = log.total_cost()
        log.finish(out)
    index.update(kb)
    return {"status": "success", **out}


def renamed(log, pid: str) -> str:
    """Follows `paper-renamed` events, since a first card may firm up a
    guessed id before the delta stage runs."""
    for e in log.data.get("events") or []:
        if e.get("event") == "paper-renamed" and e.get("old") == pid:
            pid = e["new"]
    return pid


def render_delta(delta: dict) -> str:
    from .synth import _points
    parts = []
    if delta.get("headline"):
        parts.append(f"**{delta['headline']}**")
    heads = {"method": "How the method differs", "results": "How the results compare",
             "takeaways": "Takeaways", "already_known": "Already in this knowledge base"}
    for key in LISTS:
        items = delta.get(key) or []
        if not items:
            continue
        if key == "results":
            items = [{**p, "text": f"*{p.get('relation', 'first')}*: {p['text']}"} for p in items]
        parts.append(f"### {heads[key]}\n{_points(items, '')}")
    compared = ", ".join(f"[[papers/{p}]]" for p in delta.get("compared") or [])
    if compared:
        parts.append(f"_Compared with {compared}._")
    return "\n\n".join(parts)

