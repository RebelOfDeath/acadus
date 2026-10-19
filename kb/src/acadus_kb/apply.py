"""`acadus-kb proposals`: list, show, approve, reject. Approval applies the
patch through the same writers the pipeline uses, then moves the proposal
to proposals/resolved/ with the decision recorded."""
from __future__ import annotations

from . import index
from .kb import KBError, Lock, RunLog, Store
from .ops import merge_papers
from .proposals import OPEN, close, find, open_proposals
from .records import Frozen, update_paper, write_stub
from .render import Labels
from .resolve import Vocabulary
from .util import now_utc


class Obsolete(Exception):
    pass


def list_open(kb) -> list[dict]:
    return [{"id": p["id"], "kind": p["kind"], "summary": p["summary"], "created_at": p["created_at"]}
            for p in sorted(open_proposals(Store(kb)), key=lambda p: p["created_at"])]


def show(kb, pid: str) -> dict:
    hit = find(Store(kb), pid)
    if not hit:
        raise KBError(f"no proposal {pid!r}")
    return hit[1]


def _ctx(kb, command, user=None):
    from .pipeline import Context
    return Context(kb, RunLog(kb, command), offline=True, user=user)


def approve(kb, pid: str, note: str | None = None, user=None, choice: dict | None = None,
            edits: dict | None = None) -> dict:
    """Applies a proposal. `user` is who approves (the author of a mapping this
    writes); `choice` answers a `remap` proposal: {"target": slug} or {"drop": true}.
    `edits` are patch keys the approver changed: they are laid over the patch before
    the applier runs and recorded in the decision as `applied.edits`."""
    with Lock(kb, f"proposals approve {pid}"):
        ctx = _ctx(kb, f"proposals approve {pid}", user)
        ctx.choice = choice
        hit = find(ctx.store, pid)
        if not hit or not hit[0].startswith(OPEN):
            raise KBError(f"no open proposal {pid!r}")
        rel, data = hit
        try:
            applied = _applier(kb, data["kind"])(ctx, {**data["patch"], **(edits or {})}, data)
            if edits:
                applied = {**applied, "edits": edits}
            outcome = "approved"
        except Obsolete as e:
            applied, outcome, note = {}, "obsolete", f"{note + '; ' if note else ''}{e}"
        from .stages import settle_vocabulary
        settle_vocabulary(ctx, Vocabulary(ctx.store, kb.config))
        close(ctx.store, rel, data, outcome, note, applied)
        from .pipeline import ValidationFailed
        try:
            ctx.commit("approve")
        except ValidationFailed as e:
            return {"status": "failure", "errors": e.errors[:50], "staging": e.staging}
        ctx.log.finish({"approved": pid, "outcome": outcome})
    index.update(kb)
    return {"status": "success" if outcome == "approved" else "obsolete", "id": pid, "outcome": outcome, "applied": applied}


def reject(kb, pid: str, note: str | None = None) -> dict:
    with Lock(kb, f"proposals reject {pid}"):
        ctx = _ctx(kb, f"proposals reject {pid}")
        hit = find(ctx.store, pid)
        if not hit or not hit[0].startswith(OPEN):
            raise KBError(f"no open proposal {pid!r}")
        rel, data = hit
        if data["kind"] == "add-alias":
            vocab = Vocabulary(ctx.store, kb.config)
            bucket = "concepts" if data["patch"]["kind"] == "concept" else "challenges"
            entry = vocab.pending[bucket].get(data["patch"]["pending_key"])
            if entry is not None:
                entry["possible_alias_of"] = None
                vocab.save()
            from .stages import settle_vocabulary
            settle_vocabulary(ctx, Vocabulary(ctx.store, kb.config))
        close(ctx.store, rel, data, "rejected", note)
        from .pipeline import ValidationFailed
        try:
            ctx.commit("reject")
        except ValidationFailed as e:
            return {"status": "failure", "errors": e.errors[:50], "staging": e.staging}
    index.update(kb)
    return {"status": "success", "id": pid, "outcome": "rejected"}


def _applier(kb, kind: str):
    """The applier for a kind: a core one, else one of an enabled extension's."""
    if kind in APPLIERS:
        return APPLIERS[kind]
    from . import extensions
    fn = extensions.applier(kb, kind)
    if fn is None:
        raise KBError(f"no applier for proposal kind {kind!r}; an extension that handles it may not be enabled here")
    return fn


# Patch appliers ----------------------------------------------------------------------

