"""The deterministic writers. Every change to a record file goes through
here, and each writer owns a fixed set of fields and sections."""
from __future__ import annotations

from .markdown import get_block, join_doc, split_doc
from .model import Snapshot, challenge_derived, challenge_input_hash, concept_derived, concept_input_hash
from .render import (
    Labels, challenge_timeline_table, concept_challenges_table,
    concept_evidence_table, new_challenge_body, new_concept_body, refresh_blocks, render_paper, split_paper_body,
    with_banner,
)
from .util import today

SCHEMA_VERSION = 2

PAPER_KEY_ORDER = [
    "schema_version", "paper_id", "source_ids", "title", "authors", "affiliations", "year", "venue", "url",
    "abstract", "tags", "added_at", "reading", "contributed_by", "contributed_at", "concepts", "challenges", "claims", "related_work", "mentions", "claim_links",
    "cites", "cited_by_count_external", "delta", "extraction", "human_reviewed",
]


def order_paper_fm(fm: dict) -> dict:
    out = {k: fm[k] for k in PAPER_KEY_ORDER if k in fm}
    out.update({k: v for k, v in fm.items() if k not in out})
    return out


class Frozen(Exception):
    """Raised when a machine writer would touch a human_reviewed record."""


def put_paper(store, fm: dict, labels: Labels, prose: dict | None = None) -> bool:
    fm = order_paper_fm(fm)
    rel = store.paper_rel(fm["paper_id"]) or store.kb.paper_rel(fm["paper_id"], fm.get("year"))
    existing = store.read(rel)
    sections = split_paper_body(split_doc(existing)[1]) if existing else {}
    if prose:
        sections.update(prose)
    return store.write(rel, render_paper(fm, sections, labels))


def update_paper(store, paper_id: str, mutate, labels: Labels, machine: bool = True, prose: dict | None = None) -> bool:
    """Loads a paper, applies mutate(fm) in place, and re-renders. Machine
    writers may not touch a human_reviewed record; `mark` passes machine=False."""
    rel = store.paper_rel(paper_id)
    if rel is None:
        raise KeyError(paper_id)
    fm, _ = store.doc(rel)
    if machine and fm.get("human_reviewed"):
        raise Frozen(paper_id)
    mutate(fm)
    return put_paper(store, fm, labels, prose)


def concept_fm(entry: dict, derived: dict, existing: dict | None) -> dict:
    existing = existing or {}
    fm = {"schema_version": SCHEMA_VERSION, "slug": entry["slug"], "label": entry["label"],
          "aliases": list(entry.get("aliases") or []), "parents": list(entry.get("parents") or []),
          "related": list(entry.get("related") or [])}
    if entry.get("root"):
        fm["root"] = True
    fm.update({
        "paper_count": derived["paper_count"],
        "first_seen": existing.get("first_seen") or entry.get("first_seen") or today(),
        "last_touched": derived["last_touched"],
        "synthesis": existing.get("synthesis"),
        "human_reviewed": bool(existing.get("human_reviewed", False)),
    })
    return _attribution(fm, existing)


ATTRIBUTION = ("contributed_by", "contributed_at")


def _attribution(fm: dict, existing: dict) -> dict:
    """A concept or challenge that arrived by contribution keeps who sent it
    and when (written once, when the proposal is approved)."""
    fm.update({k: existing[k] for k in ATTRIBUTION if existing.get(k)})
    return fm


def challenge_fm(entry: dict, derived: dict, existing: dict | None) -> dict:
    existing = existing or {}
    return {
        "schema_version": SCHEMA_VERSION, "slug": entry["slug"], "label": entry["label"],
        "aliases": list(entry.get("aliases") or []), "about": list(entry.get("about") or []),
        "status": derived["status"], "status_set_by": derived["status_set_by"],
        "status_rationale": existing.get("status_rationale") if derived["status_set_by"] == "human" else None,
        "status_set_at": existing.get("status_set_at") if derived["status_set_by"] == "human" else None,
        "reopened_candidate": derived["reopened_candidate"],
        "raised_by_count": derived["raised_by_count"], "addressed_by_count": derived["addressed_by_count"],
        "first_raised": derived["first_raised"], "last_movement": derived["last_movement"],
        "synthesis": existing.get("synthesis"),
        "human_reviewed": bool(existing.get("human_reviewed", False)),
    } | {k: existing[k] for k in ATTRIBUTION if existing.get(k)}


