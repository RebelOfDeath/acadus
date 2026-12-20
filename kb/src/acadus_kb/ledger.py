"""`acadus-kb ledger`: what this knowledge base paid for cards and what the
paper cache saved it.

Spending comes from the run logs (every model call has a cost, a model, and a
time). Reuse comes from the `card-reused` and `card-retained` events in the
same logs. A reused or retained card also records itself on the paper's card
stage record (`reused` or `retained`, with the run it happened in); a record
whose run log is gone still counts, so deleting old logs does not erase the
savings. Reuse saves what the cached card cost its producer; a card kept for
a changed text saves an estimate at list price and is marked as one."""
from __future__ import annotations

import json

from .kb import KBError, Store

GROUPS = ("kb", "model", "day")
ZERO = {"cards_paid": 0, "card_usd": 0.0, "other_usd": 0.0, "cards_reused": 0, "cards_retained": 0, "saved_usd": 0.0}


def _row(rows: dict, key: str) -> dict:
    return rows.setdefault(key, {"key": key, **ZERO})


def _runs(kb):
    """(file stem, parsed run log) for every readable log, oldest first."""
    if kb.runs.exists():
        for p in sorted(kb.runs.glob("*.json")):
            try:
                yield p.stem, json.loads(p.read_text(encoding="utf-8"))
            except ValueError:
                continue


def ledger(kb, by: str = "kb") -> dict:
    if by not in GROUPS:
        raise KBError(f"--by must be one of {', '.join(GROUPS)}")
    name = kb.config.get("kb.name") or kb.root.name
    rows: dict[str, dict] = {}
    seen_runs = set()
    for stem, run in _runs(kb):
        day = (run.get("started_at") or "")[:10] or "unknown"
        paid_cards = set()
        for c in run.get("calls") or []:
            key = {"kb": name, "model": c.get("model") or "unknown", "day": (c.get("started_at") or run.get("started_at") or "")[:10] or day}[by]
            row = _row(rows, key)
            cost = c.get("total_cost_usd") or 0.0
            if c.get("stage") == "card":
                row["card_usd"] += cost
                if c.get("ok") and (key, c.get("label")) not in paid_cards:
                    paid_cards.add((key, c.get("label")))
                    row["cards_paid"] += 1
            else:
                row["other_usd"] += cost
        for e in run.get("events") or []:
            if e.get("event") not in ("card-reused", "card-retained"):
                continue
            key = {"kb": name, "model": e.get("model") or "unknown", "day": (e.get("at") or day)[:10]}[by]
            row = _row(rows, key)
            row["cards_reused" if e["event"] == "card-reused" else "cards_retained"] += 1
            row["saved_usd"] += e.get("saving_usd") or 0.0
        seen_runs.add(stem)
    for _rel, fm, _ in Store(kb).papers():
        st = ((fm.get("extraction") or {}).get("stages") or {}).get("card") or {}
        for field, column in (("reused", "cards_reused"), ("retained", "cards_retained")):
            rec = st.get(field)
            if not rec or rec.get("run") in seen_runs:
                continue
            key = {"kb": name, "model": st.get("model") or "unknown", "day": (st.get("at") or "")[:10] or "unknown"}[by]
            row = _row(rows, key)
            row[column] += 1
            row["saved_usd"] += rec.get("saving_usd") or 0.0
    out = [{k: (round(v, 4) if isinstance(v, float) else v) for k, v in r.items()} for _, r in sorted(rows.items())]
    total = {k: round(sum(r[k] for r in out), 4) if isinstance(ZERO[k], float) else sum(r[k] for r in out) for k in ZERO}
    result = {"status": "success", "by": by, "rows": out, "total": total}
    from .papercache import CacheSession
    session = CacheSession(kb)
    if session.enabled:
        try:
            result["cache"] = session.backend.stats()
        except Exception as e:
            result["cache"] = {"backend": session.backend.name, "error": str(e)}
    return result
