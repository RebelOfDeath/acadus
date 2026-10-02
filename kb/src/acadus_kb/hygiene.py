"""`acadus-kb hygiene`: the checks that keep hundreds of
concepts and challenges coherent, each finding filed as a proposal."""
from __future__ import annotations

import difflib
import json
from datetime import date

from .kb import Lock, RunLog
from .llm import BudgetExhausted
from .model import Snapshot, challenge_derived
from .proposals import file_proposal
from .providers import ProviderError
from .util import normalize_label, today as utc_today

PAIR_BATCH = 30


def _terms(e: dict) -> list[str]:
    return [normalize_label(t) for t in [e["label"], *(e.get("aliases") or [])] if normalize_label(t)]


def similar_pairs(snap: Snapshot, kind: str, fuzzy: float, jaccard: float, min_shared: int) -> list[dict]:
    reg = snap.concepts if kind == "concept" else snap.challenges
    rows = snap.concept_rows if kind == "concept" else snap.challenge_rows
    papers = {s: {r["paper_id"] for r in rows(s)} for s in reg}
    slugs = sorted(reg)
    out = []
    for i, a in enumerate(slugs):
        for b in slugs[i + 1:]:
            ea, eb = reg[a], reg[b]
            if kind == "concept" and (a in (eb.get("parents") or []) or b in (ea.get("parents") or [])):
                continue
            label_score = max((difflib.SequenceMatcher(None, x, y).ratio() for x in _terms(ea) for y in _terms(eb)), default=0)
            shared = papers[a] & papers[b]
            union = papers[a] | papers[b]
            jac = len(shared) / len(union) if union else 0.0
            if label_score > fuzzy or (jac > jaccard and len(shared) >= min_shared):
                out.append({"a": a, "b": b, "label_score": round(label_score, 3), "jaccard": round(jac, 3),
                            "shared": len(shared), "papers_a": len(papers[a]), "papers_b": len(papers[b])})
    return out


def _entry_facts(reg: dict, slug: str, count: int) -> dict:
    e = reg[slug]
    return {"slug": slug, "label": e["label"], "aliases": e.get("aliases") or [], "definition": e.get("definition") or "",
            "parents": e.get("parents") or e.get("about") or [], "paper_count": count}


def _cycles(snap: Snapshot) -> list[list[str]]:
    parents = {s: list(e.get("parents") or []) for s, e in snap.concepts.items()}
    cycles, state = [], {}

    def visit(node, path):
        state[node] = 1
        for p in parents.get(node, []):
            if state.get(p) == 1:
                cycles.append(path[path.index(p):] + [p] if p in path else [node, p])
            elif state.get(p) is None:
                visit(p, path + [p])
        state[node] = 2

    for s in sorted(parents):
        if state.get(s) is None:
            visit(s, [s])
    return cycles