def _challenge_rows_for_concept(snap: Snapshot, slug: str) -> list[dict]:
    rows = []
    for ch_slug, entry in snap.challenges.items():
        if slug not in (entry.get("about") or []):
            continue
        rel = f"challenges/{ch_slug}.md"
        existing = snap.store.doc(rel)[0] if snap.store.exists(rel) else None
        d = challenge_derived(snap, ch_slug, existing)
        rows.append({"slug": ch_slug, "label": entry["label"], **d})
    return rows


def concept_text(snap: Snapshot, slug: str, existing_text: str | None, definition: str = "") -> str:
    entry = snap.concepts[slug]
    if existing_text:
        old_fm, body = split_doc(existing_text)
    else:
        old_fm, body = None, new_concept_body(slug, definition or entry.get("definition", ""))
    fm = concept_fm(entry, concept_derived(snap, slug), old_fm)
    text = join_doc(fm, body)
    current_hash = concept_input_hash(snap, slug)
    synth = get_block(text, "synthesis") or ""
    return refresh_blocks(text, {
        "synthesis": with_banner(synth, fm.get("synthesis"), current_hash, fm["paper_count"]),
        "challenges": concept_challenges_table(_challenge_rows_for_concept(snap, slug)),
        "evidence": concept_evidence_table(snap.concept_rows(slug)),
    })


def challenge_text(snap: Snapshot, slug: str, existing_text: str | None, statement: str = "") -> str:
    entry = snap.challenges[slug]
    if existing_text:
        old_fm, body = split_doc(existing_text)
    else:
        old_fm, body = None, new_challenge_body(slug, statement or entry.get("definition", ""))
    derived = challenge_derived(snap, slug, old_fm)
    fm = challenge_fm(entry, derived, old_fm)
    text = join_doc(fm, body)
    rows = snap.challenge_rows(slug)
    synth = get_block(text, "synthesis") or ""
    return refresh_blocks(text, {
        "synthesis": with_banner(synth, fm.get("synthesis"), challenge_input_hash(snap, slug), len({r["paper_id"] for r in rows})),
        "timeline": challenge_timeline_table(rows),
    })


def refresh_concept(store, snap: Snapshot, slug: str, definition: str = "") -> bool:
    rel = f"concepts/{slug}.md"
    existing = store.read(rel)
    if existing and split_doc(existing)[0].get("human_reviewed"):
        return False
    return store.write(rel, concept_text(snap, slug, existing, definition))


def refresh_challenge(store, snap: Snapshot, slug: str, statement: str = "") -> bool:
    rel = f"challenges/{slug}.md"
    existing = store.read(rel)
    if existing and split_doc(existing)[0].get("human_reviewed"):
        return False
    return store.write(rel, challenge_text(snap, slug, existing, statement))


def refresh_vocabulary(store) -> dict[str, list[str]]:
    """Regenerates every concept and challenge file's frontmatter counts and
    GENERATED blocks from the current paper set. Idempotent."""
    snap = Snapshot(store)
    changed = {"concepts": [], "challenges": []}
    for slug in sorted(snap.concepts):
        if refresh_concept(store, snap, slug):
            changed["concepts"].append(slug)
    for slug in sorted(snap.challenges):
        if refresh_challenge(store, snap, slug):
            changed["challenges"].append(slug)
    return changed


def write_stub(store, kind: str, slug: str, label: str, into: str, into_label: str) -> bool:
    """The unlisted redirect stub `resolve_concepts.py merge` leaves behind."""
    from .render import stub_body
    folder = "concepts" if kind == "concept" else "challenges"
    fm = {"schema_version": SCHEMA_VERSION, "slug": slug, "label": label, "human_reviewed": False,
          "stub": True, "redirect_to": into, "unlisted": True}
    if kind == "challenge":
        fm |= {"status": "retired", "status_set_by": "computed"}
    return store.write(f"{folder}/{slug}.md", join_doc(fm, stub_body(kind, into, into_label)))
