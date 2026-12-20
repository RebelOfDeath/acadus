"""Synthesis: model calls that write only into GENERATED
blocks and briefs/. Each is given a deterministic fact pack and may cite
only ids in it; the whole output is rejected if it names any other id."""
from __future__ import annotations

import json
import re
from datetime import date, timedelta
from pathlib import Path

from .ids import paper_id_pattern
from .kb import KBError, Lock, RunLog
from .llm import BudgetExhausted, stage_model, stage_version
from .markdown import join_doc, set_block, split_doc
from .model import ADDRESSING, Snapshot, challenge_derived, challenge_input_hash, concept_derived, concept_input_hash, paper_date
from .proposals import file_proposal, open_proposals, resolved_proposals
from .providers import ProviderError
from .records import refresh_challenge, refresh_concept
from .util import now_utc, today

ID_RE = paper_id_pattern()


# Fact packs ----------------------------------------------------------------------

def _paper_facts(snap: Snapshot, pid: str) -> dict:
    fm = snap.papers[pid]
    return {"paper_id": pid, "title": fm.get("title"), "year": fm.get("year"), "added": paper_date(fm)}


def _claims_for(snap: Snapshot, pids) -> list[dict]:
    out = []
    for pid in sorted(pids):
        for c in snap.papers[pid].get("claims") or []:
            if not c.get("superseded"):
                out.append({"id": c["id"], "paper_id": pid, "kind": c["kind"], "strength": c["strength"], "text": c["text"]})
    return out


def concept_pack(snap: Snapshot, slug: str) -> dict:
    entry = snap.concepts[slug]
    rows = sorted(snap.concept_rows(slug), key=lambda r: (r.get("date") or "", r["paper_id"]))
    pids = {r["paper_id"] for r in rows}
    return {
        "concept": {"slug": slug, "label": entry["label"], "definition": entry.get("definition") or "",
                    "aliases": entry.get("aliases") or [], "children": snap.children(slug)},
        "papers": [{**_paper_facts(snap, r["paper_id"]), "relation": r["relation"], "evidence": r.get("evidence")} for r in rows],
        "claims": _claims_for(snap, pids),
        "contradictions": [{k: c[k] for k in ("src_paper", "dst_paper", "src_claim", "dst_claim", "rationale")}
                           for c in snap.contradiction_pairs(pids)],
    }


def challenge_pack(snap: Snapshot, slug: str, fm: dict | None) -> dict:
    entry = snap.challenges[slug]
    rows = sorted(snap.challenge_rows(slug), key=lambda r: (r.get("date") or "", r["paper_id"]))
    pids = {r["paper_id"] for r in rows}
    d = challenge_derived(snap, slug, fm)
    return {
        "challenge": {"slug": slug, "label": entry["label"], "statement": entry.get("definition") or "",
                      "about": entry.get("about") or [], "status": d["status"], "status_set_by": d["status_set_by"],
                      "raised_by_count": d["raised_by_count"], "addressed_by_count": d["addressed_by_count"]},
        "papers": [{**_paper_facts(snap, r["paper_id"]), "stance": r["stance"], "evidence": r.get("evidence")} for r in rows],
        "claims": _claims_for(snap, pids),
        "contradictions": [{k: c[k] for k in ("src_paper", "dst_paper", "src_claim", "dst_claim", "rationale")}
                           for c in snap.contradiction_pairs(pids)],
    }


def pack_ids(pack: dict) -> set[str]:
    """Every paper id and claim id anywhere in the fact pack."""
    text = json.dumps(pack)
    return {m.group(0) for m in ID_RE.finditer(text)}


def unknown_ids(output, allowed: set[str]) -> list[str]:
    found = {m.group(0) for m in ID_RE.finditer(json.dumps(output))}
    return sorted(found - allowed)


# Rendering ------------------------------------------------------------------------

