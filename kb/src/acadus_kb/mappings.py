"""Vocabulary mappings between this knowledge base and its upstreams.

Each KB keeps its own registry. A mapping says how one of its concepts or
challenges relates to an entry of an upstream's registry, with the five SKOS
mapping predicates and the field names of SSSOM (the Simple Standard for
Sharing Ontological Mappings). They live in `registry/mappings/<upstream>.json`,
one JSON array per upstream, committed with the KB. Nothing is merged across
KBs: the upstream's entries stay in the upstream, and a mapping is a row that
points at one.

This module holds the file format and its writers, `suggest` (lexical matches
are written directly, the rest go to the `map` stage and come back as
`map-concept` proposals), `reconcile` (what a pull of a changed upstream does
to the mappings that point into it), the query helpers `layered.py` uses
(search expansion, the `mappings` of a record, hops across layers), and the
SSSOM export. A KB without upstreams or mapping files never reaches any of it."""
from __future__ import annotations

import csv
import difflib
import io
import json
import re
from pathlib import Path

from .kb import KBError, Lock, RunLog, Store
from .markdown import split_doc
from .util import atomic_write, dump_json, normalize_label, short_hash, today

EXACT = "skos:exactMatch"
PREDICATES = (EXACT, "skos:closeMatch", "skos:broadMatch", "skos:narrowMatch", "skos:relatedMatch")
LEXICAL = "semapv:LexicalMatching"
MANUAL = "semapv:ManualMappingCuration"
MODEL = "semapv:SemanticSimilarityThresholdMatching"
JUSTIFICATIONS = (LEXICAL, MANUAL, MODEL)
KINDS = ("concept", "challenge")
MAPPING_DIR = "registry/mappings"
# Search and the lexical rules treat these two predicates as "the same idea".
CROSSING = (EXACT, "skos:closeMatch")

# How the other end of a mapping relates to the end you are looking at (the
# object, seen from the subject). Broad and narrow swap when looking from the object.
WORDS = {EXACT: "same as", "skos:closeMatch": "close to", "skos:broadMatch": "broader than",
         "skos:narrowMatch": "narrower than", "skos:relatedMatch": "related to"}
SENTENCE = {EXACT: "the same as", "skos:closeMatch": "close to", "skos:broadMatch": "broader than",
            "skos:narrowMatch": "narrower than", "skos:relatedMatch": "related to"}
FLIP = {"skos:broadMatch": "skos:narrowMatch", "skos:narrowMatch": "skos:broadMatch"}
# Which of two clashing rows for one subject and object survives a merge upstream.
STRENGTH = {EXACT: 0, "skos:closeMatch": 1, "skos:broadMatch": 2, "skos:narrowMatch": 2, "skos:relatedMatch": 3}
ROW_KEYS = ("subject_id", "predicate_id", "object_id", "object_label", "confidence", "mapping_justification",
            "author_id", "mapping_date", "subject_type", "comment")
BATCH = 30
MAX_REDIRECTS = 10
SIMILARITY_FLOOR = 0.3


# Files ------------------------------------------------------------------------------

def rel_path(upstream: str) -> str:
    return f"{MAPPING_DIR}/{upstream}.json"


def clean(row: dict) -> dict:
    """A row with the fields in file order and none of the empty optional ones."""
    out = {k: row[k] for k in ROW_KEYS if k in row and row[k] not in (None, "")}
    out.update({k: v for k, v in row.items() if k not in out and k not in ROW_KEYS and v not in (None, "")})
    return out


def row_key(row: dict) -> tuple[str, str, str]:
    return (row["subject_type"], row["subject_id"], row["object_id"])


def read_rows(store, upstream: str) -> list[dict]:
    return list(store.read_json(rel_path(upstream), []) or [])


def write_rows(store, upstream: str, rows: list[dict]) -> bool:
    """Writes a mapping set sorted and without empty fields; the file goes
    away with its last row."""
    rel = rel_path(upstream)
    rows = sorted((clean(r) for r in rows), key=row_key)
    if not rows:
        return store.delete(rel)
    return store.write(rel, dump_json(rows))


def committed_rows(kb, upstream: str) -> list[dict]:
    """The rows on disk, for reads. A damaged file reads as empty here and is
    reported by the validator."""
    p = kb.path(rel_path(upstream))
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [r for r in data if isinstance(r, dict)] if isinstance(data, list) else []


def configured(kb) -> list[str]:
    from .upstreams import has_upstreams, upstream_list
    try:
        return [u.name for u in upstream_list(kb)] if has_upstreams(kb) else []
    except KBError:
        return []


def active(kb) -> dict[str, list[dict]]:
    """upstream -> its mapping rows, for the upstreams in the config that have
    any. Empty for a KB without upstreams, so every read stays as it was; the
    mapping file of an upstream that was removed from the config is ignored."""
    out = {}
    for name in configured(kb):
        rows = committed_rows(kb, name)
        if rows:
            out[name] = rows
    return out


def approver(kb, user=None) -> str | None:
    """Who is recorded as the author of a mapping a person approved: the acting
    user, else the git identity of this KB's repository (except the placeholder
    `init` writes on a machine that has none)."""
    from .personal import user_email
    email = user_email(user)
    if email:
        return email
    if kb.is_git():
        got = kb.git("config", "user.email", check=False)
        value = (got.stdout or "").strip().lower() if got.returncode == 0 else ""
        if value and value != "acadus-kb@localhost":
            return value
    return None


