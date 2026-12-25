"""The model-backed stages of a sync, in order: card (with per-paper
resolve), promotion, alias adjudication, completion of candidates at the
threshold, link, delta, and synthesis. Model calls
run concurrently; every write happens on the main thread through the
Store, and each batch passes the validation gate before it lands."""
from __future__ import annotations

import copy
import time
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait

from .card import (CardRejected, anchor, apply_card_fields, build_input, card_status, check_card, paper_text,
                   prose_sections, rederived_id)
from .ids import derive_paper_id
from .llm import BudgetExhausted
from .providers import ProviderError
from .records import Frozen, refresh_vocabulary, update_paper
from .resolve import Vocabulary, apply_backfill, set_links, write_new_records

COMMIT_EVERY = 10
COMMIT_SECONDS = 60


def plan_cards(ctx, only=None, stale_limit=None) -> tuple[list[tuple[str, str]], int]:
    new, stale = [], []
    for rel, fm, _ in ctx.store.papers():
        if only is not None and fm["paper_id"] not in only:
            continue
        status = card_status(ctx.kb, fm, recard=fm["paper_id"] in ctx.recard)
        if status == "new":
            new.append((fm["paper_id"], "new"))
        elif status == "stale":
            stale.append((fm["paper_id"], "stale"))
    skipped = 0
    if stale_limit is not None and len(stale) > stale_limit:
        skipped = len(stale) - stale_limit
        stale = stale[:stale_limit]
    return new + stale, skipped


def settle_vocabulary(ctx, vocab: Vocabulary) -> dict:
    """Promotion to a fixpoint, back-fill, new record files, regenerated
    evidence and timeline blocks, recomputed challenge status."""
    before = {k: list(v) for k, v in vocab.promoted.items()}
    vocab.promote_all()
    vocab.save()
    labels = ctx.labels()
    touched = apply_backfill(ctx.store, vocab, labels, ctx.log)
    write_new_records(ctx.store, vocab)
    changed = refresh_vocabulary(ctx.store)
    return {"backfilled_papers": touched, "refreshed": changed,
            "promoted": {k: [s for s in v if s not in before[k]] for k, v in vocab.promoted.items()}}


def apply_card(ctx, vocab: Vocabulary, pid: str, card: dict, reuse: dict | None = None) -> str:
    store = ctx.store
    rel = store.paper_rel(pid)
    fm, _ = store.doc(rel)
    if fm.get("human_reviewed"):
        return pid
    first = not ((fm.get("extraction") or {}).get("stages") or {}).get("card")
    ids = fm.get("source_ids") or {}
    from .intake import guessed_path
    flag = guessed_path(ctx.kb, pid)
    guessed = first and flag.exists()
    # Only an id this tool derived from guessed PDF metadata follows the card;
    # papers with an external id that was looked up keep theirs.
    guessed_id = first and (guessed or not any(ids.get(k) for k in ("doi", "arxiv", "zotero", "openalex", "s2"))) and \
        fm["paper_id"] == derive_paper_id(fm.get("authors") or [], fm.get("year"), fm.get("title") or "", ids)
    fm = apply_card_fields(ctx.kb, fm, card, reuse, guessed=guessed)
    flag.unlink(missing_ok=True)
    if guessed_id:
        new_id = rederived_id(fm)
        if new_id and store.paper_rel(new_id) is None:
            from .ops import rename_paper
            update_paper(store, pid, lambda f: f.update({k: fm[k] for k in ("title", "authors", "year", "venue")}),
                         ctx.labels())
            rename_paper(store, pid, new_id, ctx.labels())
            ctx.log.event("paper-renamed", old=pid, new=new_id, reason="first card firmed up guessed metadata")
            pid = new_id
            fm = apply_card_fields(ctx.kb, store.doc(store.paper_rel(pid))[0], card, reuse)
    concepts, challenges = vocab.resolve_paper(pid, fm["extraction"]["text_hash"], card["concept_candidates"],
                                               card["challenge_candidates"])
    set_links(fm, concepts, challenges)
    fm["mentions"] = [{k: m.get(k) for k in ("citation_text", "doi", "arxiv", "title", "relation", "evidence", "location")}
                      for m in card["related_work_mentions"]]
    live = {c["id"] for c in fm["claims"] if not c.get("superseded")}
    fm["claim_links"] = [l for l in fm.get("claim_links") or [] if l["src"] in live]
    vocab.save()
    update_paper(store, pid, lambda f: (f.clear(), f.update(fm)), ctx.labels(), prose=prose_sections(card))
    return pid


