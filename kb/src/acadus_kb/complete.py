"""Completion: candidates that enough papers name but that lack a field
promotion needs. A card gives a definition and parents only when it thinks
a concept is new, so a well-known term (CodeBLEU, cyclomatic complexity)
can gather any number of papers and never promote. One light call per 50
such candidates drafts the missing definition and parents (for a concept)
or statement and scope (for a challenge) from the papers' own quotes and
the nearest registry entries; promotion then runs as usual.

Code keeps only what fits: a definition fills an empty one, parents fill
empty parents, and a challenge's scope must name registry slugs. A
candidate is offered again only after it gains papers."""
from __future__ import annotations

import json

from .proposals import file_proposal, same_patch_open
from .resolve import Vocabulary
from .util import today

BATCH = 50
NEIGHBOURS = 12


def incomplete(vocab: Vocabulary, keys: set[tuple[str, str]] | None = None, force: bool = False) -> list[tuple[str, str]]:
    """(bucket, key) for every candidate at the threshold that misses a field."""
    out = []
    for bucket, kind in (("concepts", "concept"), ("challenges", "challenge")):
        for key, e in sorted(vocab.pending[bucket].items()):
            if keys is not None and (bucket, key) not in keys:
                continue
            if e.get("possible_alias_of") or vocab.distinct_papers(e) < vocab.min_papers:
                continue
            if kind == "concept":
                missing = not e.get("definition") or not e.get("parents")
            else:
                missing = not e.get("definition") or not vocab._resolve_parents(e.get("about") or [])
            done = (e.get("completion") or {}).get("papers")
            if missing and (force or done is None or vocab.distinct_papers(e) > done):
                out.append((bucket, key))
    return out


def fact_pack(vocab: Vocabulary, items: list[tuple[str, str]]) -> dict:
    roots = [{"slug": e["slug"], "label": e["label"]} for e in vocab.registry["concept"] if e.get("root")]
    cands = []
    for bucket, key in items:
        e = vocab.pending[bucket][key]
        kind = "concept" if bucket == "concepts" else "challenge"
        near: dict[str, float] = {}
        for label in [e["label"], *(e.get("about") or [] if kind == "challenge" else e.get("parents") or [])]:
            for score, slug in vocab.nearest("concept", label, NEIGHBOURS):
                near[slug] = max(score, near.get(slug, 0))
        nearest = []
        for slug, score in sorted(near.items(), key=lambda x: -x[1])[:NEIGHBOURS]:
            reg = vocab.entry("concept", slug)
            nearest.append({"slug": slug, "label": reg["label"], "definition": reg.get("definition") or ""})
        rel = "relation" if kind == "concept" else "stance"
        cands.append({
            "key": key, "kind": kind, "label": e["label"], "aliases": e.get("aliases") or [],
            "has": {"definition": e.get("definition") or None,
                    ("parents" if kind == "concept" else "about"): e.get("parents" if kind == "concept" else "about") or []},
            "quotes": [{"paper_id": p["paper_id"], rel: p.get(rel), "quote": p.get("evidence")}
                       for p in e["papers"][:6] if p.get("evidence")],
            "nearest_registry": nearest,
        })
    return {"roots": roots, "candidates": cands}


def apply_completion(vocab: Vocabulary, bucket: str, key: str, answer: dict) -> bool:
    e = vocab.pending[bucket].get(key)
    if e is None:
        return False
    e["completion"] = {"at": today(), "papers": vocab.distinct_papers(e)}
    definition = (answer.get("definition") or "").strip()
    if not definition:
        return False
    changed = False
    if not e.get("definition"):
        e["definition"] = definition
        changed = True
    if bucket == "concepts":
        parents = [p.strip() for p in answer.get("parents") or [] if p and p.strip()][:3]
        if parents and not e.get("parents"):
            # A slug answer is turned back into its label, the form pending
            # entries keep, so the matcher resolves it like any other.
            e["parents"] = [(vocab.entry("concept", p) or {}).get("label") or p for p in parents]
            changed = True
    else:
        about = [s for s in answer.get("about") or [] if vocab.entry("concept", s)][:3]
        if about and not vocab._resolve_parents(e.get("about") or []):
            e["about"] = [vocab.entry("concept", s)["label"] for s in about]
            changed = True
    return changed