def retarget_subject(store, kind: str, old: str, into: str) -> list[str]:
    """After a local merge of `old` into `into`: the mappings of `old` move to
    `into`. A row that would repeat one `into` already has is dropped, and a
    second exactMatch for `into` becomes a closeMatch with a note, since one
    subject keeps one exactMatch. Returns the upstreams that changed."""
    changed = []
    for rel in store.list(MAPPING_DIR, ".json"):
        upstream = Path(rel).stem
        rows = read_rows(store, upstream)
        if not any(r["subject_type"] == kind and r["subject_id"] == old for r in rows):
            continue
        keep = [r for r in rows if not (r["subject_type"] == kind and r["subject_id"] == old)]
        have = {row_key(r) for r in keep}
        has_exact = any(r["subject_type"] == kind and r["subject_id"] == into and r["predicate_id"] == EXACT for r in keep)
        for r in rows:
            if not (r["subject_type"] == kind and r["subject_id"] == old):
                continue
            moved = {**r, "subject_id": into}
            if row_key(moved) in have:
                continue
            if moved["predicate_id"] == EXACT:
                if has_exact:
                    moved["predicate_id"] = "skos:closeMatch"
                    moved["comment"] = (moved.get("comment", "") + f" Was an exactMatch of {old}, merged into {into}, "
                                        "which already had one.").strip()
                has_exact = True
            have.add(row_key(moved))
            keep.append(moved)
        write_rows(store, upstream, keep)
        changed.append(upstream)
    return changed


# Entries and similarity -------------------------------------------------------------------

def registry_by_slug(k, kind: str) -> dict[str, dict]:
    return {e["slug"]: e for e in Store(k).registry(kind)}


def terms(entry: dict) -> list[str]:
    return list(dict.fromkeys(t for t in (normalize_label(x) for x in [entry["label"], *(entry.get("aliases") or [])]) if t))


def similarity(a_terms: list[str], b_terms: list[str], floor: float = 0.0) -> float:
    """The best string similarity between any term of one entry and any term
    of the other: 1.0 for an equal normalized label or alias, else difflib's
    ratio. Scores under `floor` come back as 0."""
    known = set(b_terms)
    if any(a in known for a in a_terms):
        return 1.0
    best = 0.0
    for a in a_terms:
        sm = difflib.SequenceMatcher(None)
        sm.set_seq2(a)
        for b in b_terms:
            sm.set_seq1(b)
            bar = max(best, floor)
            if sm.real_quick_ratio() <= bar or sm.quick_ratio() <= bar:
                continue
            best = max(best, sm.ratio())
    return best if best > floor else 0.0


def _ident(fm: dict) -> frozenset:
    from .layered import identity_keys
    return identity_keys(fm.get("source_ids"))


def shared_papers(local_store, up_store) -> dict[tuple[str, str, str], list[dict]]:
    """(kind, local slug, upstream slug) -> the works both KBs link to those
    two entries. A work is one by `layered.identity_keys`, so a preprint here
    and the journal version upstream count as the same."""
    from .model import Snapshot
    up = Snapshot(up_store)
    inverse: dict[tuple, list[tuple[str, str, str]]] = {}
    for pid, fm in up.papers.items():
        keys = _ident(fm)
        for kind, field in (("concept", "concepts"), ("challenge", "challenges")):
            for link in fm.get(field) or []:
                for key in keys:
                    inverse.setdefault(key, []).append((kind, link["slug"], pid))
    out: dict[tuple[str, str, str], list[dict]] = {}
    for pid, fm in Snapshot(local_store).papers.items():
        keys = _ident(fm)
        for kind, field in (("concept", "concepts"), ("challenge", "challenges")):
            for link in fm.get(field) or []:
                seen = set()
                for key in keys:
                    for k2, oslug, qid in inverse.get(key, ()):
                        if k2 != kind or (oslug, qid) in seen:
                            continue
                        seen.add((oslug, qid))
                        out.setdefault((kind, link["slug"], oslug), []).append(
                            {"paper_id": pid, "upstream_paper_id": qid, "title": fm.get("title"), "year": fm.get("year"),
                             "quote": link.get("evidence")})
    return out


def _parent_labels(entry: dict, concepts: dict[str, dict]) -> list[str]:
    slugs = entry.get("parents") or entry.get("about") or []
    return [concepts[s]["label"] for s in slugs if s in concepts]


def _view(entry: dict, concepts: dict[str, dict]) -> dict:
    return {"label": entry["label"], "aliases": entry.get("aliases") or [], "definition": entry.get("definition") or "",
            "parents": _parent_labels(entry, concepts)}


# Proposals ----------------------------------------------------------------------------

def _proposal_rows(store, kind: str, outcome: str | None) -> list[dict]:
    from .proposals import open_proposals, resolved_proposals
    if outcome is None:
        return [p for p in open_proposals(store) if p["kind"] == kind]
    return [p for p in resolved_proposals(store) if p["kind"] == kind and (p.get("decision") or {}).get("outcome") == outcome]


def _pair(patch: dict) -> tuple:
    return (patch.get("upstream"), patch.get("subject_type"), patch.get("subject_id"), patch.get("object_id"))


def evidence_key(shared: list[dict], subject_definition: str, object_definition: str) -> str:
    """What a map-concept proposal was based on: the shared works and both
    definitions. A rejected proposal is filed again only when this changes."""
    pairs = sorted((s["paper_id"], s["upstream_paper_id"]) for s in shared)
    return short_hash(json.dumps(pairs), subject_definition or "", object_definition or "", n=8)


def _already_proposed(store, patch: dict) -> bool:
    """An open proposal for this subject and object (any predicate), or a
    rejected one from the same evidence."""
    pair = _pair(patch)
    if any(_pair(p["patch"]) == pair for p in _proposal_rows(store, "map-concept", None)):
        return True
    return any(_pair(p["patch"]) == pair and p["patch"].get("evidence_key") == patch.get("evidence_key")
               for p in _proposal_rows(store, "map-concept", "rejected"))


def _subject_has_open_proposal(store, upstream: str, kind: str, slug: str) -> bool:
    return any(p["patch"].get("upstream") == upstream and p["patch"].get("subject_type") == kind
               and p["patch"].get("subject_id") == slug for p in _proposal_rows(store, "map-concept", None))


# Analysis: what a suggestion run would do ---------------------------------------------------

def _asked_path(kb, upstream: str) -> Path:
    return kb.state / "mappings" / f"{upstream}.asked.json"