def _add_alias(ctx, patch, data) -> dict:
    vocab = Vocabulary(ctx.store, ctx.kb.config)
    kind = patch["kind"]
    bucket = "concepts" if kind == "concept" else "challenges"
    if vocab.entry(kind, patch["slug"]) is None:
        raise Obsolete(f"{kind} {patch['slug']!r} no longer exists")
    entry = vocab.pending[bucket].get(patch["pending_key"])
    for alias in patch.get("aliases") or []:
        vocab.add_alias(kind, patch["slug"], alias)
    papers = []
    if entry is not None:
        vocab._backfill(kind, patch["slug"], entry, "relation" if kind == "concept" else "stance")
        papers = [p["paper_id"] for p in entry["papers"]]
        del vocab.pending[bucket][patch["pending_key"]]
    vocab.save()
    from .resolve import apply_backfill
    apply_backfill(ctx.store, vocab, ctx.labels(), ctx.log)
    return {"aliases": patch.get("aliases"), "papers_linked": papers}


def _retarget_papers(ctx, field: str, old: str, new: str | None, labels: Labels) -> list[str]:
    touched = []
    for rel, fm, _ in list(ctx.store.papers()):
        items = fm.get(field) or []
        if not any(x["slug"] == old for x in items):
            continue
        has_new = new is not None and any(x["slug"] == new for x in items)
        out = []
        for x in items:
            if x["slug"] == old:
                if new is None or has_new:
                    continue
                x = {**x, "slug": new}
            out.append(x)

        def mutate(f, out=out):
            f[field] = sorted(out, key=lambda x: x["slug"])
        try:
            update_paper(ctx.store, fm["paper_id"], mutate, labels)
            touched.append(fm["paper_id"])
        except Frozen:
            ctx.log.event("frozen-skip", paper_id=fm["paper_id"], reason=f"human_reviewed; {old} -> {new} not applied")
    return touched


def _merge_vocab(ctx, kind: str, old: str, into: str) -> dict:
    store = ctx.store
    reg = store.registry(kind)
    a = next((e for e in reg if e["slug"] == old), None)
    b = next((e for e in reg if e["slug"] == into), None)
    if not a or not b:
        raise Obsolete(f"both {old!r} and {into!r} must exist in the {kind} registry")
    b["aliases"] = list(dict.fromkeys((b.get("aliases") or []) + [a["label"]] + (a.get("aliases") or [])))
    if kind == "concept":
        b["parents"] = [p for p in dict.fromkeys((b.get("parents") or []) + (a.get("parents") or [])) if p not in (old, into)]
        if b["parents"]:
            b.pop("root", None)
        b["related"] = [r for r in dict.fromkeys((b.get("related") or []) + (a.get("related") or [])) if r not in (old, into)]
        for e in reg:
            e["parents"] = [into if p == old else p for p in e.get("parents") or []]
            e["parents"] = [p for p in dict.fromkeys(e["parents"]) if p != e["slug"]]
            e["related"] = [into if r == old else r for r in e.get("related") or []]
            e["related"] = [r for r in dict.fromkeys(e["related"]) if r != e["slug"]]
        creg = store.registry("challenge")
        for e in creg:
            e["about"] = list(dict.fromkeys(into if s == old else s for s in e.get("about") or []))
        store.save_registry("challenge", creg)
    reg = [e for e in reg if e["slug"] != old]
    store.save_registry(kind, reg)
    labels = Labels.from_store(store)
    touched = _retarget_papers(ctx, "concepts" if kind == "concept" else "challenges", old, into, labels)
    from .mappings import retarget_subject
    retarget_subject(store, kind, old, into)
    # Unlisted so the stub keeps old links resolving without showing up next
    # to its survivor in the explorer, graph, and search.
    write_stub(store, kind, old, a["label"], into, b["label"])
    return {"merged": old, "into": into, "papers_touched": touched}


def _merge_concepts(ctx, patch, data):
    return _merge_vocab(ctx, "concept", patch["from"], patch["into"])


def _merge_challenges(ctx, patch, data):
    return _merge_vocab(ctx, "challenge", patch["from"], patch["into"])


def _reparent(ctx, patch, data) -> dict:
    store = ctx.store
    reg = store.registry("concept")
    e = next((x for x in reg if x["slug"] == patch["slug"]), None)
    slugs = {x["slug"] for x in reg}
    if e is None or any(p not in slugs for p in patch["parents"]):
        raise Obsolete("the concept or one of its new parents no longer exists")
    parents_of = {x["slug"]: set(x.get("parents") or []) for x in reg}
    parents_of[e["slug"]] = set(patch["parents"])
    seen, stack = set(), list(patch["parents"])
    while stack:
        s = stack.pop()
        if s == e["slug"]:
            raise KBError(f"reparenting {e['slug']} under {patch['parents']} would create a cycle")
        if s not in seen:
            seen.add(s)
            stack.extend(parents_of.get(s, ()))
    e["parents"] = list(patch["parents"])
    if e["parents"]:
        e.pop("root", None)
    store.save_registry("concept", reg)
    return {"slug": e["slug"], "parents": e["parents"]}