def _evaluate(ctx, pid: str, attempt: int, card: dict, texts: dict, out: dict) -> tuple:
    """('ok', clean, rejected, attempt) | ('retry', rejected) | ('fail', reason)."""
    max_rejected = float(ctx.kb.config.get("card.max_rejected_fraction") or 0.4)
    text, page_map = texts[pid]
    try:
        clean, rejected, total = check_card(ctx.kb, card, text, page_map)
        evidence_rejects = [r for r in rejected if r.get("ratio") is not None]
        if total and len(evidence_rejects) / total > max_rejected:
            raise CardRejected(f"{len(evidence_rejects)} of {total} items failed the evidence check", rejected)
    except CardRejected as e:
        for r in e.rejected:
            ctx.log.rejected({"paper_id": pid, "attempt": attempt, "card_rejected": True, **r})
        out["rejected_items"] += len(e.rejected)
        if attempt == 1 and not out["budget_stopped"]:
            out["retried"] += 1
            return ("retry", e.rejected)
        return ("fail", f"card rejected on attempt {attempt}: {e}")
    return ("ok", clean, rejected, attempt)


def _apply(ctx, vocab, pid: str, outcome: tuple, out: dict, texts: dict | None = None) -> bool:
    """Writes one outcome. An outcome is ('ok', card, rejected, attempt[, reuse]),
    ('retain', info) for a card kept for a changed text, ('defer', proposal id),
    ('fail', reason), or ('skip',)."""
    if outcome[0] == "fail":
        out["failed"].append({"paper_id": pid, "reason": outcome[1]})
        return False
    if outcome[0] == "retain":
        from .reuse import retain_card
        text, page_map = texts[pid]
        try:
            retain_card(ctx, vocab, pid, outcome[1], text, page_map)
        except Frozen:
            return False
        out["written"] += 1
        return True
    if outcome[0] != "ok":
        return False
    _, clean, rejected, attempt, *rest = outcome
    reuse = rest[0] if rest else None
    for r in rejected:
        ctx.log.rejected({"paper_id": pid, "attempt": attempt, "card_rejected": False, **r})
    out["rejected_items"] += len(rejected)
    try:
        new_pid = apply_card(ctx, vocab, pid, clean, reuse)
    except Frozen:
        return False
    out["written"] += 1
    if reuse:
        from .reuse import record_reuse
        record_reuse(ctx, new_pid, reuse)
    elif ctx.cache.enabled and texts is not None:
        _queue_publish(ctx, pid, new_pid, clean, texts[pid][0])
    return True


def _queue_publish(ctx, old_pid: str, pid: str, card: dict, text: str) -> None:
    """Queues the card for the paper cache. It is published after the commit
    that stores it, so the cache never holds a card this knowledge base rejected."""
    from .llm import stage_model
    from .papercache import build_record, producer_name
    fm, _ = ctx.store.doc(ctx.store.paper_rel(pid))
    calls = [c for c in ctx.log.data["calls"] if c.get("label") == f"card:{old_pid}"]
    cost = sum(c.get("total_cost_usd") or 0.0 for c in calls) if any(c.get("total_cost_usd") is not None for c in calls) else None
    model, effort = stage_model(ctx.kb, "card")
    ctx.cache.queue(build_record(fm, text, fm["extraction"]["text_hash"], ctx.cache.card_version, copy.deepcopy(card),
                                 model, effort, producer_name(ctx.user), cost), paper_id=pid)


def _inputs(ctx, pid: str, texts: dict, rejected) -> tuple[str, str, str]:
    fm, _ = ctx.store.doc(ctx.store.paper_rel(pid))
    text, _ = texts[pid]
    user, _ = build_input(ctx.kb, fm, text, rejected)
    full_user, _ = build_input(ctx.kb, fm, text)
    return user, anchor(fm), full_user