def _linkify(text: str) -> str:
    def sub(m):
        pid, claim = m.group(1), m.group(2)
        return f"[[papers/{pid}]]{' `' + claim[1:] + '`' if claim else ''}"
    return ID_RE.sub(sub, text)


def _points(points: list[dict], empty: str) -> str:
    if not points:
        return empty
    lines = []
    for p in points:
        cites = ", ".join(f"[[papers/{x}]]" for x in p.get("papers") or [])
        claims = ", ".join(f"`{c}`" for c in p.get("claims") or [])
        tail = "; ".join(x for x in (cites, claims) if x)
        lines.append(f"- {_linkify(p['text'].strip())}" + (f" ({tail})" if tail else ""))
    return "\n".join(lines)


def render_concept_synthesis(out: dict) -> str:
    return (f"### Established\n{_points(out.get('established'), '_Nothing established yet in the linked papers._')}\n\n"
            f"### Contested\n{_points(out.get('contested'), '_Nothing contested in the linked papers._')}\n\n"
            f"### Recent shifts\n{_points(out.get('recent_shifts'), '_No recent shifts._')}")


# Stages ----------------------------------------------------------------------------

def _call(ctx, stage: str, pack: dict, anchor: str, label: str, allowed: set[str]) -> dict | None:
    user = json.dumps(pack, ensure_ascii=False, indent=1)
    for attempt in (1, 2):
        try:
            out = ctx.runner.call(stage, user, anchor, label=label)
        except (ProviderError, BudgetExhausted) as e:
            ctx.log.event("synth-failed", stage=stage, label=label, error=str(e)[:300])
            return None
        bad = unknown_ids(out, allowed)
        if not bad:
            return out
        ctx.log.rejected({"item": stage, "key": label, "attempt": attempt, "reason": f"ids not in the fact pack: {bad[:10]}"})
        user = (f"Your previous answer cited ids that are not in the fact pack: {', '.join(bad[:20])}. "
                f"Use only ids from the pack.\n\n") + json.dumps(pack, ensure_ascii=False, indent=1)
    return None


def synth_concept(ctx, snap: Snapshot, slug: str) -> bool:
    rel = f"concepts/{slug}.md"
    text = ctx.store.read(rel)
    fm, _ = split_doc(text)
    if fm.get("human_reviewed") or fm.get("stub"):
        return False
    pack = concept_pack(snap, slug)
    if not pack["papers"]:
        return False
    out = _call(ctx, "synth_concept", pack, f"Write the state of the concept: {pack['concept']['label']}. The fact pack follows.",
                f"synth:concept:{slug}", pack_ids(pack))
    if out is None:
        return False
    fm["synthesis"] = {"version": stage_version(ctx.kb, "synth_concept"), "model": stage_model(ctx.kb, "synth_concept")[0],
                       "at": now_utc(),
                       "input_hash": concept_input_hash(snap, slug), "paper_count": concept_derived(snap, slug)["paper_count"],
                       "contradictions": len(pack["contradictions"])}
    _, body = split_doc(text)
    new = set_block(join_doc(fm, body), "synthesis", render_concept_synthesis(out))
    ctx.store.write(rel, new)
    refresh_concept(ctx.store, Snapshot(ctx.store), slug)
    return True


STATUS_EDGES = {"addressed": ADDRESSING, "retired": ("reframes",), "contested": ADDRESSING}


