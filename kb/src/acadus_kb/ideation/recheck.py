"""Re-checking ideas when new papers arrive: the `after_sync` hook.

Free by default. From the sync summary's new papers, the claims they carry are matched lexically (SQLite FTS5 over
the claims, queried with each active or draft idea's statement) and the best pairs, at most 20 per sync, are listed
in the summary as `recheck_candidates`. With `[ideation] recheck = true`, the light model judges each pair in batches
of up to 10 (stage `ideation.recheck`): supports, contests, extends, or none, with a quote. Code checks the quote
against the claim and files `ideation-ground` proposals for what survives, never more than
`[ideation] recheck_budget_usd` of model spend, held to what is left of the sync's own `--budget-usd` and to the server's
Ask ceiling on a hosted KB. Nothing is applied: a person accepts a proposal."""
from __future__ import annotations

import json
import re
import sqlite3

from acadus_kb import extensions, providers
from acadus_kb.kb import KB, KBError, Store
from acadus_kb.proposals import file_proposal
from acadus_kb.search import STOPWORDS
from acadus_kb.validate import Validator

from . import ops
from .grounding import holds
from .model import LOCAL
from .proposals import patch_problem

STAGE = "ideation.recheck"
MAX_PAIRS, BATCH = 20, 10
MIN_SHARED = 2
CREATED_BY = "ideation-recheck"
WATCHED = ("draft", "active")


def _stem(word: str) -> str:
    return word[:-1] if word.endswith("s") and len(word) > 4 else word


def terms(text: str) -> set[str]:
    return {_stem(w) for w in re.findall(r"[a-z][a-z0-9']{3,}", (text or "").lower()) if w not in STOPWORDS}


def new_claims(store: Store, paper_ids) -> list[dict]:
    """The current claims of the given papers: id, paper, text, evidence."""
    wanted = set(paper_ids or [])
    out = []
    for _, fm, _ in store.papers():
        if fm.get("paper_id") not in wanted:
            continue
        for c in fm.get("claims") or []:
            if not c.get("superseded") and c.get("text") and c.get("id"):
                out.append({"id": c["id"], "paper": fm["paper_id"], "text": c["text"], "evidence": c.get("evidence") or ""})
    return out


def watched_ideas(store: Store) -> list[dict]:
    out = []
    for iid in ops.ids(store):
        fm, _ = ops.load(store, iid)
        if fm["status"] in WATCHED:
            out.append(fm)
    return out


def candidates(ideas: list[dict], claims: list[dict], cap: int = MAX_PAIRS) -> list[dict]:
    """Idea and claim pairs that share at least two significant terms, best first, at most `cap`. An FTS5 table
    over the claims ranks them; an idea already grounded on a claim is not paired with it again."""
    if not ideas or not claims:
        return []
    con = sqlite3.connect(":memory:")
    try:
        con.execute("CREATE VIRTUAL TABLE c USING fts5(id UNINDEXED, body)")
        con.executemany("INSERT INTO c(id, body) VALUES (?, ?)", [(c["id"], f"{c['text']} {c['evidence']}") for c in claims])
        by_id = {c["id"]: c for c in claims}
        pairs = []
        for fm in ideas:
            have = {e["target"] for e in fm["grounding"]}
            words = sorted(terms(fm["statement"]))
            if not words:
                continue
            expr = " OR ".join(f'"{w}"' for w in words)
            for cid, score in con.execute("SELECT id, bm25(c) FROM c WHERE c MATCH ? ORDER BY bm25(c)", (expr,)):
                if cid in have:
                    continue
                shared = terms(fm["statement"]) & terms(f"{by_id[cid]['text']} {by_id[cid]['evidence']}")
                if len(shared) >= MIN_SHARED:
                    pairs.append({"idea": fm["idea_id"], "claim": cid, "paper": by_id[cid]["paper"],
                                  "shared_terms": sorted(shared), "_score": (-len(shared), score)})
    finally:
        con.close()
    pairs.sort(key=lambda p: (p["_score"], p["idea"], p["claim"]))
    return [{k: v for k, v in p.items() if k != "_score"} for p in pairs[:cap]]