def _split_concept(ctx, patch, data) -> dict:
    store = ctx.store
    vocab = Vocabulary(store, ctx.kb.config)
    parent = vocab.entry("concept", patch["slug"])
    if parent is None:
        raise Obsolete(f"concept {patch['slug']!r} no longer exists")
    created = []
    moves: dict[str, list[tuple[str, str]]] = {}
    for child in patch["children"]:
        slug = vocab._create("concept", child["label"], [], child.get("definition") or "",
                             {"parents": [patch["slug"]], "related": []})
        created.append(slug)
        for pid in child.get("papers") or []:
            moves.setdefault(pid, []).append((slug, child["label"]))
    vocab.save()
    labels = Labels.from_store(store)
    for pid, targets in moves.items():
        if store.paper_rel(pid) is None:
            continue

        def mutate(fm, targets=targets):
            links = fm.get("concepts") or []
            base = next((c for c in links if c["slug"] == patch["slug"]), None)
            if base is None:
                return
            links = [c for c in links if c["slug"] != patch["slug"]]
            for slug, _ in targets:
                if not any(c["slug"] == slug for c in links):
                    links.append({**base, "slug": slug})
            fm["concepts"] = sorted(links, key=lambda c: c["slug"])
        try:
            update_paper(store, pid, mutate, labels)
        except Frozen:
            continue
    from .resolve import write_new_records
    write_new_records(store, vocab)
    return {"children": created}


def _challenge_status(ctx, patch, data) -> dict:
    store = ctx.store
    rel = f"challenges/{patch['slug']}.md"
    if not store.exists(rel):
        raise Obsolete(f"challenge {patch['slug']!r} no longer exists")
    from .markdown import join_doc, split_doc
    fm, body = split_doc(store.read(rel))
    fm.update({"status": patch["status"], "status_set_by": "human", "status_rationale": data["id"],
               "status_set_at": now_utc(), "reopened_candidate": False})
    store.write(rel, join_doc(fm, body))
    return {"slug": patch["slug"], "status": patch["status"]}


def _dedupe_papers(ctx, patch, data) -> dict:
    store = ctx.store
    if store.paper_rel(patch["keep"]) is None or store.paper_rel(patch["drop"]) is None:
        raise Obsolete("one of the two papers no longer exists")
    return merge_papers(store, patch["keep"], patch["drop"], ctx.labels())


def _promote_challenge(ctx, patch, data) -> dict:
    vocab = Vocabulary(ctx.store, ctx.kb.config)
    entry = vocab.pending["challenges"].get(patch["pending_key"])
    if entry is None:
        raise Obsolete(f"pending challenge {patch['pending_key']!r} no longer exists")
    about = [s for s in patch.get("about") or [] if vocab.entry("concept", s)]
    if not about:
        raise Obsolete("none of its scope concepts is in the registry any more")
    if not entry.get("definition"):
        entry["definition"] = patch.get("statement") or ""
    slug = vocab.promote_challenge(patch["pending_key"], entry, about)
    vocab.save()
    from .resolve import apply_backfill, write_new_records
    papers = sorted(vocab.backfill)
    apply_backfill(ctx.store, vocab, ctx.labels(), ctx.log)
    write_new_records(ctx.store, vocab)
    return {"slug": slug, "papers_linked": papers}


def _retire_pending(ctx, patch, data) -> dict:
    pending = ctx.store.pending()
    bucket = "concepts" if patch["kind"] == "concept" else "challenges"
    if patch["key"] not in pending[bucket]:
        raise Obsolete(f"pending {patch['kind']} {patch['key']!r} no longer exists")
    del pending[bucket][patch["key"]]
    ctx.store.save_pending(pending)
    return {"retired": patch["key"]}


def _reuse_card(ctx, patch, data) -> dict:
    from .reuse import apply_reuse_card
    return apply_reuse_card(ctx, patch, data)


def _map_concept(ctx, patch, data) -> dict:
    from .mappings import apply_map_concept
    return apply_map_concept(ctx, patch, data)


def _remap(ctx, patch, data) -> dict:
    from .mappings import apply_remap
    return apply_remap(ctx, patch, data)


def _contribute_paper(ctx, patch, data) -> dict:
    from .contributions import apply_contribute_paper
    return apply_contribute_paper(ctx, patch, data)


def _contribute_concept(ctx, patch, data) -> dict:
    from .contributions import apply_contribute_concept
    return apply_contribute_concept(ctx, patch, data)


APPLIERS = {
    "add-alias": _add_alias,
    "merge-concepts": _merge_concepts,
    "merge-challenges": _merge_challenges,
    "reparent": _reparent,
    "split-concept": _split_concept,
    "challenge-status": _challenge_status,
    "dedupe-papers": _dedupe_papers,
    "retire-pending": _retire_pending,
    "promote-challenge": _promote_challenge,
    "reuse-card": _reuse_card,
    "map-concept": _map_concept,
    "remap": _remap,
    "contribute-paper": _contribute_paper,
    "contribute-concept": _contribute_concept,
}