def synth_challenge(ctx, snap: Snapshot, slug: str) -> dict:
    rel = f"challenges/{slug}.md"
    text = ctx.store.read(rel)
    fm, body = split_doc(text)
    if fm.get("human_reviewed") or fm.get("stub"):
        return {"written": False}
    pack = challenge_pack(snap, slug, fm)
    out = _call(ctx, "synth_challenge", pack, f"Write the status narrative for the challenge: {pack['challenge']['label']}. "
                "The fact pack follows.", f"synth:challenge:{slug}", pack_ids(pack))
    if out is None:
        return {"written": False}
    narrative = _linkify(out["narrative"].strip())
    fm["synthesis"] = {"version": stage_version(ctx.kb, "synth_challenge"), "model": stage_model(ctx.kb, "synth_challenge")[0],
                       "at": now_utc(),
                       "input_hash": challenge_input_hash(snap, slug), "paper_count": len({p["paper_id"] for p in pack["papers"]}),
                       "addressed_by_count": pack["challenge"]["addressed_by_count"]}
    ctx.store.write(rel, set_block(join_doc(fm, body), "synthesis", narrative))
    refresh_challenge(ctx.store, Snapshot(ctx.store), slug)
    result = {"written": True, "proposal": None}
    sp = out.get("status_proposal") or {}
    target = sp.get("status")
    if target and target != "none" and target != pack["challenge"]["status"]:
        result["proposal"] = _status_proposal(ctx, snap, slug, pack, target, sp)
    return result


def _status_proposal(ctx, snap, slug, pack, target, sp) -> str | None:
    """Keeps only the listed papers whose own edges justify the move, so the
    proposal names exactly the papers a reviewer should check."""
    rows = {r["paper_id"]: r for r in snap.challenge_rows(slug)}
    justified = []
    contra_papers = {c["src_paper"] for c in pack["contradictions"]} | {c["dst_paper"] for c in pack["contradictions"]}
    for pid in dict.fromkeys(sp.get("papers") or []):
        r = rows.get(pid)
        if r is None or r["stance"] not in STATUS_EDGES[target]:
            continue
        if target == "contested" and pid not in contra_papers:
            continue
        justified.append(r)
    if not justified:
        ctx.log.event("status-proposal-dropped", slug=slug, status=target, reason="no listed paper has an edge that justifies it")
        return None
    p = file_proposal(
        ctx.store, "challenge-status",
        summary=f"Move {slug} from {pack['challenge']['status']} to {target}",
        rationale=sp.get("rationale") or "",
        evidence=[{"paper_id": r["paper_id"], "quote": r.get("evidence"), "stance": r["stance"]} for r in justified],
        patch={"slug": slug, "status": target, "papers": [r["paper_id"] for r in justified]},
        created_by="synthesize",
    )
    return p["id"]


def stale_syntheses(kb, store) -> list[tuple[str, str]]:
    snap = Snapshot(store)
    out = []
    for kind, reg, hasher in (("concept", snap.concepts, concept_input_hash), ("challenge", snap.challenges, challenge_input_hash)):
        for slug in sorted(reg):
            rel = f"{kind}s/{slug}.md"
            if not store.exists(rel):
                continue
            fm, _ = store.doc(rel)
            s = fm.get("synthesis") or {}
            if s.get("input_hash") and s["input_hash"] != hasher(snap, slug):
                out.append((kind, slug))
    return out


def auto_targets(ctx, snap: Snapshot) -> list[tuple[str, str]]:
    """Concepts whose paper count crossed a threshold step, or that a
    contradicts edge touches, since their last synthesis; challenges that
    gained an addressing paper since theirs."""
    step = max(1, int(ctx.kb.config.get("synthesis.concept_threshold_step") or 5))
    out = []
    for slug in sorted(snap.concepts):
        rel = f"concepts/{slug}.md"
        if not ctx.store.exists(rel):
            continue
        fm, _ = ctx.store.doc(rel)
        s = fm.get("synthesis") or {}
        count = concept_derived(snap, slug)["paper_count"]
        crossed = count // step > int(s.get("paper_count") or 0) // step
        contra = len(snap.contradiction_pairs(set(snap.concept_paper_ids(slug))))
        if crossed or contra > int(s.get("contradictions") or 0):
            out.append(("concept", slug))
    for slug in sorted(snap.challenges):
        rel = f"challenges/{slug}.md"
        if not ctx.store.exists(rel):
            continue
        fm, _ = ctx.store.doc(rel)
        s = fm.get("synthesis") or {}
        d = challenge_derived(snap, slug, fm)
        if d["addressed_by_count"] > int(s.get("addressed_by_count") or 0):
            out.append(("challenge", slug))
    return out


