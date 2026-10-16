"""`acadus-kb recard`: run the card stage again for papers whose cards are
current, on purpose. A model change alone never marks a card stale, so this
is how a knowledge base moves to a new model, a paper at a time or all at
once, with the cost shown first (`--plan`) and capped (`--budget-usd`)."""
from __future__ import annotations

from .card import card_model, older_model_cards
from .kb import KBError, Store
from .llm import stage_model


def select(kb, ids: list[str] | None = None, older_than_model: bool = False, everything: bool = False) -> dict:
    """The papers a recard run would re-card, and the ones it leaves alone."""
    if not (ids or older_than_model or everything):
        raise KBError("say what to re-card: --older-than-model, --only ID..., or --all")
    store = Store(kb)
    known = {fm["paper_id"]: fm for _rel, fm, _ in store.papers()}
    unknown = [i for i in ids or [] if i not in known]
    if unknown:
        raise KBError(f"no such paper: {', '.join(unknown)}")
    wanted = set(ids) if ids else set(known)
    if older_than_model:
        wanted &= set(older_model_cards(kb, store))
    selected, skipped = [], {"human_reviewed": [], "no_card": []}
    for pid in sorted(wanted):
        fm = known[pid]
        if fm.get("human_reviewed"):
            skipped["human_reviewed"].append(pid)
        elif not ((fm.get("extraction") or {}).get("stages") or {}).get("card"):
            skipped["no_card"].append(pid)
        else:
            selected.append(pid)
    return {"papers": selected, "skipped": skipped,
            "models": {pid: card_model(kb, known[pid]) for pid in selected}, "target_model": stage_model(kb, "card")[0]}


def recard(kb, ids: list[str] | None = None, older_than_model: bool = False, everything: bool = False,
           plan: bool = False, budget_usd: float | None = None, offline: bool = False, provider=None) -> dict:
    from .pipeline import sync
    chosen = select(kb, ids, older_than_model, everything)
    papers = set(chosen["papers"])
    if not papers:
        return {"status": "nothing-to-do", "reason": "no card matches", "skipped": chosen["skipped"]}
    res = sync(kb, plan=plan, budget_usd=budget_usd, offline=offline, only=papers, recard=papers, include_sources=False,
               command="recard", provider=provider)
    res["recard"] = {k: v for k, v in chosen.items() if k != "papers"} | {"count": len(papers), "papers": sorted(papers)}
    return res