def hygiene(kb, budget_usd: float | None = None, offline: bool = False, no_model: bool = False, provider=None) -> dict:
    from .pipeline import Context, ValidationFailed
    cfg = kb.config
    with Lock(kb, "hygiene"):
        ctx = Context(kb, RunLog(kb, "hygiene"), offline=offline, budget_usd=budget_usd, provider=provider)
        snap = Snapshot(ctx.store)
        use_model = not no_model
        out = {"status": "success", "proposals": [], "pairs": [], "flags": {}, "calls": 0}

        # 1. Duplicate-looking registry pairs, adjudicated by a light call.
        fuzzy, jac = float(cfg.get("hygiene.fuzzy_review")), float(cfg.get("hygiene.cooccurrence_review"))
        min_shared = int(cfg.get("hygiene.cooccurrence_min_shared") or 5)
        for kind in ("concept", "challenge"):
            pairs = similar_pairs(snap, kind, fuzzy, jac, min_shared)
            out["pairs"] += [{**p, "kind": kind} for p in pairs]
            if not pairs or not use_model:
                continue
            reg = snap.concepts if kind == "concept" else snap.challenges
            counts = {p["a"]: p["papers_a"] for p in pairs} | {p["b"]: p["papers_b"] for p in pairs}
            for i in range(0, len(pairs), PAIR_BATCH):
                batch = pairs[i:i + PAIR_BATCH]
                pack = {"kind": kind, "pairs": [{"a": _entry_facts(reg, p["a"], counts[p["a"]]),
                                                 "b": _entry_facts(reg, p["b"], counts[p["b"]]),
                                                 "shared_papers": p["shared"], "label_similarity": p["label_score"]}
                                                for p in batch]}
                try:
                    res = ctx.runner.call("hygiene_pairs", json.dumps(pack, ensure_ascii=False, indent=1),
                                          f"Review {len(batch)} {kind} pairs that look alike. The fact pack follows.",
                                          label=f"hygiene:pairs:{kind}:{i // PAIR_BATCH}")
                    out["calls"] += 1
                except (ProviderError, BudgetExhausted) as e:
                    ctx.log.event("hygiene-pairs-failed", error=str(e)[:300])
                    continue
                allowed = {(p["a"], p["b"]) for p in batch} | {(p["b"], p["a"]) for p in batch}
                for d in res.get("decisions") or []:
                    a, b = d.get("a"), d.get("b")
                    if (a, b) not in allowed:
                        continue
                    if d["verdict"] == "same":
                        keep, drop = sorted((a, b), key=lambda s: (-counts.get(s, 0), s))
                        kind_name = "merge-concepts" if kind == "concept" else "merge-challenges"
                        p = file_proposal(ctx.store, kind_name, f"Merge {drop} into {keep}", d.get("rationale") or "",
                                          [], {"from": drop, "into": keep}, created_by="hygiene")
                        out["proposals"].append(p["id"])
                    elif d["verdict"] == "parent-child" and kind == "concept" and d.get("parent") in (a, b):
                        parent = d["parent"]
                        child = b if parent == a else a
                        parents = [x for x in dict.fromkeys([*(snap.concepts[child].get("parents") or []), parent])
                                   if not snap.concepts.get(x, {}).get("root") or x == parent]
                        p = file_proposal(ctx.store, "reparent", f"Put {child} under {parent}", d.get("rationale") or "",
                                          [], {"slug": child, "parents": parents}, created_by="hygiene")
                        out["proposals"].append(p["id"])

        # 2. Overgrown concepts: propose a split.
        split_above = int(cfg.get("hygiene.split_above") or 150)
        for slug in sorted(snap.concepts):
            rows = snap.concept_rows(slug)
            pids = sorted({r["paper_id"] for r in rows})
            if len(pids) <= split_above or not use_model:
                if len(pids) > split_above:
                    out["flags"].setdefault("split_candidates", []).append(slug)
                continue
            pack = {"concept": _entry_facts(snap.concepts, slug, len(pids)),
                    "papers": [{"paper_id": r["paper_id"], "title": snap.papers[r["paper_id"]].get("title"),
                                "relation": r["relation"], "evidence": r.get("evidence")} for r in rows]}
            try:
                res = ctx.runner.call("hygiene_split", json.dumps(pack, ensure_ascii=False, indent=1),
                                      f"Propose children for the concept {slug}. The fact pack follows.", label=f"hygiene:split:{slug}")
                out["calls"] += 1
            except (ProviderError, BudgetExhausted) as e:
                ctx.log.event("hygiene-split-failed", slug=slug, error=str(e)[:300])
                continue
            children = [{"label": c["label"].strip(), "definition": c.get("definition") or "",
                         "papers": sorted(set(c.get("papers") or []) & set(pids))}
                        for c in res.get("children") or [] if c.get("label", "").strip()]
            if 2 <= len(children) <= 5 and all(c["papers"] for c in children):
                p = file_proposal(ctx.store, "split-concept", f"Split {slug} into {len(children)} children",
                                  res.get("rationale") or "", [], {"slug": slug, "children": children}, created_by="hygiene")
                out["proposals"].append(p["id"])
            else:
                ctx.log.rejected({"item": "hygiene_split", "key": slug, "reason": "needs 2 to 5 children, each with papers from the pack"})

        # 3. Stale single-paper pending candidates.
        ttl = int(cfg.get("hygiene.pending_ttl_days") or 180)
        today = date.fromisoformat(utc_today())
        for bucket, kind in (("concepts", "concept"), ("challenges", "challenge")):
            for key, e in sorted(ctx.store.pending()[bucket].items()):
                if len({p.get("text_hash") or p["paper_id"] for p in e.get("papers") or []}) != 1:
                    continue
                first = e.get("first_seen")
                if first and (today - date.fromisoformat(first)).days > ttl:
                    p = file_proposal(ctx.store, "retire-pending", f"Retire pending {kind} {e['label']!r}",
                                      f"One supporting paper and first seen {first}, over {ttl} days ago.",
                                      [{"paper_id": e["papers"][0]["paper_id"], "quote": e["papers"][0].get("evidence")}],
                                      {"kind": kind, "key": key}, created_by="hygiene")
                    out["proposals"].append(p["id"])

        # 4. Addressed challenges with a newer raises edge: flagged for the brief.
        out["flags"]["reopened_candidates"] = sorted(
            s for s in snap.challenges if ctx.store.exists(f"challenges/{s}.md")
            and challenge_derived(snap, s, ctx.store.doc(f"challenges/{s}.md")[0]).get("reopened_candidate"))

        # 5. Orphans and cycles in parent-of.
        out["flags"]["orphan_concepts"] = sorted(s for s, e in snap.concepts.items() if not e.get("parents") and not e.get("root"))
        out["flags"]["childless_roots_without_papers"] = sorted(
            s for s, e in snap.concepts.items() if e.get("root") and not snap.children(s) and not snap.concept_rows(s))
        out["flags"]["parent_cycles"] = _cycles(snap)
        out["proposals"] = sorted(set(out["proposals"]))
        try:
            ctx.commit("hygiene")
        except ValidationFailed as e:
            return {"status": "failure", "errors": e.errors[:50]}
        out["cost_usd"] = ctx.log.total_cost()
        ctx.log.finish(out)
        return out