def run_targets(ctx, targets) -> dict:
    out = {"written": [], "proposals": []}
    for kind, slug in targets:
        snap = Snapshot(ctx.store)
        if kind == "concept":
            if synth_concept(ctx, snap, slug):
                out["written"].append(f"concept:{slug}")
        else:
            r = synth_challenge(ctx, snap, slug)
            if r.get("written"):
                out["written"].append(f"challenge:{slug}")
            if r.get("proposal"):
                out["proposals"].append(r["proposal"])
    return out


def stage_synth(ctx) -> dict:
    if not ctx.kb.config.get("synthesis.auto"):
        return {"written": [], "proposals": []}
    out = run_targets(ctx, auto_targets(ctx, Snapshot(ctx.store)))
    ctx.commit("synthesize")
    return out


def synth_command(kb, kind: str | None, slug: str | None, stale: bool, budget_usd: float | None = None,
                  provider=None) -> dict:
    from . import index
    from .pipeline import Context, ValidationFailed
    with Lock(kb, "synth"):
        ctx = Context(kb, RunLog(kb, "synth"), offline=True, budget_usd=budget_usd, provider=provider)
        if stale:
            targets = stale_syntheses(kb, ctx.store)
        else:
            reg = {e["slug"] for e in ctx.store.registry(kind)}
            if slug not in reg:
                raise KBError(f"no {kind} {slug!r} in the registry")
            targets = [(kind, slug)]
        out = run_targets(ctx, targets)
        try:
            ctx.commit("synthesize")
        except ValidationFailed as e:
            return {"status": "failure", "errors": e.errors[:50]}
        ctx.log.finish(out)
    index.update(kb)
    return {"status": "success", "targets": [f"{k}:{s}" for k, s in targets], **out, "cost_usd": ctx.log.total_cost()}


# Briefs ------------------------------------------------------------------------------

def _latest_brief_date(store) -> str | None:
    dates = []
    for rel in store.list("briefs"):
        m = re.match(r"(\d{4}-\d{2}-\d{2})", Path(rel).name)
        if m:
            dates.append(m.group(1))
    return max(dates) if dates else None