def after_sync(kb: KB, summary: dict, log) -> dict | None:
    """The hook. Returns the part of the sync summary under `extensions.ideation`, or None when nothing is new."""
    papers = summary.get("new_papers") or []
    if not papers:
        return None
    cfg = extensions.ext_config(kb, extensions.installed()["ideation"])
    enabled = extensions.config_flag(cfg, "recheck")      # a bad value is an error whether or not there is a pair to check
    budget = extensions.capped_budget(kb, extensions.config_budget(cfg, "recheck_budget_usd", 0.25), "[ideation] recheck_budget_usd")
    store = Store(kb)
    ideas = watched_ideas(store)
    claims = new_claims(store, papers)
    pairs = candidates(ideas, claims)
    out: dict = {"recheck_candidates": pairs}
    if not pairs or not enabled:
        return out
    sync_budget = log.data.get("budget_usd") if log is not None else None     # the sync's own `--budget-usd`, if it has one
    if sync_budget is not None:
        left = float(sync_budget) - log.total_cost()
        if left <= 0:
            out["recheck_notes"] = [f"the re-check was skipped: the sync's --budget-usd of ${float(sync_budget):.2f} is spent"]
            return out
        budget = min(budget, left)
    try:
        out.update(judge(kb, log, store, ideas, claims, pairs, budget))
    except Exception as e:      # the candidates are still listed; the sync goes on
        out["recheck_error"] = f"{type(e).__name__}: {e}"
    return out


def judge(kb: KB, log, store: Store, ideas: list[dict], claims: list[dict], pairs: list[dict], budget: float) -> dict:
    from acadus_kb.llm import BudgetExhausted, Runner
    from acadus_kb.providers import ProviderError
    idea = {fm["idea_id"]: fm for fm in ideas}
    claim = {c["id"]: c for c in claims}
    runner = Runner(kb, providers.get_provider(kb), log, budget_usd=budget)
    patches, dropped, notes = [], [], []
    for start in range(0, len(pairs), BATCH):
        batch = pairs[start:start + BATCH]
        keyed = {str(i): p for i, p in enumerate(batch, start=1)}
        data = {"pairs": [{"key": k, "idea": {"id": p["idea"], "type": idea[p["idea"]]["type"], "title": idea[p["idea"]]["title"],
                                              "statement": idea[p["idea"]]["statement"]},
                           "claim": {k2: claim[p["claim"]][k2] for k2 in ("id", "paper", "text", "evidence")}}
                          for k, p in keyed.items()]}
        try:
            answer = runner.call(STAGE, json.dumps(data, ensure_ascii=False, indent=1),
                                 "Say how each new claim bears on its idea. The JSON follows.", label=f"recheck:{start // BATCH + 1}")
        except BudgetExhausted as e:
            notes.append(str(e))
            break
        except ProviderError as e:
            notes.append(f"a batch failed: {e}")
            continue
        for j in answer.get("judgments") or []:
            p = keyed.get(j.get("key"))
            if p is None or j.get("relation") == "none":
                continue
            c = claim[p["claim"]]
            if not holds(j.get("quote") or "", [c["text"], c["evidence"]]):
                dropped.append({"idea": p["idea"], "claim": p["claim"], "reason": "the quote is not text the claim holds"})
                continue
            patch = {"idea_id": p["idea"], "target": p["claim"], "layer": LOCAL, "relation": j["relation"],
                     "evidence": j["quote"].strip()}
            if patch_problem("ideation-ground", patch):
                dropped.append({"idea": p["idea"], "claim": p["claim"], "reason": patch_problem("ideation-ground", patch)})
                continue
            patches.append((p, patch))
    filed = []
    if patches:
        writer = Store(kb)
        for p, patch in patches:
            prop = file_proposal(writer, "ideation-ground", summary=f"Ground {p['idea']} on {p['claim']} ({patch['relation']})",
                                 rationale="A paper that arrived in the last sync has a claim that bears on this idea.",
                                 evidence=[], patch=patch, created_by=CREATED_BY)
            filed.append({"proposal": prop["id"], "idea": p["idea"], "claim": p["claim"], "relation": patch["relation"],
                          "new": not prop.get("decision")})
        res = writer.commit(Validator(kb))
        if res["status"] != "success":
            raise KBError("validation refused the proposals: " + "; ".join(res["errors"][:3]))
    out = {"recheck_proposals": filed, "recheck_cost_usd": round(runner.spent, 6)}
    if dropped:
        out["recheck_dropped"] = dropped
    if notes:
        out["recheck_notes"] = notes
    return out
