"""Alias adjudication: one light model call per sync over the
candidates that entered or grew in pending during the run. Its only outputs
are add-alias proposals and deterministic pending merges."""
from __future__ import annotations

import difflib
import json

from .proposals import file_proposal
from .resolve import Vocabulary, _norm

BATCH = 50


def fact_pack(vocab: Vocabulary, bucket: str, keys: list[str], neighbors: int) -> dict:
    kind = "concept" if bucket == "concepts" else "challenge"
    items = []
    pending = vocab.pending[bucket]
    for key in keys:
        e = pending[key]
        near = []
        for score, slug in vocab.nearest(kind, e["label"], neighbors):
            reg = vocab.entry(kind, slug)
            near.append({"slug": slug, "label": reg["label"], "definition": reg.get("definition") or "",
                         "score": round(score, 3)})
        others = sorted(((difflib.SequenceMatcher(None, key, k).ratio(), k) for k in pending if k != key), reverse=True)[:5]
        items.append({
            "key": key, "kind": kind, "label": e["label"], "aliases": e.get("aliases") or [],
            "definition": e.get("definition") or "",
            "evidence": next((p.get("evidence") for p in e["papers"] if p.get("evidence")), ""),
            "nearest_registry": near,
            "nearest_pending": [{"key": k, "label": pending[k]["label"], "definition": pending[k].get("definition") or ""}
                                for _, k in others],
        })
    return {"candidates": items}


def merge_pending(vocab: Vocabulary, bucket: str, a: str, b: str) -> str:
    """Folds the smaller entry into the larger, keeping both labels and the
    union of supporting papers. Returns the surviving key."""
    pend = vocab.pending[bucket]
    ea, eb = pend[a], pend[b]
    keep, drop = (a, b) if (len(ea["papers"]), b) >= (len(eb["papers"]), a) else (b, a)
    k, d = pend[keep], pend[drop]
    for label in [d["label"], *d.get("aliases", [])]:
        if _norm(label) != _norm(k["label"]) and label not in k["aliases"]:
            k["aliases"].append(label)
    have = {(p["paper_id"], p.get("text_hash")) for p in k["papers"]}
    k["papers"] += [p for p in d["papers"] if (p["paper_id"], p.get("text_hash")) not in have]
    structure = "parents" if bucket == "concepts" else "about"
    known = {_norm(s) for s in k.get(structure) or []}
    for s in d.get(structure) or []:
        if _norm(s) not in known:
            k.setdefault(structure, []).append(s)
    if not k.get("definition") and d.get("definition"):
        k["definition"] = d["definition"]
    k["first_seen"] = min(filter(None, [k.get("first_seen"), d.get("first_seen")]), default=None)
    del pend[drop]
    return keep


def adjudicate(ctx, vocab: Vocabulary) -> dict:
    out = {"candidates": 0, "proposals": [], "pending_merges": [], "dropped_answers": 0, "calls": 0}
    if not ctx.kb.config.get("resolve.adjudicate"):
        return out
    neighbors = int(ctx.kb.config.get("resolve.adjudicate_neighbors") or 10)
    for bucket in ("concepts", "challenges"):
        kind = "concept" if bucket == "concepts" else "challenge"
        keys = sorted(k for k in vocab.touched_pending[bucket]
                      if k in vocab.pending[bucket] and not vocab.pending[bucket][k].get("possible_alias_of"))
        if not keys or (not vocab.registry[kind] and len(vocab.pending[bucket]) < 2):
            continue
        out["candidates"] += len(keys)
        for i in range(0, len(keys), BATCH):
            # An earlier batch's decisions may have merged some of these away.
            batch = [k for k in keys[i:i + BATCH] if k in vocab.pending[bucket]]
            if not batch:
                continue
            pack = fact_pack(vocab, bucket, batch, neighbors)
            from .llm import BudgetExhausted
            from .providers import ProviderError
            try:
                result = ctx.runner.call("adjudicate", json.dumps(pack, ensure_ascii=False, indent=1),
                                         f"Adjudicate {len(batch)} {kind} candidates against the vocabulary. The fact pack follows.",
                                         label=f"adjudicate:{bucket}:{i // BATCH}")
            except (ProviderError, BudgetExhausted) as e:
                ctx.log.event("adjudicate-failed", error=str(e))
                continue
            out["calls"] += 1
            allowed_reg = {e["slug"] for e in vocab.registry[kind]}
            for d in result.get("decisions") or []:
                key = d.get("key")
                if key not in vocab.pending[bucket]:
                    out["dropped_answers"] += 1
                    continue
                target = d.get("same_as_registry")
                if target:
                    if target not in allowed_reg:
                        out["dropped_answers"] += 1
                        continue
                    entry = vocab.pending[bucket][key]
                    reg = vocab.entry(kind, target)
                    p = file_proposal(
                        ctx.store, "add-alias",
                        summary=f"Treat {kind} candidate {entry['label']!r} as an alias of {target}",
                        rationale=d.get("reason") or "",
                        evidence=[{"paper_id": x["paper_id"], "quote": x.get("evidence")} for x in entry["papers"][:5]],
                        patch={"kind": kind, "pending_key": key, "slug": target, "aliases": [entry["label"], *entry.get("aliases", [])]},
                        created_by="adjudicate",
                    )
                    if (p.get("decision") or {}).get("outcome") == "rejected":
                        continue
                    entry["possible_alias_of"] = target
                    out["proposals"].append(p["id"])
                    ctx.log.event("add-alias-proposed", kind=kind, candidate=entry["label"], slug=target,
                                  registry_label=reg["label"])
                    continue
                other = d.get("same_as_pending")
                if other:
                    if other == key or other not in vocab.pending[bucket]:
                        out["dropped_answers"] += 1
                        continue
                    kept = merge_pending(vocab, bucket, key, other)
                    out["pending_merges"].append({"kept": kept, "merged": other if kept == key else key})
    return out