def brief_skeleton(kb, store, since: str, queue_n: int = 10) -> dict:
    snap = Snapshot(store)
    step = max(1, int(kb.config.get("synthesis.concept_threshold_step") or 5))
    new = sorted(pid for pid, fm in snap.papers.items() if (paper_date(fm) or "") >= since)
    new_set = set(new)
    by_concept: dict[str, list[str]] = {}
    for pid in new:
        slugs = [c["slug"] for c in snap.papers[pid].get("concepts") or []] or ["_unfiled"]
        for s in slugs:
            by_concept.setdefault(s, []).append(pid)
    created, past = [], []
    for slug, e in sorted(snap.concepts.items()):
        rows = snap.concept_rows(slug)
        now_n = len({r["paper_id"] for r in rows})
        before_n = len({r["paper_id"] for r in rows if (r.get("date") or "") < since})
        if (e.get("first_seen") or "") >= since:
            created.append({"slug": slug, "label": e["label"], "papers": now_n})
        elif now_n // step > before_n // step:
            past.append({"slug": slug, "label": e["label"], "papers_before": before_n, "papers_now": now_n})
    merged = [{"from": p["patch"].get("from"), "into": p["patch"].get("into"), "proposal": p["id"]}
              for p in resolved_proposals(store)
              if p["kind"] == "merge-concepts" and (p.get("decision") or {}).get("outcome") == "approved"
              and p["decision"]["at"][:10] >= since]
    challenges = []
    for slug, e in sorted(snap.challenges.items()):
        moves = [r for r in snap.challenge_rows(slug) if r["paper_id"] in new_set and r["stance"] in ("raises",) + ADDRESSING]
        if moves:
            rel = f"challenges/{slug}.md"
            fm = store.doc(rel)[0] if store.exists(rel) else {}
            challenges.append({"slug": slug, "label": e["label"], "status": fm.get("status"),
                               "reopened_candidate": bool(fm.get("reopened_candidate")),
                               "moves": [{"paper_id": r["paper_id"], "stance": r["stance"]} for r in moves]})
    reopened = [{"slug": s, "label": snap.challenges[s]["label"]} for s in sorted(snap.challenges)
                if store.exists(f"challenges/{s}.md") and store.doc(f"challenges/{s}.md")[0].get("reopened_candidate")]
    status_props = [{"proposal": p["id"], "slug": p["patch"].get("slug"), "status": p["patch"].get("status"),
                     "papers": p["patch"].get("papers") or []} for p in open_proposals(store) if p["kind"] == "challenge-status"]
    contradictions = [{k: c[k] for k in ("src_paper", "dst_paper", "src_claim", "dst_claim", "rationale")}
                      for c in snap.contradiction_pairs() if c["src_paper"] in new_set]
    from .queue import reading_queue
    if kb.is_shared:
        # A brief is a file the whole team reads. A reading queue is one
        # person's, so a shared KB's brief has none.
        queue = None
    else:
        try:
            queue = [{"id": r["id"], "title": r.get("title"), "why": r["why"], "in_kb": r["in_kb"]} for r in reading_queue(kb, n=queue_n)]
        except Exception:
            queue = []
    return {
        "since": since, "until": today(),
        "new_papers": [{"concept": s, "label": snap.concepts.get(s, {}).get("label", "Not yet filed under a concept"),
                        "papers": [_paper_facts(snap, p) for p in pids]} for s, pids in sorted(by_concept.items())],
        "concepts": {"created": created, "merged": merged, "past_threshold": past},
        "challenges": {"moved": challenges, "reopened_candidates": reopened, "pending_status_proposals": status_props},
        "contradictions": contradictions,
        "queue": queue,
    }