def complete(ctx, vocab: Vocabulary, keys: set[tuple[str, str]] | None = None, force: bool = False) -> dict:
    out = {"candidates": 0, "completed": [], "declined": [], "calls": 0}
    todo = incomplete(vocab, keys, force)
    out["candidates"] = len(todo)
    from .llm import BudgetExhausted
    from .providers import ProviderError
    for i in range(0, len(todo), BATCH):
        batch = [t for t in todo[i:i + BATCH] if t[1] in vocab.pending[t[0]]]
        if not batch:
            continue
        pack = fact_pack(vocab, batch)
        try:
            result = ctx.runner.call("complete", json.dumps(pack, ensure_ascii=False, indent=1),
                                     f"Complete {len(batch)} vocabulary candidates. The fact pack follows.",
                                     label=f"complete:{i // BATCH}")
        except (ProviderError, BudgetExhausted) as e:
            ctx.log.event("complete-failed", error=str(e))
            break
        out["calls"] += 1
        answers = {a.get("key"): a for a in result.get("completions") or []}
        for bucket, key in batch:
            if apply_completion(vocab, bucket, key, answers.get(key) or {}):
                out["completed"].append(key)
            else:
                out["declined"].append(key)
    vocab.save()
    return out


def propose_reviews(ctx, vocab: Vocabulary) -> list[str]:
    """A promote-challenge proposal for each challenge that only addressing
    papers support; a human decides whether it is a real open problem."""
    filed = []
    for key, e, about in vocab.review_candidates():
        patch = {"kind": "challenge", "pending_key": key, "label": e["label"], "statement": e["definition"], "about": about}
        if same_patch_open(ctx.store, "promote-challenge", patch):
            continue
        p = file_proposal(
            ctx.store, "promote-challenge",
            summary=f"Promote the challenge {e['label']!r}",
            rationale=(f"{vocab.distinct_papers(e)} papers name it, but every one addresses it; none raises, evidences, "
                       "or reframes it. Approve if it is a real open problem in the field, reject if the papers merely "
                       f"share a goal. Statement: {e['definition']}"),
            evidence=[{"paper_id": p["paper_id"], "quote": p.get("evidence")} for p in e["papers"][:5]],
            patch=patch, created_by="resolve",
        )
        if (p.get("decision") or {}).get("outcome") is None:
            filed.append(p["id"])
    return filed


def promote_command(kb, keys: set[tuple[str, str]] | None = None, budget_usd: float | None = None,
                    provider=None) -> dict:
    """`acadus-kb promote`: completion and promotion now, without a sync.
    Given keys, those candidates are completed even if they were offered
    before."""
    from . import index
    from .kb import Lock, RunLog
    from .pipeline import Context, ValidationFailed
    from .stages import settle_vocabulary
    with Lock(kb, "promote"):
        log = RunLog(kb, "promote")
        ctx = Context(kb, log, offline=True, budget_usd=budget_usd, provider=provider)
        vocab = Vocabulary(ctx.store, kb.config)
        if keys:
            missing = [k for b, k in keys if k not in vocab.pending[b]]
            if missing:
                from .kb import KBError
                raise KBError(f"no pending candidate {missing[0]!r}")
        before = {k: list(v) for k, v in vocab.promoted.items()}
        summary = {"status": "success"}
        try:
            settle_vocabulary(ctx, vocab)
            summary["complete"] = complete(ctx, vocab, keys=keys, force=bool(keys))
            settle_vocabulary(ctx, vocab)
            summary["review_proposals"] = propose_reviews(ctx, vocab)
            ctx.commit("promote")
        except ValidationFailed as e:
            summary = {"status": "failure", "errors": e.errors[:50]}
        summary["promoted"] = {k: [s for s in v if s not in before[k]] for k, v in vocab.promoted.items()}
        if ctx._runner is not None and ctx._runner.fatal_error:
            summary["status"], summary["reason"] = "partial", f"model provider unavailable: {ctx._runner.fatal_error}"
        summary["cost_usd"] = log.total_cost()
        log.finish(summary)
    index.update(kb)
    return summary
