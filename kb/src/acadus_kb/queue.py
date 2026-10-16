"""The reading queue: no model call. Each unread paper's
score is a weighted sum, printed with every row so the ranking can be
inspected:

    score = w_cited_by_read         x (read papers in the KB that cite it)
          + w_typed_mention_by_read x (read papers that build on, extend,
                                       replicate, contradict, or compare against it)
          + w_focus_overlap         x (its concepts inside [focus] concepts
                                       or their descendants)
          + w_recency               x max(0, 1 - age_in_years / recency_years)

Weights live in [queue] in acadus-kb.toml. A paper with `reading.priority`
set sorts ahead of every unscored paper, highest priority first. "Read",
"unread", the priorities, and the focus concepts are the asking person's:
the record files in a personal KB, that user's overlay in a shared one. Papers the
read papers cite or mention but that are not in the knowledge base yet are
listed too (`in_kb: false`), scored on the same terms."""
from __future__ import annotations

import json
from . import index, personal
from .query import concept_scope
from .util import normalize_label, today

TYPED = ("builds-on", "contradicts", "replicates", "extends", "compares-against")


def reading_queue(kb, n: int = 20, user=None, layer=None, ctx_layers=()) -> list[dict]:
    from .upstreams import has_upstreams
    if has_upstreams(kb):
        from . import layered
        return layered.queue(kb, n=n, user=user, layer=layer, ctx_layers=ctx_layers)
    return queue_rows(kb, kb, personal.for_kb(kb, user))[:n]


def queue_rows(index_kb, cfg_kb, state) -> list[dict]:
    """Every unread paper of `index_kb` (and the external references of its
    read papers), scored with the weights of `cfg_kb` and the reading state
    and focus concepts in `state`, best first. The knowledge base and the
    person's state come apart so a layer of another KB can be ranked with
    this KB's weights and the reader's own marks."""
    cfg = cfg_kb.config
    w = {k: float(cfg.get(f"queue.{k}")) for k in ("w_cited_by_read", "w_typed_mention_by_read", "w_focus_overlap", "w_recency")}
    horizon = float(cfg.get("queue.recency_years") or 5)
    this_year = int(today()[:4])
    con = index.open_read(index_kb)
    try:
        papers = {r["id"]: json.loads(r["json"]) for r in con.execute("SELECT id, json FROM nodes WHERE kind = 'paper'")}
        blocks = {pid: state.reading_for(p) or {} for pid, p in papers.items()}
        read = {pid for pid, b in blocks.items() if b.get("status") == "read"}
        focus: set[str] = set()
        for slug in state.focus_concepts():
            focus |= set(concept_scope(con, slug))

        def recency(year) -> float:
            return max(0.0, 1 - (this_year - int(year)) / horizon) if year else 0.0

        rows = []
        for pid, p in papers.items():
            if blocks[pid].get("status") != "unread":
                continue
            citers = sorted({r["src"] for r in con.execute(
                "SELECT src FROM edges WHERE dst = ? AND relation = 'cites'", (pid,)) if r["src"] in read})
            typed = sorted({(r["src"], r["relation"]) for r in con.execute(
                f"SELECT src, relation FROM edges WHERE dst = ? AND relation IN ({','.join('?' * len(TYPED))})",
                (pid, *TYPED)) if r["src"] in read})
            overlap = sorted({c["slug"] for c in p.get("concepts") or []} & focus)
            rec = recency(p.get("year"))
            parts = {"cited_by_read": len(citers), "typed_mentions_by_read": len(typed), "focus_overlap": len(overlap),
                     "recency": round(rec, 3)}
            score = (w["w_cited_by_read"] * len(citers) + w["w_typed_mention_by_read"] * len(typed)
                     + w["w_focus_overlap"] * len(overlap) + w["w_recency"] * rec)
            rows.append({"id": pid, "in_kb": True, "title": p.get("title"), "year": p.get("year"),
                         "priority": blocks[pid].get("priority"), "score": round(score, 3),
                         "breakdown": parts, "cited_by": citers, "typed_by": [f"{s} {r}" for s, r in typed],
                         "focus_concepts": overlap})
        if cfg.get("queue.include_external"):
            rows += _external(con, read, w, recency)
    finally:
        con.close()
    for r in rows:
        r["why"] = _why(r)
    rows.sort(key=lambda r: (r.get("priority") is None, -(r.get("priority") or 0), -r["score"], r["id"]))
    return rows


def _external(con, read: set[str], w: dict, recency) -> list[dict]:
    groups: dict[str, dict] = {}
    for r in con.execute("SELECT paper_id, ref_doi, ref_arxiv, ref_title, ref_year, relation FROM external_refs "
                         "WHERE resolved_paper_id IS NULL"):
        if r["paper_id"] not in read:
            continue
        key = (f"doi:{r['ref_doi'].lower()}" if r["ref_doi"] else f"arxiv:{r['ref_arxiv']}" if r["ref_arxiv"]
               else f"title:{normalize_label(r['ref_title'] or '')}")
        if key == "title:":
            continue
        g = groups.setdefault(key, {"id": key, "in_kb": False, "title": r["ref_title"], "year": r["ref_year"],
                                    "priority": None, "cited_by": set(), "typed_by": set()})
        g["year"] = g["year"] or r["ref_year"]
        if r["relation"] == "cites":
            g["cited_by"].add(r["paper_id"])
        else:
            g["typed_by"].add(f"{r['paper_id']} {r['relation']}")
    out = []
    for g in groups.values():
        rec = recency(g["year"])
        score = w["w_cited_by_read"] * len(g["cited_by"]) + w["w_typed_mention_by_read"] * len(g["typed_by"]) + w["w_recency"] * rec
        out.append({**g, "cited_by": sorted(g["cited_by"]), "typed_by": sorted(g["typed_by"]), "focus_concepts": [],
                    "score": round(score, 3), "breakdown": {"cited_by_read": len(g["cited_by"]),
                                                            "typed_mentions_by_read": len(g["typed_by"]),
                                                            "focus_overlap": 0, "recency": round(rec, 3)}})
    return out


def _why(r: dict) -> str:
    b = r["breakdown"]
    bits = []
    if r.get("priority") is not None:
        bits.append(f"priority {r['priority']}")
    if b["cited_by_read"]:
        bits.append(f"cited by {b['cited_by_read']} read paper{'s' if b['cited_by_read'] != 1 else ''}")
    if b["typed_mentions_by_read"]:
        rels = sorted({t.split(' ', 1)[1] for t in r["typed_by"]})
        bits.append(f"{', '.join(rels)} from {b['typed_mentions_by_read']} read paper{'s' if b['typed_mentions_by_read'] != 1 else ''}")
    if b["focus_overlap"]:
        bits.append(f"{b['focus_overlap']} focus concept{'s' if b['focus_overlap'] != 1 else ''}")
    if b["recency"]:
        bits.append(f"recency {b['recency']}")
    if not r["in_kb"]:
        bits.append("not in the knowledge base yet")
    return "; ".join(bits) or "no signal"