def render_brief(sk: dict, prose: dict | None, version: str | None) -> str:
    p = prose or {}

    def para(key):
        return (_linkify(p.get(key, "").strip()) + "\n\n") if p.get(key, "").strip() else ""

    lines = [f"# Brief: {sk['since']} to {sk['until']}", ""]
    if p.get("opening"):
        lines += [_linkify(p["opening"].strip()), ""]
    lines += ["## New papers", "", para("new_papers").rstrip("\n")] if p.get("new_papers") else ["## New papers", ""]
    if not sk["new_papers"]:
        lines.append("_No new papers._")
    for g in sk["new_papers"]:
        head = f"[[concepts/{g['concept']}|{g['label']}]]" if g["concept"] != "_unfiled" else g["label"]
        lines.append(f"### {head}")
        lines += [f"- [[papers/{x['paper_id']}]] {x['title']} ({x.get('year') or 'n.d.'})" for x in g["papers"]]
        lines.append("")
    c = sk["concepts"]
    lines += ["## Concepts", ""]
    if p.get("concepts"):
        lines += [para("concepts").rstrip("\n"), ""]
    lines += [f"- New: [[concepts/{x['slug']}|{x['label']}]] ({x['papers']} papers)" for x in c["created"]]
    lines += [f"- Merged: `{x['from']}` into [[concepts/{x['into']}]] (proposal `{x['proposal']}`)" for x in c["merged"]]
    lines += [f"- Past a threshold: [[concepts/{x['slug']}|{x['label']}]], {x['papers_before']} to {x['papers_now']} papers"
              for x in c["past_threshold"]]
    if not (c["created"] or c["merged"] or c["past_threshold"]):
        lines.append("_No concept changes._")
    ch = sk["challenges"]
    lines += ["", "## Challenges", ""]
    if p.get("challenges"):
        lines += [para("challenges").rstrip("\n"), ""]
    for x in ch["moved"]:
        moves = ", ".join(f"{m['stance']} by [[papers/{m['paper_id']}]]" for m in x["moves"])
        lines.append(f"- [[challenges/{x['slug']}|{x['label']}]] ({x['status']}): {moves}")
    lines += [f"- Reopen candidate: [[challenges/{x['slug']}|{x['label']}]] is marked addressed but was raised again"
              for x in ch["reopened_candidates"]]
    lines += [f"- Pending status proposal `{x['proposal']}`: {x['slug']} to {x['status']}, citing "
              + ", ".join(f"[[papers/{q}]]" for q in x["papers"]) for x in ch["pending_status_proposals"]]
    if not (ch["moved"] or ch["reopened_candidates"] or ch["pending_status_proposals"]):
        lines.append("_No challenge movement._")
    lines += ["", "## New contradictions", ""]
    if p.get("contradictions"):
        lines += [para("contradictions").rstrip("\n"), ""]
    for x in sk["contradictions"]:
        a = f"`{x['src_claim']}`" if x["src_claim"] else f"[[papers/{x['src_paper']}]]"
        b = f"`{x['dst_claim']}`" if x["dst_claim"] else f"[[papers/{x['dst_paper']}]]"
        lines.append(f"- {a} contradicts {b}" + (f": {x['rationale']}" if x.get("rationale") else ""))
    if not sk["contradictions"]:
        lines.append("_No new contradictions._")
    if sk["queue"] is not None:
        lines += ["", "## Reading queue", ""]
        if p.get("queue"):
            lines += [para("queue").rstrip("\n"), ""]
        for i, x in enumerate(sk["queue"], 1):
            ref = f"[[papers/{x['id']}]]" if x["in_kb"] else f"`{x['id']}`"
            lines.append(f"{i}. {ref} {x.get('title') or ''}: {x['why']}")
        if not sk["queue"]:
            lines.append("_The queue is empty._")
    ids = sorted({m.group(1) for m in ID_RE.finditer(json.dumps(sk))})
    fm = {"schema_version": 2, "kind": "brief", "since": sk["since"], "until": sk["until"], "generated_at": now_utc(),
          "synthesis_version": version, "prose": "model" if prose else "none", "papers": ids, "human_owned": True}
    return join_doc(fm, "\n".join(lines).rstrip() + "\n\n## Notes\n")


def brief(kb, since: str | None = None, out: str | None = None, budget_usd: float | None = None, offline: bool = False,
          provider=None) -> dict:
    from .pipeline import Context
    with Lock(kb, "brief"):
        ctx = Context(kb, RunLog(kb, "brief"), offline=offline, budget_usd=budget_usd, provider=provider)
        store = ctx.store
        since = since or _latest_brief_date(store) or (date.fromisoformat(today()) - timedelta(days=30)).isoformat()
        sk = brief_skeleton(kb, store, since)
        allowed = pack_ids(sk)
        prose = None
        if not offline:
            prose = _call(ctx, "brief", sk, f"Write the connective prose for the brief covering {since} to {sk['until']}. "
                          "The fact pack follows.", f"brief:{since}", allowed)
        text = render_brief(sk, prose, stage_version(kb, "brief") if prose else None)
        bad = unknown_ids(split_doc(text)[1], allowed)
        if bad:
            raise KBError(f"brief cites ids outside its fact pack: {bad}")
        rel = out or f"briefs/{today()}.md"
        base, n = rel[:-3] if rel.endswith(".md") else rel, 2
        while store.exists(rel):
            rel, n = f"{base}-{n}.md", n + 1
        store.write(rel, text)
        store.commit()
        ctx.log.finish({"brief": rel, "prose": bool(prose)})
    return {"status": "success", "path": rel, "since": since, "prose": bool(prose),
            "ids": sorted({m.group(0) for m in ID_RE.finditer(text)}), "cost_usd": ctx.log.total_cost()}