def stage_card(ctx, vocab: Vocabulary, only=None, stale_limit=None) -> dict:
    todo, skipped_stale = plan_cards(ctx, only, stale_limit)
    out = {"planned": len(todo), "new": sum(1 for _, s in todo if s == "new"),
           "stale": sum(1 for _, s in todo if s == "stale"), "stale_deferred": skipped_stale,
           "written": 0, "failed": [], "rejected_items": 0, "retried": 0, "budget_stopped": False}
    if not todo:
        return out
    texts: dict[str, tuple[str, list | None]] = {}
    order = []
    for pid, _ in todo:
        fm, _ = ctx.store.doc(ctx.store.paper_rel(pid))
        text, page_map = paper_text(ctx.kb, fm)
        if text is None:
            out["failed"].append({"paper_id": pid, "reason": "cached text missing"})
            continue
        texts[pid] = (text, page_map)
        order.append(pid)
    from .reuse import prepass
    pre = prepass(ctx, vocab, order, texts)
    if ctx.cache.configured:
        out["cache"] = ctx.cache.summary
    batched = False
    if len(pre) < len(order):  # a run that reuses every card never touches the provider
        provider = ctx.runner.provider
        batch_min = int(ctx.kb.config.get("provider.batch_min") or 20)
        batched = (getattr(provider, "supports_batch", False) and ctx.kb.config.get("provider.batch")
                   and len(order) - len(pre) >= batch_min)
    if batched:
        _card_batches(ctx, vocab, order, texts, out, pre)
    else:
        _card_concurrent(ctx, vocab, order, texts, out, pre)
    if "cache" not in out and (ctx.cache.summary["retained"] or ctx.cache.summary["deferred"]):
        out["cache"] = ctx.cache.summary  # a card kept or deferred after a text change, with no backend
    ctx.log.save()
    return out


def _card_concurrent(ctx, vocab, order: list[str], texts: dict, out: dict, pre: dict | None = None) -> None:
    """Calls run concurrently; results are applied in planned order, whatever
    order the calls finish in, so a run's registry labels and pending
    entries are deterministic."""
    concurrency = max(1, int(ctx.kb.config.get("provider.concurrency") or 4))

    def job(pid: str, rejected):
        user, anc, full_user = _inputs(ctx, pid, texts, rejected)
        return ctx.runner.call("card", user, anc, label=f"card:{pid}", estimate_text=full_user)

    pre = pre or {}
    queue = [(pid, 1, None) for pid in order if pid not in pre]
    results: dict[str, tuple] = dict(pre)
    next_i = 0
    pending_writes, last_commit = 0, time.time()
    with ThreadPoolExecutor(max_workers=concurrency) as pool:
        running = {}
        while queue or running or next_i < len(order):
            while queue and len(running) < concurrency and not out["budget_stopped"]:
                pid, attempt, rejected = queue.pop(0)
                running[pool.submit(job, pid, rejected)] = (pid, attempt)
            if out["budget_stopped"]:
                for pid, _, _ in queue:
                    results.setdefault(pid, ("skip",))
                queue.clear()
            done = wait(list(running), return_when=FIRST_COMPLETED)[0] if running else set()
            for fut in done:
                pid, attempt = running.pop(fut)
                try:
                    card = fut.result()
                except BudgetExhausted:
                    out["budget_stopped"] = True
                    results[pid] = ("skip",)
                    continue
                except ProviderError as e:
                    results[pid] = ("fail", str(e)[:300])
                    if e.fatal:
                        out["provider_unavailable"] = str(e)[:300]
                        out["budget_stopped"] = True
                    continue
                outcome = _evaluate(ctx, pid, attempt, card, texts, out)
                if outcome[0] == "retry":
                    queue.append((pid, 2, outcome[1]))
                else:
                    results[pid] = outcome
            while next_i < len(order) and order[next_i] in results:
                pid = order[next_i]
                next_i += 1
                if _apply(ctx, vocab, pid, results.pop(pid), out, texts):
                    pending_writes += 1
            if pending_writes >= COMMIT_EVERY or (pending_writes and time.time() - last_commit > COMMIT_SECONDS):
                settle_vocabulary(ctx, vocab)
                ctx.commit("card")
                pending_writes, last_commit = 0, time.time()
            if not queue and not running and next_i < len(order) and order[next_i] not in results:
                results[order[next_i]] = ("skip",)