def _read_asked(kb, upstream: str) -> dict:
    try:
        return json.loads(_asked_path(kb, upstream).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _write_asked(kb, upstream: str, asked: dict) -> None:
    atomic_write(_asked_path(kb, upstream), json.dumps(asked, indent=1, sort_keys=True) + "\n")


def mirror_of(kb, name: str):
    """The KB behind an upstream, for reading its registry: the mirror, or the
    hosted KB on a server. KBError when it was never pulled."""
    from .upstreams import layer_kb
    return layer_kb(kb, name)


def analyze(kb, up, again: bool = False) -> dict:
    """What `suggest` would do for one upstream: the lexical matches to write,
    and for each kind the fact-pack entries for the model with their input hashes."""
    k = mirror_of(kb, up.name)
    store = Store(kb)
    rows = read_rows(store, up.name)
    have_pair = {row_key(r) for r in rows}
    has_any = {(r["subject_type"], r["subject_id"]) for r in rows}
    has_exact = {(r["subject_type"], r["subject_id"]) for r in rows if r["predicate_id"] == EXACT}
    accept = float(kb.config.get("resolve.fuzzy_accept") or 0.92)
    wanted = max(1, int(kb.config.get("mappings.candidates") or 8))
    shared = shared_papers(store, Store(k))
    asked = {} if again else _read_asked(kb, up.name)
    local_concepts, up_concepts = registry_by_slug(kb, "concept"), registry_by_slug(k, "concept")
    out = {"upstream": up.name, "lexical": [], "entries": {"concept": [], "challenge": []},
           "skipped": {"already_mapped": 0, "open_proposal": 0, "already_asked": 0, "no_candidates": 0},
           "considered": 0}
    for kind in KINDS:
        local, remote = registry_by_slug(kb, kind), registry_by_slug(k, kind)
        remote_terms = {s: terms(e) for s, e in remote.items()}
        for slug in sorted(local):
            entry = local[slug]
            out["considered"] += 1
            lt = terms(entry)
            scores = {o: similarity(lt, remote_terms[o], SIMILARITY_FLOOR) for o in remote}
            subject = (kind, slug)
            matched = None
            if subject not in has_exact:
                top = sorted(((s, normalize_label(entry["label"]) == normalize_label(remote[o]["label"]), o)
                              for o, s in scores.items() if s >= accept and (kind, slug, o) not in have_pair), reverse=True)
                if top and (len(top) == 1 or top[0][:2] != top[1][:2]):
                    score, _, o = top[0]
                    matched = {"subject_type": kind, "subject_id": slug, "object_id": o, "object_label": remote[o]["label"],
                               "confidence": round(score, 3), "subject_label": entry["label"]}
                    out["lexical"].append(matched)
            if matched is not None:
                continue
            if subject in has_any:
                out["skipped"]["already_mapped"] += 1
                continue
            if _subject_has_open_proposal(store, up.name, kind, slug):
                out["skipped"]["open_proposal"] += 1
                continue
            ranked = sorted(((scores[o] + 0.15 * min(len(shared.get((kind, slug, o), ())), 3), o) for o in remote
                             if scores[o] > 0 or shared.get((kind, slug, o))), key=lambda x: (-x[0], x[1]))[:wanted]
            if not ranked:
                out["skipped"]["no_candidates"] += 1
                continue
            candidates = []
            for _, o in ranked:
                works = shared.get((kind, slug, o), [])
                candidates.append({"object": o, **_view(remote[o], up_concepts), "lexical_score": round(scores[o], 3),
                                   "shared_paper_count": len(works),
                                   "shared_papers": [{"title": w["title"], "year": w["year"]} for w in works[:3]]})
            item = {"key": slug, **_view(entry, local_concepts), "candidates": candidates}
            digest = short_hash(json.dumps(item, sort_keys=True, ensure_ascii=False), n=10)
            if asked.get(f"{kind}/{slug}") == digest:
                out["skipped"]["already_asked"] += 1
                continue
            out["entries"][kind].append({"item": item, "digest": digest, "shared": {o: shared.get((kind, slug, o), []) for _, o in ranked}})
    return out


def _batches(kb, entries: list[dict]) -> list[list[dict]]:
    size = max(1, min(int(kb.config.get("mappings.batch") or BATCH), BATCH))
    return [entries[i:i + size] for i in range(0, len(entries), size)]


def _pack(up, kind: str, batch: list[dict]) -> dict:
    return {"upstream": up.name, "kind": kind, "entries": [e["item"] for e in batch]}


def plan_for(kb, up, again: bool = False) -> dict:
    from .llm import calibration, estimate_cost, unpriced_models
    a = analyze(kb, up, again)
    calls, cost = 0, 0.0
    for kind in KINDS:
        for batch in _batches(kb, a["entries"][kind]):
            calls += 1
            cost += estimate_cost(kb, "map", json.dumps(_pack(up, kind, batch), ensure_ascii=False, indent=1),
                                  output_tokens=120 * len(batch))
    factor = calibration(kb)
    if factor:
        cost *= factor
    return {"upstream": up.name, "local_entries": a["considered"], "lexical_matches": len(a["lexical"]),
            "model_entries": sum(len(v) for v in a["entries"].values()), "model_calls": calls,
            "estimated_cost_usd": round(cost, 4), "calibration": factor, "skipped": a["skipped"],
            "unpriced_models": unpriced_models(kb)}


# Suggest ----------------------------------------------------------------------------

def _upstreams(kb, name: str | None):
    from .upstreams import get_upstream, upstream_list
    ups = [get_upstream(kb, name)] if name else upstream_list(kb)
    if not ups:
        raise KBError("this knowledge base has no [[upstreams]]; there is nothing to map to")
    return ups


def suggest(kb, upstream: str | None = None, plan: bool = False, budget_usd: float | None = None, provider=None,
            again: bool = False, user=None, label: str = "mappings suggest") -> dict:
    """`acadus-kb mappings suggest [UPSTREAM]`. Lexical matches are written as
    exactMatch rows; the model's matches become `map-concept` proposals."""
    from .llm import BudgetExhausted
    from .pipeline import Context
    from .providers import ProviderError
    ups = _upstreams(kb, upstream)
    if plan:
        plans = []
        for u in ups:
            try:
                plans.append(plan_for(kb, u, again))
            except KBError as e:
                if upstream:
                    raise
                plans.append({"upstream": u.name, "skipped": str(e), "estimated_cost_usd": 0.0, "unpriced_models": []})
        from .llm import unpriced_models
        return {"status": "success", "plan": {
            "upstreams": plans, "estimated_cost_usd": round(sum(p["estimated_cost_usd"] for p in plans), 4),
            "unpriced_models": unpriced_models(kb)}}
    results = []
    with Lock(kb, label):
        ctx = Context(kb, RunLog(kb, label), offline=True, budget_usd=budget_usd, provider=provider, user=user)
        min_conf = float(kb.config.get("mappings.min_confidence") or 0.5)
        stop = False
        for up in ups:
            try:
                a = analyze(kb, up, again)
            except KBError as e:               # an upstream that was never pulled: named, it is an error; else it is skipped
                if upstream:
                    raise
                results.append({"upstream": up.name, "lexical": [], "proposals": [], "dropped_answers": 0, "calls": 0,
                                "skipped": {}, "failed": str(e)})
                continue
            res = {"upstream": up.name, "lexical": [], "proposals": [], "dropped_answers": 0, "calls": 0,
                   "skipped": a["skipped"], "failed": None}
            rows = read_rows(ctx.store, up.name)
            for m in a["lexical"]:
                rows.append({"subject_id": m["subject_id"], "predicate_id": EXACT, "object_id": m["object_id"],
                             "object_label": m["object_label"], "confidence": m["confidence"],
                             "mapping_justification": LEXICAL, "mapping_date": today(), "subject_type": m["subject_type"]})
                res["lexical"].append({k: m[k] for k in ("subject_type", "subject_id", "object_id", "confidence")})
            if a["lexical"]:
                write_rows(ctx.store, up.name, rows)
            asked = _read_asked(kb, up.name)
            for kind in KINDS:
                if stop:
                    break
                for n, batch in enumerate(_batches(kb, a["entries"][kind])):
                    pack = _pack(up, kind, batch)
                    try:
                        runner = ctx.runner        # a provider that cannot start ends the model part, not the lexical matches
                    except KBError as e:
                        res["failed"] = str(e)[:300]
                        stop = True
                        break
                    try:
                        result = runner.call(
                            "map", json.dumps(pack, ensure_ascii=False, indent=1),
                            f"Map {len(batch)} {kind} entries to the vocabulary of {up.name}. The fact pack follows.",
                            label=f"map:{up.name}:{kind}:{n}")
                    except BudgetExhausted as e:
                        res["failed"] = str(e)
                        ctx.log.event("map-stopped", upstream=up.name, error=str(e))
                        stop = True
                        break
                    except ProviderError as e:
                        res["failed"] = str(e)[:300]
                        ctx.log.event("map-failed", upstream=up.name, error=str(e)[:300])
                        if e.fatal:
                            stop = True
                            break
                        continue
                    res["calls"] += 1
                    filed, dropped = _file_decisions(ctx, up, kind, batch, result, min_conf)
                    res["proposals"] += filed
                    res["dropped_answers"] += dropped
                    for e in batch:
                        asked[f"{kind}/{e['item']['key']}"] = e["digest"]
            _write_asked(kb, up.name, asked)
            results.append(res)
        ctx.commit("mappings")
        cost = ctx.log.total_cost()
        ctx.log.finish({"mappings": [{"upstream": r["upstream"], "calls": r["calls"], "proposals": len(r["proposals"]),
                                      "lexical": len(r["lexical"])} for r in results]})
    return {"status": "success", "upstreams": results, "cost_usd": cost, "run_log": str(ctx.log.path.relative_to(kb.root))}


def _file_decisions(ctx, up, kind: str, batch: list[dict], result: dict, min_conf: float) -> tuple[list[str], int]:
    from .proposals import file_proposal
    by_key = {e["item"]["key"]: e for e in batch}
    local = registry_by_slug(ctx.kb, kind)
    remote = registry_by_slug(mirror_of(ctx.kb, up.name), kind)
    filed, dropped, done = [], 0, set()
    for d in result.get("decisions") or []:
        e = by_key.get(d.get("key"))
        if e is None or d["key"] in done:
            dropped += 1
            continue
        done.add(d["key"])
        exact_used = False
        taken = set()
        for m in (d.get("matches") or [])[:4]:
            obj = m.get("object")
            cand = next((c for c in e["item"]["candidates"] if c["object"] == obj), None)
            conf = max(0.0, min(1.0, float(m.get("confidence") or 0)))
            if cand is None or obj in taken or m.get("predicate") not in PREDICATES or conf < min_conf \
                    or (m["predicate"] == EXACT and exact_used):
                dropped += 1
                continue
            taken.add(obj)
            exact_used |= m["predicate"] == EXACT
            shared = e["shared"].get(obj, [])
            sdef, odef = local[d["key"]].get("definition") or "", remote[obj].get("definition") or ""
            patch = {"upstream": up.name, "subject_type": kind, "subject_id": d["key"], "predicate_id": m["predicate"],
                     "object_id": obj, "object_label": remote[obj]["label"], "confidence": round(conf, 3),
                     "mapping_justification": MODEL, "subject_definition": sdef, "object_definition": odef,
                     "shared_papers": len(shared), "evidence_key": evidence_key(shared, sdef, odef)}
            if _already_proposed(ctx.store, patch):
                continue
            reason = (m.get("reason") or "").strip()
            if shared:
                reason = (reason + f" {len(shared)} work{'s are' if len(shared) != 1 else ' is'} linked to both entries.").strip()
            evidence = [{"paper_id": s["paper_id"], "quote": s.get("quote"), "upstream": up.name,
                         "upstream_paper_id": s["upstream_paper_id"]} for s in shared[:5]]
            p = file_proposal(ctx.store, "map-concept",
                              summary=f"Map {kind} '{local[d['key']]['label']}': {up.name} '{remote[obj]['label']}' is "
                                      f"{SENTENCE[m['predicate']]} it",
                              rationale=reason, evidence=evidence, patch=patch, created_by="map")
            if (p.get("decision") or {}).get("outcome") != "rejected" and p["id"] not in filed:
                filed.append(p["id"])
    return filed, dropped


# Approving ----------------------------------------------------------------------------

def _known_target(kb, upstream: str, kind: str, slug: str) -> bool:
    """True when the upstream's registry lists the entry. Raises KBError when
    the upstream has not been pulled, since a target cannot be checked then."""
    return slug in registry_by_slug(mirror_of(kb, upstream), kind)


def check_patch(kb, patch: dict) -> None:
    from .upstreams import get_upstream
    if patch.get("subject_type") not in KINDS:
        raise KBError("subject_type must be concept or challenge")
    if patch.get("predicate_id", EXACT) not in PREDICATES:
        raise KBError(f"predicate_id must be one of {', '.join(PREDICATES)}")
    get_upstream(kb, patch["upstream"])


def apply_map_concept(ctx, patch: dict, data: dict) -> dict:
    """Approving a map-concept proposal writes the mapping as a manual
    curation by the approver."""
    from .apply import Obsolete
    kb, store = ctx.kb, ctx.store
    try:
        check_patch(kb, patch)
    except KBError as e:
        raise Obsolete(str(e))
    kind, subject, obj, up = patch["subject_type"], patch["subject_id"], patch["object_id"], patch["upstream"]
    if subject not in {e["slug"] for e in store.registry(kind)}:
        raise Obsolete(f"{kind} {subject!r} no longer exists here")
    if not _known_target(kb, up, kind, obj):
        raise Obsolete(f"{kind} {obj!r} is no longer in {up}")
    rows = read_rows(store, up)
    if any(row_key(r) == (kind, subject, obj) for r in rows):
        raise Obsolete(f"{subject!r} is already mapped to {up}:{obj}")
    if patch["predicate_id"] == EXACT:
        other = next((r for r in rows if r["subject_type"] == kind and r["subject_id"] == subject and r["predicate_id"] == EXACT), None)
        if other:
            raise Obsolete(f"{subject!r} already has an exactMatch, {up}:{other['object_id']}")
    row = {"subject_id": subject, "predicate_id": patch["predicate_id"], "object_id": obj,
           "object_label": patch.get("object_label") or obj, "confidence": patch.get("confidence"),
           "mapping_justification": MANUAL, "author_id": approver(kb, ctx.user), "mapping_date": today(),
           "subject_type": kind}
    if data.get("rationale"):
        row["comment"] = data["rationale"][:300]
    write_rows(store, up, [*rows, row])
    return {"mapping": clean(row)}


def apply_remap(ctx, patch: dict, data: dict) -> dict:
    """Approving a remap proposal moves the mapping to a new target or drops it,
    as the person chose (`choice` is {"target": slug} or {"drop": true})."""
    from .apply import Obsolete
    kb, store = ctx.kb, ctx.store
    choice = getattr(ctx, "choice", None) or {}
    kind, subject, old, up = patch["subject_type"], patch["subject_id"], patch["old_object_id"], patch["upstream"]
    rows = read_rows(store, up)
    row = next((r for r in rows if row_key(r) == (kind, subject, old)), None)
    if row is None:
        raise Obsolete("the mapping no longer exists")
    mirror = mirror_of(kb, up)
    remote = registry_by_slug(mirror, kind)
    if old in remote:
        raise Obsolete(f"{up}:{old} exists again")
    target, drop = choice.get("target"), bool(choice.get("drop"))
    if target and drop:
        raise KBError("choose a new target or drop the mapping, not both")
    if not target and not drop:
        if patch.get("suggested"):
            raise KBError("this proposal needs a choice: approve it with a new target (--target SLUG) or drop the mapping (--drop)")
        drop = True
    rest = [r for r in rows if r is not row]
    if drop:
        write_rows(store, up, rest)
        return {"dropped": clean(row)}
    if target not in remote:
        raise KBError(f"{up} has no {kind} {target!r}")
    if any(row_key(r) == (kind, subject, target) for r in rest):
        write_rows(store, up, rest)
        return {"dropped": clean(row), "note": f"{subject!r} was already mapped to {up}:{target}"}
    new = {**row, "object_id": target, "object_label": remote[target]["label"], "mapping_justification": MANUAL,
           "author_id": approver(kb, ctx.user), "mapping_date": today()}
    new.pop("confidence", None)
    write_rows(store, up, [*rest, new])
    return {"remapped": {"from": old, "to": target}, "mapping": clean(new)}


# After a pull ---------------------------------------------------------------------------

def _follow(mirror_store, kind: str, slug: str, remote: dict[str, dict]) -> str | None:
    """The live entry a merged one redirects to, following the stubs a merge
    leaves behind; None when `slug` was deleted or the chain breaks."""
    seen = set()
    for _ in range(MAX_REDIRECTS):
        if slug in seen:
            return None
        seen.add(slug)
        text = mirror_store.read(f"{kind}s/{slug}.md")
        if text is None:
            return None
        try:
            fm, _ = split_doc(text)
        except ValueError:
            return None
        if not (fm.get("stub") and fm.get("redirect_to")):
            return None
        slug = fm["redirect_to"]
        if slug in remote:
            return slug
    return None


def _suggest_targets(old_label: str, remote: dict[str, dict], taken: set[str], n: int = 3) -> list[dict]:
    lt = terms({"label": old_label})
    scored = sorted(((similarity(lt, terms(e), 0.5), s) for s, e in remote.items() if s not in taken), key=lambda x: (-x[0], x[1]))
    return [{"object_id": s, "object_label": remote[s]["label"], "score": round(sc, 3)} for sc, s in scored[:n] if sc > 0]


def _remap_pair(patch: dict) -> tuple:
    return (patch.get("upstream"), patch.get("subject_type"), patch.get("subject_id"), patch.get("old_object_id"))


def _reconcile_one(ctx, up) -> dict:
    from .proposals import file_proposal
    store = ctx.store
    rows = read_rows(store, up.name)
    res = {"upstream": up.name, "mappings": len(rows), "followed": [], "relabeled": [], "dropped_duplicates": [],
           "remap_proposals": [], "missing": []}
    if not rows:
        return res
    mirror = mirror_of(ctx.kb, up.name)
    mstore = Store(mirror)
    remote = {kind: registry_by_slug(mirror, kind) for kind in KINDS}
    local = {kind: registry_by_slug(ctx.kb, kind) for kind in KINDS}
    kept, rewritten = [], []
    for r in rows:
        kind, target = r["subject_type"], r["object_id"]
        entry = remote[kind].get(target)
        if entry is not None:
            if entry["label"] != r.get("object_label"):
                res["relabeled"].append({"subject_id": r["subject_id"], "object_id": target, "from": r.get("object_label"),
                                         "to": entry["label"]})
                r = {**r, "object_label": entry["label"]}
            kept.append(r)
            continue
        final = _follow(mstore, kind, target, remote[kind])
        if final is None:
            kept.append(r)
            res["missing"].append({"subject_id": r["subject_id"], "subject_type": kind, "object_id": target})
            continue
        note = f"The target {target} was merged into {final} upstream; followed on {today()}."
        res["followed"].append({"subject_id": r["subject_id"], "subject_type": kind, "from": target, "to": final})
        rewritten.append({**r, "object_id": final, "object_label": remote[kind][final]["label"],
                          "comment": (r.get("comment", "") + " " + note).strip()})
    have = {row_key(r) for r in kept}
    for r in sorted(rewritten, key=lambda r: STRENGTH[r["predicate_id"]]):
        if row_key(r) in have:
            res["dropped_duplicates"].append({"subject_id": r["subject_id"], "object_id": r["object_id"]})
            continue
        have.add(row_key(r))
        kept.append(r)
    write_rows(store, up.name, kept)
    resolved_remaps = {_remap_pair(p["patch"]) for p in _proposal_rows(store, "remap", None) + _proposal_rows(store, "remap", "rejected")}
    for m in res["missing"]:
        kind = m["subject_type"]
        row = next(r for r in kept if row_key(r) == (kind, m["subject_id"], m["object_id"]))
        patch = {"upstream": up.name, "subject_type": kind, "subject_id": m["subject_id"], "predicate_id": row["predicate_id"],
                 "old_object_id": m["object_id"], "old_object_label": row.get("object_label") or m["object_id"],
                 "suggested": _suggest_targets(row.get("object_label") or m["object_id"], remote[kind],
                                               {r["object_id"] for r in kept if r["subject_id"] == m["subject_id"]})}
        if _remap_pair(patch) in resolved_remaps:
            continue
        subject_label = (local[kind].get(m["subject_id"]) or {"label": m["subject_id"]})["label"]
        p = file_proposal(store, "remap",
                          summary=f"{up.name} no longer has '{patch['old_object_label']}': remap or drop the mapping from "
                                  f"{kind} '{subject_label}'",
                          rationale=f"The {kind} {m['object_id']!r} is gone from {up.name} after its last pull and nothing "
                                    "redirects from it. Pick a new target or drop the mapping.",
                          evidence=[], patch=patch, created_by="reconcile")
        res["remap_proposals"].append(p["id"])
    return res


def reconcile(kb, upstream: str | None = None, user=None) -> dict:
    """What a changed upstream does to the mappings that point into it: a
    target that was merged is followed through its redirect stub (the row is
    rewritten and says so), a renamed one gets its new label, and one that was
    deleted gets a `remap` proposal. No model call."""
    from .pipeline import Context
    from .upstreams import get_upstream
    names = [upstream] if upstream else configured(kb)
    if upstream:
        get_upstream(kb, upstream)
    names = [n for n in names if committed_rows(kb, n)]
    if not names:
        return {"status": "nothing-to-do", "upstreams": []}
    out = []
    with Lock(kb, "mappings reconcile"):
        ctx = Context(kb, RunLog(kb, "mappings reconcile"), offline=True, user=user)
        for name in names:
            try:
                out.append(_reconcile_one(ctx, get_upstream(kb, name)))
            except KBError as e:      # not pulled: nothing to compare with
                out.append({"upstream": name, "skipped": str(e)})
        ctx.commit("mappings")
        ctx.log.finish({"mappings": len(out)})
    return {"status": "success", "upstreams": out}


def after_pull(kb, pulled: dict, offline: bool = False, provider=None) -> dict:
    """What `acadus-kb pull` does for mappings once mirrors changed: reconcile
    the mappings of every upstream that was fetched (free), then, with
    `mappings.auto`, suggest new ones within `mappings.auto_budget_usd`. A
    failure here is reported and never fails the pull."""
    from .providers import ProviderError
    fetched = [r["name"] for r in pulled.get("upstreams") or [] if r.get("status") == "pulled"]
    out: dict = {}
    if not fetched:
        return out
    try:
        rec = reconcile(kb)
        if rec["status"] == "success":
            out["reconcile"] = [r for r in rec["upstreams"] if r.get("upstream") in fetched and any(
                r.get(k) for k in ("followed", "relabeled", "remap_proposals", "dropped_duplicates", "skipped"))]
            if not out["reconcile"]:
                del out["reconcile"]
    except KBError as e:
        out["reconcile"] = {"status": "failure", "reason": str(e)}
    if kb.config.get("mappings.auto") and not offline:
        budget = float(kb.config.get("mappings.auto_budget_usd") or 0.25)
        for name in fetched:
            try:
                res = suggest(kb, name, budget_usd=budget, provider=provider, label="mappings suggest (after pull)")
            except (KBError, ProviderError) as e:
                out.setdefault("suggest", []).append({"upstream": name, "status": "failure", "reason": str(e)[:300]})
                continue
            for r in res["upstreams"]:
                if r["lexical"] or r["proposals"] or r["failed"]:
                    out.setdefault("suggest", []).append({**r, "cost_usd": res["cost_usd"]})
    return out


# Reads ------------------------------------------------------------------------------

def of_node(kb, layer: str, kind: str, slug: str) -> list[dict]:
    """The mappings of a concept or challenge, both ways: from a local record,
    its outgoing rows (`direction: out`); from an upstream's record, the local
    entries that map to it (`direction: in`). `words` says how the *other* end
    relates to this one."""
    from .upstreams import LOCAL
    rows_by_up = active(kb)
    out = []
    if layer == LOCAL:
        for up, rows in rows_by_up.items():
            for r in rows:
                if r["subject_type"] == kind and r["subject_id"] == slug:
                    out.append(_item("out", up, r, {"layer": up, "id": r["object_id"], "label": r.get("object_label")}, r["predicate_id"]))
    else:
        local = registry_by_slug(kb, kind)
        for r in rows_by_up.get(layer, []):
            if r["subject_type"] == kind and r["object_id"] == slug:
                label = (local.get(r["subject_id"]) or {}).get("label")
                out.append(_item("in", layer, r, {"layer": "local", "id": r["subject_id"], "label": label},
                                 FLIP.get(r["predicate_id"], r["predicate_id"])))
    return sorted(out, key=lambda m: (m["upstream"], STRENGTH[m["predicate_id"]], m["other"]["id"]))


def _item(direction: str, up: str, r: dict, other: dict, words_for: str) -> dict:
    item = {"direction": direction, "upstream": up, "predicate_id": r["predicate_id"], "words": WORDS[words_for],
            "other": other}
    for k in ("confidence", "mapping_justification", "author_id", "mapping_date", "comment"):
        if r.get(k) not in (None, ""):
            item[k] = r[k]
    return item


def _groups(k) -> list[tuple[str, str, list[str]]]:
    out = []
    for kind in KINDS:
        for e in Store(k).registry(kind):
            ts = [t for t in dict.fromkeys([e["label"], *(e.get("aliases") or [])]) if normalize_label(t)]
            if ts:
                out.append((kind, e["slug"], ts))
    return out


def search_groups(kb, upstream: str, up_kb, query: str) -> tuple[list[list[str]] | None, list[dict]]:
    """The alias groups for searching an upstream with a query written in this
    KB's vocabulary: where the query names a local entry that maps by exactMatch
    or closeMatch to an upstream entry, that entry's group also holds the local
    entry's label and aliases. Returns (groups, the mappings that applied), or
    (None, []) when none did."""
    rows = [r for r in committed_rows(kb, upstream) if r.get("predicate_id") in CROSSING]
    if not rows:
        return None, []
    spoken = f" {normalize_label(query)} "
    local = {kind: registry_by_slug(kb, kind) for kind in KINDS}
    hits = []
    for r in rows:
        e = local.get(r.get("subject_type"), {}).get(r.get("subject_id"))
        if e and any(f" {t} " in spoken for t in terms(e)):
            hits.append((r, e))
    if not hits:
        return None, []
    groups = _groups(up_kb)
    index_of = {(kind, slug): i for i, (kind, slug, _) in enumerate(groups)}
    used = []
    for r, e in hits:
        i = index_of.get((r["subject_type"], r["object_id"]))
        if i is None:
            continue
        kind, slug, ts = groups[i]
        extra = [t for t in [e["label"], *(e.get("aliases") or [])] if normalize_label(t)]
        groups[i] = (kind, slug, list(dict.fromkeys([*ts, *extra])))
        used.append({"subject_id": r["subject_id"], "predicate_id": r["predicate_id"], "object_id": r["object_id"],
                     "upstream": upstream})
    if not used:
        return None, []
    return [ts for _, _, ts in groups], used


def cross_edges(rows_by_up: dict[str, list[dict]], layer: str, node: str, relation: str | None, direction: str):
    """The mapping rows that leave (`out`, from a local subject) or arrive at
    (`in`, at an upstream object) a node, as (row, upstream, other id, way)."""
    for up, rows in rows_by_up.items():
        for r in rows:
            if relation and relation not in (r["predicate_id"], r["predicate_id"].split(":", 1)[-1]):
                continue
            if layer == "local" and r["subject_id"] == node and direction in ("out", "both"):
                yield r, up, r["object_id"], "out"
            elif layer == up and r["object_id"] == node and direction in ("in", "both"):
                yield r, "local", r["subject_id"], "in"


# Export -----------------------------------------------------------------------------

CURIES = {"skos": "http://www.w3.org/2004/02/skos/core#", "semapv": "https://w3id.org/semapv/vocab/"}
COLUMNS = ["subject_id", "subject_label", "predicate_id", "object_id", "object_label", "mapping_justification",
           "confidence", "author_id", "mapping_date", "comment"]


def _prefix(name: str) -> str:
    slug = re.sub(r"[^a-z0-9_-]+", "-", name.lower()).strip("-_")
    return slug if re.match(r"^[a-z]", slug) else f"kb-{slug or 'x'}"


def local_prefix(kb) -> str:
    chosen = kb.config.get("mappings.prefix")
    base = _prefix(chosen or kb.config.get("kb.name") or kb.root.name)
    taken = {_prefix(n) for n in configured(kb)} | set(CURIES) | {"mailto"}
    while base in taken or f"{base}-challenge" in taken:
        base += "-local"
    return base


def sssom(kb, upstream: str) -> str:
    """The mappings to one upstream as SSSOM TSV: a YAML header in `#` lines
    (`curie_map`, `mapping_set_id`, `license`), then one row per mapping. A
    challenge's identifiers use a second prefix (`<prefix>-challenge`), since
    SSSOM has no slot for an entry's type that suits them."""
    from .upstreams import get_upstream
    get_upstream(kb, upstream)
    rows = committed_rows(kb, upstream)
    if not rows:
        raise KBError(f"there are no mappings to {upstream!r}")
    mine, theirs = local_prefix(kb), _prefix(upstream)
    prefixes = {mine: f"urn:acadus-kb:{mine}:concept:", f"{mine}-challenge": f"urn:acadus-kb:{mine}:challenge:",
                theirs: f"urn:acadus-kb:{theirs}:concept:", f"{theirs}-challenge": f"urn:acadus-kb:{theirs}:challenge:"}
    local = {kind: registry_by_slug(kb, kind) for kind in KINDS}
    out = io.StringIO()
    w = csv.writer(out, delimiter="\t", lineterminator="\n")
    w.writerow(COLUMNS)
    authors = False
    for r in sorted(rows, key=lambda r: (r["subject_type"], r["subject_id"], r["object_id"])):
        suffix = "" if r["subject_type"] == "concept" else "-challenge"
        author = r.get("author_id")
        authors |= bool(author)
        label = (local[r["subject_type"]].get(r["subject_id"]) or {}).get("label") or r["subject_id"]
        w.writerow([f"{mine}{suffix}:{r['subject_id']}", label, r["predicate_id"], f"{theirs}{suffix}:{r['object_id']}",
                    r.get("object_label") or "", r["mapping_justification"],
                    "" if r.get("confidence") is None else r["confidence"],
                    f"mailto:{author}" if author else "", r["mapping_date"], re.sub(r"\s+", " ", r.get("comment") or "").strip()])
    curies = {**CURIES, **({"mailto": "mailto:"} if authors else {}), **prefixes}
    license_url = kb.config.get("mappings.license") or "https://w3id.org/sssom/license/unspecified"
    header = ["curie_map:", *(f"  {p}: {json.dumps(u)}" for p, u in curies.items()),
              f"mapping_set_id: {json.dumps(f'urn:acadus-kb:{mine}:mappings:{theirs}')}",
              f"license: {json.dumps(license_url)}"]
    return "".join(f"# {line}\n" for line in header) + out.getvalue()


def export(kb, upstream: str | None = None, out: str | None = None) -> dict:
    names = [upstream] if upstream else sorted(active(kb))
    if not names:
        raise KBError("there are no mappings to export")
    if out and len(names) > 1:
        raise KBError("--out takes one upstream; name it, or leave --out off to write one file each")
    files = []
    for n in names:
        text = sssom(kb, n)
        path = Path(out) if out else kb.state / "exports" / f"{local_prefix(kb)}-to-{n}.sssom.tsv"
        atomic_write(path, text)
        files.append({"upstream": n, "path": str(path), "mappings": len(committed_rows(kb, n))})
    return {"status": "success", "format": "sssom", "files": files}


# Listing -----------------------------------------------------------------------------

def list_rows(kb, upstream: str | None = None, subject: str | None = None) -> list[dict]:
    """Every mapping with its upstream, in plain words, flagged when the target
    is missing from the mirror or a proposal about it is open."""
    store = Store(kb)
    out = []
    if upstream:
        from .upstreams import get_upstream
        get_upstream(kb, upstream)         # an unknown name is an error, and never a path
    names = [upstream] if upstream else configured(kb)
    open_remaps = {_remap_pair(p["patch"]) for p in _proposal_rows(store, "remap", None)}
    for name in names:
        try:
            remote = {kind: registry_by_slug(mirror_of(kb, name), kind) for kind in KINDS}
        except KBError:
            remote = None
        for r in committed_rows(kb, name):
            if subject and r["subject_id"] != subject:
                continue
            row = {"upstream": name, **r, "words": WORDS[r["predicate_id"]]}
            if remote is not None and r["object_id"] not in remote[r["subject_type"]]:
                row["target_missing"] = True
                row["remap_open"] = (name, r["subject_type"], r["subject_id"], r["object_id"]) in open_remaps
            out.append(row)
    return out


# Validation --------------------------------------------------------------------------

def check(kb, store, schema: dict, changed: list[str] | None, concept_slugs: set[str], challenge_slugs: set[str]) -> list[str]:
    """The validator's checks of `registry/mappings/*.json`: the schema, that
    the subject is in this registry, one row per subject and object, one
    exactMatch per subject, and that the target is in the upstream's registry.
    The target check needs the mirror, so it runs only when one is present, and
    for rows this change adds or edits (a pull can delete a target, which the
    `remap` proposal handles); a full `validate` also flags old rows, except
    ones a remap proposal covers."""
    import jsonschema
    files = store.list(MAPPING_DIR, ".json")
    errors: list[str] = []
    if not files:
        return errors
    full = changed is None
    names = set(configured(kb))
    exempt = {_remap_pair(p["patch"]) for p in _proposal_rows(store, "remap", None) + _proposal_rows(store, "remap", "rejected")}
    for rel in files:
        name = Path(rel).stem
        try:
            data = json.loads(store.read(rel))
            jsonschema.validate(data, schema)
        except ValueError as e:
            errors.append(f"{rel}: not valid JSON ({e})")
            continue
        except jsonschema.ValidationError as e:
            errors.append(f"{rel}: {e.message} at {'/'.join(map(str, e.absolute_path))}")
            continue
        try:
            old = {json.dumps(r, sort_keys=True) for r in json.loads(store.read_committed(rel) or "[]")} if not full else set()
        except (ValueError, TypeError):
            old = set()
        remote = None
        if name in names:
            try:
                remote = {kind: set(registry_by_slug(mirror_of(kb, name), kind)) for kind in KINDS}
            except KBError:
                remote = None
        pairs, exact = set(), {}
        for r in data:
            kind, subject = r["subject_type"], r["subject_id"]
            if subject not in (concept_slugs if kind == "concept" else challenge_slugs):
                errors.append(f"{rel}: subject {kind} {subject!r} is not in this knowledge base's registry")
            if row_key(r) in pairs:
                errors.append(f"{rel}: {subject!r} is mapped to {r['object_id']!r} more than once")
            pairs.add(row_key(r))
            if r["predicate_id"] == EXACT:
                if (kind, subject) in exact and exact[(kind, subject)] != r["object_id"]:
                    errors.append(f"{rel}: {subject!r} has an exactMatch to both {exact[(kind, subject)]!r} and "
                                  f"{r['object_id']!r}; a subject keeps one")
                exact[(kind, subject)] = r["object_id"]
            if remote is not None and r["object_id"] not in remote[kind] and \
                    (full or json.dumps(r, sort_keys=True) not in old) and (name, kind, subject, r["object_id"]) not in exempt:
                errors.append(f"{rel}: {kind} {r['object_id']!r} is not in the registry of upstream {name!r} "
                              "(run `acadus-kb mappings reconcile`, or `acadus-kb pull`)")
    return errors