def _card_batches(ctx, vocab, order: list[str], texts: dict, out: dict, pre: dict | None = None) -> None:
    """One Message Batch for every card, then one for the retries."""
    retry: dict[str, list] = {}
    results: dict[str, tuple] = dict(pre or {})
    for attempt in (1, 2):
        pids = [p for p in order if p not in results] if attempt == 1 else [p for p in order if p in retry]
        if not pids:
            break
        items = []
        for pid in pids:
            user, anc, full_user = _inputs(ctx, pid, texts, retry.get(pid))
            items.append({"custom_id": pid, "user_text": user, "anchor": anc, "label": f"card:{pid}", "estimate_text": full_user})
        try:
            answers = ctx.runner.call_batch("card", items)
        except BudgetExhausted:
            out["budget_stopped"] = True
            break
        except ProviderError as e:
            for pid in pids:
                results[pid] = ("fail", str(e)[:300])
            break
        retry = {}
        for pid in pids:
            answer = answers.get(pid)
            if answer is None:
                results[pid] = ("skip",)
            elif isinstance(answer, Exception):
                results[pid] = ("fail", str(answer)[:300])
            else:
                outcome = _evaluate(ctx, pid, attempt, answer, texts, out)
                if outcome[0] == "retry":
                    retry[pid] = outcome[1]
                else:
                    results[pid] = outcome
    for i, pid in enumerate(order, 1):
        _apply(ctx, vocab, pid, results.get(pid, ("skip",)), out, texts)
        if i % COMMIT_EVERY == 0:
            settle_vocabulary(ctx, vocab)
            ctx.commit("card")


def run_model_stages(ctx, only=None, stale_limit=None) -> dict:
    from .adjudicate import adjudicate
    summary = {}
    stage = lambda name, state, **kw: ctx.log.event("stage", stage=name, state=state, **kw)  # noqa: E731
    vocab = Vocabulary(ctx.store, ctx.kb.config)
    stage("card", "start")
    summary["card"] = stage_card(ctx, vocab, only=only, stale_limit=stale_limit)
    stage("card", "done")
    stage("resolve", "start")
    settled = settle_vocabulary(ctx, vocab)
    ctx.commit("resolve")
    adj = adjudicate(ctx, vocab)
    vocab.save()
    settled2 = settle_vocabulary(ctx, vocab)
    ctx.commit("adjudicate")
    summary["adjudicate"] = adj
    from .complete import complete, propose_reviews
    if ctx.kb.config.get("promotion.complete") and not ctx.runner.fatal_error:
        summary["complete"] = complete(ctx, vocab)
        settle_vocabulary(ctx, vocab)
    summary["review_proposals"] = propose_reviews(ctx, vocab)
    ctx.commit("complete")
    promoted = {k: sorted(set(settled["promoted"][k]) | set(settled2["promoted"][k]) | set(vocab.promoted[k]))
                for k in ("concept", "challenge")}
    summary["resolve"] = {
        "promoted_concepts": promoted["concept"], "promoted_challenges": promoted["challenge"],
        "aliases_added": vocab.aliases_added,
        "pending": {"concepts": len(vocab.pending["concepts"]), "challenges": len(vocab.pending["challenges"])},
    }
    summary["proposals_filed"] = len(adj.get("proposals") or []) + len(summary["review_proposals"])
    stage("resolve", "done")
    from .link import stage_link
    stage("link", "start")
    summary["link"] = stage_link(ctx, only=None)
    stage("link", "done")
    if ctx.delta_for and not ctx.runner.fatal_error:
        from .delta import renamed, stage_delta
        stage("delta", "start")
        summary["delta"] = stage_delta(ctx, [renamed(ctx.log, p) for p in ctx.delta_for])
        stage("delta", "done", written=summary["delta"]["written"])
    from .synth import stage_synth
    stage("synthesize", "start")
    summary["synth"] = stage_synth(ctx)
    stage("synthesize", "done")
    return summary
