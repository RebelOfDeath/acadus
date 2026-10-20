"""Contributions arriving at a knowledge base: a paper, a concept, or a
challenge that someone sends from their own knowledge base (`acadus-kb
contribute`, see contribute.py), filed as a `contribute-paper` or
`contribute-concept` proposal for a maintainer to approve or reject.

The payload comes from another person's machine, so nothing in it is
trusted. `sanitize` refuses a payload that carries personal state (a
`reading` block or one of its fields under any key at any depth, a key that
names notes, or text that looks like a `## Notes` section or a `reading:`
block), any field the format does not name, an id that is not an id, and
anything over the size caps. What is left is re-stripped with the same
helpers a contributor's side uses, so the record that lands here holds the
paper's metadata and its card, and team notes only when the person chose to
share their notes as team notes.

Approving goes through the writers the pipeline uses:

- a paper enters through intake, so an id or a title the knowledge base
  already has merges into that paper (ids and team notes are added; it is
  never a duplicate) and a likely duplicate becomes a `dedupe-papers`
  proposal;
- the card is the contributor's when it was made with this knowledge base's
  card prompt and schema. With the contributor's PDF here, its quotes are
  checked against this knowledge base's own text (the evidence check of a
  cache hit). Without text, the quotes are taken as sent and the record says
  so: `extraction.text_source = "contributed"` and `reused.trusted_quotes`
  on the card's stage record; the next sync fetches the text through the
  usual ladder and checks them then (and keeps or redoes the card if the
  text differs). A card made with another prompt is not used, and the paper
  is carded on the next sync, at the cost the proposal shows;
- concept and challenge candidates are resolved against this knowledge
  base's registry, and the validation gate runs over everything.

Approving never calls a model or the network. Each record that arrives by
contribution carries `contributed_by` and `contributed_at`.

An enabled extension can add kinds of contribution (`extensions.ContributionKind`).
Such a payload is `{format, kind, extension, body}`: a KB that does not enable the
extension refuses it, every payload passes the personal-state refusal and the size
caps above first, and then the extension's own `sanitize` checks `body`. The
extension files its own proposal kind, which only this path files; the server's
table, the statuses, and `acadus-kb contributions` treat it like a core kind."""
from __future__ import annotations

import copy
import hashlib
import json
import re
from pathlib import Path

from .kb import KBError, Lock, Store
from .proposals import file_proposal, open_proposals, resolved_proposals
from .util import now_utc, normalize_label

FORMAT = 1
MAX_PAYLOAD_BYTES = 1024 * 1024
MAX_TEXT = 20_000
MAX_NOTES = 100_000
MAX_LIST = 500
MAX_DEPTH = 8
PDF_MAX = 80 * 1024 * 1024
PAPER_FIELDS = ("source_ids", "title", "authors", "year", "venue", "url", "abstract")
SOURCE_KEYS = ("doi", "arxiv", "openalex", "s2", "url")
# Keys that hold personal state, wherever they appear in a payload. A payload with one is refused.
PERSONAL_KEYS = {"reading", "read_at", "priority", "added_at", "notes", "personal_notes", "my_notes", "overlay",
                 "focus", "focus_concepts"}
NOTES_MARK = re.compile(r"(?mi)^[ \t]{0,3}#{1,6}[ \t]*(?:my[ \t]+|personal[ \t]+)?notes[ \t]*$")
READING_MARK = re.compile(r"(?m)^[ \t]*(?:reading[ \t]*:[ \t]*(?:\{|$)|read_at[ \t]*:)")
# The widths of the server's `contributions.item` and `.title` columns: an extension's item id and title are
# refused above them, on every path, so a payload that fits in a folder cannot fail on the server.
ITEM_MAX = 200
TITLE_MAX = 1000
PAPER_ID = r"^[a-z0-9]+-[a-z0-9]{6}$"
SLUG = r"^[a-z0-9][a-z0-9-]{0,119}$"
KINDS = {"paper": "contribute-paper", "concept": "contribute-concept", "challenge": "contribute-concept"}


class ContributionError(KBError):
    """A payload that is refused. `status` is the HTTP status a server answers with."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def _str(n: int = MAX_TEXT, null: bool = False, pattern: str | None = None, min_length: int = 0) -> dict:
    s: dict = {"type": ["string", "null"] if null else "string", "maxLength": n}
    if pattern:
        s["pattern"] = pattern
    if min_length:
        s["minLength"] = min_length
    return s


def _links() -> dict:
    return {"type": "array", "maxItems": 20, "items": {
        "type": "object", "additionalProperties": False, "required": ["label", "upstream"],
        "properties": {"label": _str(300, min_length=1), "upstream": _str(120, null=True, pattern=SLUG)}}}


SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["format", "kind"],
    "properties": {
        "format": {"const": FORMAT},
        "kind": {"enum": list(KINDS)},
        "paper": {
            "type": "object", "additionalProperties": False,
            "required": ["paper_id", "fields", "card", "card_meta", "team_notes", "pdf"],
            "properties": {
                "paper_id": _str(200, pattern=PAPER_ID),
                "fields": {
                    "type": "object", "additionalProperties": False, "required": ["source_ids", "title", "authors"],
                    "properties": {
                        "source_ids": {"type": "object", "additionalProperties": False,
                                       "properties": {k: _str(2000 if k == "url" else 300) for k in SOURCE_KEYS}},
                        "title": _str(1000, min_length=1),
                        "authors": {"type": "array", "maxItems": 300, "items": _str(300)},
                        "year": {"type": ["integer", "null"], "minimum": 1000, "maximum": 3000},
                        "venue": _str(500, null=True),
                        "url": _str(2000, null=True),
                        "abstract": _str(MAX_TEXT, null=True),
                    }},
                "card": {"type": ["object", "null"]},
                "card_meta": {"oneOf": [{"type": "null"}, {
                    "type": "object", "additionalProperties": False, "required": ["text_hash", "version", "status"],
                    "properties": {"text_hash": _str(80, pattern=r"^sha256:[0-9a-f]{64}$"), "version": _str(200, min_length=1),
                                   "model": _str(200, null=True), "at": _str(40, null=True),
                                   "status": {"enum": ["full", "abstract-only"]}}}]},
                "team_notes": _str(MAX_NOTES, null=True),
                "pdf": {"oneOf": [{"type": "null"}, {
                    "type": "object", "additionalProperties": False, "required": ["sha256", "bytes"],
                    "properties": {"sha256": _str(64, pattern=r"^[0-9a-f]{64}$"),
                                   "bytes": {"type": "integer", "minimum": 1, "maximum": PDF_MAX}}}]},
            }},
        "entry": {
            "type": "object", "additionalProperties": False, "required": ["slug", "label", "aliases", "definition"],
            "properties": {"slug": _str(120, pattern=SLUG), "label": _str(300, min_length=1),
                           "aliases": {"type": "array", "maxItems": 50, "items": _str(300)},
                           "definition": _str(5000), "parents": _links(), "about": _links()}},
    },
}


EXT_SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["format", "kind", "extension", "body"],
    "properties": {"format": {"const": FORMAT}, "kind": _str(16, pattern=r"^[a-z][a-z0-9-]*$"),
                   "extension": _str(40, pattern=r"^[a-z][a-z0-9-]*$"), "body": {"type": "object"}}}


# Checking a payload ------------------------------------------------------------------------

def _walk(value, path: str, depth: int = 0):
    """(path, key or None, value) for every node, depth first."""
    if depth > MAX_DEPTH:
        raise ContributionError(f"the payload nests deeper than {MAX_DEPTH} levels at {path or 'the top'}")
    yield path, None, value
    if isinstance(value, dict):
        for k, v in value.items():
            yield path, str(k), v
            yield from _walk(v, f"{path}.{k}" if path else str(k), depth + 1)
    elif isinstance(value, list):
        if len(value) > MAX_LIST:
            raise ContributionError(f"{path} has more than {MAX_LIST} items", 413)
        for i, v in enumerate(value):
            yield from _walk(v, f"{path}[{i}]", depth + 1)


def personal_state_in(payload) -> str | None:
    """Where a payload carries personal state, or None. Checked before
    anything else, so the refusal names the problem precisely."""
    for path, key, value in _walk(payload, ""):
        if key is not None:
            if key.lower() in PERSONAL_KEYS:
                return f"`{key}` at {path or 'the top'}"
            continue
        if isinstance(value, str):
            if READING_MARK.search(value):
                return f"a reading block in the text of {path}"
            if not path.endswith("team_notes") and NOTES_MARK.search(value):
                return f"a notes section in the text of {path}"
    return None


def _card_schema(kb) -> dict:
    from .validate import with_packaged_additions
    if kb is not None:
        try:
            return with_packaged_additions(kb.load_schema("card"), "card")
        except (FileNotFoundError, ValueError, KBError):
            pass
    from .assets import asset_text
    return json.loads(asset_text("schema/card.schema.json"))


def _first_error(validator, data) -> str | None:
    errs = sorted(validator.iter_errors(data), key=lambda e: list(e.absolute_path))
    if not errs:
        return None
    e = errs[0]
    where = ".".join(map(str, e.absolute_path)) or "the top"
    return f"{e.message[:200]} at {where}"


def sanitize(payload, kb=None) -> dict:
    """The payload checked and re-stripped, or ContributionError."""
    import jsonschema
    from .personal import strip_personal_frontmatter
    if not isinstance(payload, dict):
        raise ContributionError("a contribution is a JSON object")
    try:
        size = len(json.dumps(payload, ensure_ascii=False).encode("utf-8"))
    except (TypeError, ValueError):
        raise ContributionError("the payload is not plain JSON")
    if size > MAX_PAYLOAD_BYTES:
        raise ContributionError(f"the payload is {size} bytes, above the {MAX_PAYLOAD_BYTES} byte cap", 413)
    for path, key, value in _walk(payload, ""):
        if key is None and isinstance(value, str) and len(value) > (MAX_NOTES if path.endswith("team_notes") else MAX_TEXT):
            raise ContributionError(f"{path} is longer than {MAX_NOTES if path.endswith('team_notes') else MAX_TEXT} characters", 413)
    found = personal_state_in(payload)
    if found:
        raise ContributionError(f"refused: the payload carries personal state ({found}); a contribution never holds "
                                "reading status or personal notes")
    if "extension" in payload:
        return _sanitize_extension(payload, kb)
    err = _first_error(jsonschema.Draft7Validator(SCHEMA), payload)
    if err:
        raise ContributionError(f"not a contribution: {err}")
    kind = payload["kind"]
    if kind == "paper" and "paper" not in payload or kind != "paper" and "entry" not in payload \
            or "paper" in payload and "entry" in payload:
        raise ContributionError("a paper contribution holds `paper`; a concept or challenge holds `entry`")
    clean = copy.deepcopy(payload)
    if kind == "paper":
        p = clean["paper"]
        if p["card"] is not None:
            err = _first_error(jsonschema.Draft7Validator(_card_schema(kb)), p["card"])
            if err:
                raise ContributionError(f"the card is not a PaperCard: {err}")
            if p["card_meta"] is None:
                raise ContributionError("a card needs card_meta (its text hash and card version)")
        f = strip_personal_frontmatter(p["fields"])
        f["source_ids"] = {k: v.strip() for k, v in f["source_ids"].items() if k in SOURCE_KEYS and v and v.strip()}
        p["fields"] = {k: f[k] for k in PAPER_FIELDS if k in f}
        if p["team_notes"] is not None and not p["team_notes"].strip():
            p["team_notes"] = None
    else:
        e = clean["entry"]
        links = "parents" if kind == "concept" else "about"
        other = "about" if kind == "concept" else "parents"
        if e.get(other):
            raise ContributionError(f"a {kind} carries {links}, not {other}")
        if not e.get(links):
            raise ContributionError(f"a {kind} needs at least one entry in {links}")
        e.pop(other, None)
    return clean


def _sanitize_extension(payload: dict, kb) -> dict:
    """An extension's payload after the core's own refusals: the envelope, then the extension's `sanitize` on the
    body, and only when this KB enables the extension."""
    import jsonschema
    from . import extensions
    err = _first_error(jsonschema.Draft7Validator(EXT_SCHEMA), payload)
    if err:
        raise ContributionError(f"not a contribution: {err}")
    name, kind = payload["extension"], payload["kind"]
    if kind in KINDS:
        raise ContributionError(f"{kind!r} is a core kind; it has no extension")
    found = extensions.contribution_kind(kb, kind, name) if kb is not None else None
    if found is None:
        raise ContributionError(f"this knowledge base does not take {kind} contributions: the {name} extension is not "
                                "enabled here")
    try:
        body = found[1].sanitize(copy.deepcopy(payload["body"]))
    except ContributionError:
        raise
    except KBError as e:
        raise ContributionError(f"not a {kind} contribution: {e}")
    ck = found[1]
    if len(str(ck.item(body))) > ITEM_MAX:
        raise ContributionError(f"the id of the {kind} is longer than {ITEM_MAX} characters")
    if len(str(ck.title(body))) > TITLE_MAX:
        raise ContributionError(f"the title of the {kind} is longer than {TITLE_MAX} characters")
    return {"format": FORMAT, "kind": kind, "extension": name, "body": body}


def digest(clean: dict, contributor: str) -> str:
    return hashlib.sha256(json.dumps({"c": contributor, "p": clean}, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


# Filing ------------------------------------------------------------------------------------

def patch_of(clean: dict, contributor: str) -> dict:
    """The proposal's patch: the checked payload and who sent it."""
    if "extension" in clean:
        return {"contributor": contributor, "extension": clean["extension"], "contribution": clean["kind"],
                "body": clean["body"]}
    if clean["kind"] == "paper":
        return {"contributor": contributor, **clean["paper"]}
    return {"contributor": contributor, "subject_type": clean["kind"], **clean["entry"]}


def payload_of(patch: dict) -> dict:
    """The payload a patch was made from (to check it again before applying)."""
    if "extension" in patch:
        return {"format": FORMAT, "kind": patch["contribution"], "extension": patch["extension"], "body": patch["body"]}
    body = {k: v for k, v in patch.items() if k != "contributor"}
    if "subject_type" in body:
        kind = body.pop("subject_type")
        return {"format": FORMAT, "kind": kind, "entry": body}
    return {"format": FORMAT, "kind": "paper", "paper": body}


def item_of(patch: dict) -> tuple[str, str]:
    """(kind, the id in the contributor's knowledge base)."""
    if "extension" in patch:
        ck = _installed(patch)
        return patch["contribution"], str(ck.item(patch["body"])) if ck else ""
    if "subject_type" in patch:
        return patch["subject_type"], patch["slug"]
    return "paper", patch["paper_id"]


def _installed(patch: dict):
    from . import extensions
    return extensions.installed_contribution(patch.get("extension"), patch.get("contribution"))


def known_kind(payload) -> str | None:
    """The kind a payload names when it is one this process knows (a core kind, or one an installed extension
    declares), else None: what an audit row may record without echoing arbitrary text."""
    if not isinstance(payload, dict):
        return None
    kind = payload.get("kind")
    if kind in KINDS:
        return kind
    if isinstance(kind, str) and isinstance(payload.get("extension"), str) \
            and _installed({"extension": payload["extension"], "contribution": kind}) is not None:
        return kind
    return None


def title_of(clean_or_patch: dict) -> str:
    """A short label for a contribution (a checked payload or a patch), for lists and the server's table."""
    if "extension" in clean_or_patch:
        ck = _installed(clean_or_patch) if "contribution" in clean_or_patch else \
            _installed({"extension": clean_or_patch["extension"], "contribution": clean_or_patch["kind"]})
        body = clean_or_patch["body"]
        return str(ck.title(body) if ck else "")[:300]
    if "kind" in clean_or_patch:
        return clean_or_patch["paper"]["fields"]["title"] if clean_or_patch["kind"] == "paper" else clean_or_patch["entry"]["label"]
    return clean_or_patch.get("fields", {}).get("title") or clean_or_patch.get("label")


def ours(p: dict) -> bool:
    from . import extensions
    return (p.get("kind") in ("contribute-paper", "contribute-concept") or p.get("kind") in extensions.contribution_proposal_kinds()) \
        and isinstance(p.get("patch"), dict)


def open_for(store, contributor: str, kind: str, item: str) -> dict | None:
    for p in open_proposals(store):
        if ours(p) and p["patch"].get("contributor") == contributor and item_of(p["patch"]) == (kind, item):
            return p
    return None


def existing_paper(kb, store, fields: dict) -> tuple[str | None, str | None]:
    """(paper id, how it matched) of a paper here that is the contributed
    one: the dedupe ladder intake merges on (a work id, then title, first
    author, and year)."""
    from .intake import DedupeIndex
    ids = {k: v for k, v in (fields.get("source_ids") or {}).items() if k != "url"}
    return DedupeIndex(store).match(ids, fields.get("title"), fields.get("authors") or [], fields.get("year"))


def existing_entry(store, kb, kind: str, label: str, aliases=()) -> str | None:
    from .resolve import Vocabulary
    vocab = Vocabulary(store, kb.config)
    for term in (label, *aliases):
        slug = vocab.index[kind].get(normalize_label(term))
        if slug:
            return slug
    return None


def _no_op(reason: str, **extra) -> dict:
    return {"status": "no-op", "reason": reason, **extra}


def file_contribution(kb, store, clean: dict, contributor: str, pdf_path: Path | None = None) -> dict:
    """Files a checked payload as a proposal in `store` (the caller holds the
    lock and commits). {"status": "success", "proposal": id} or a no-op with
    the reason: the same item is already open from this person, a rejected
    contribution came again unchanged, or there is nothing to add."""
    kind = clean["kind"]
    patch = patch_of(clean, contributor)
    item = item_of(patch)[1]
    held = open_for(store, contributor, kind, item)
    if held:
        return _no_op(f"your contribution of {item} is already waiting for review", proposal=held["id"], state="open")
    if "extension" in clean:
        return _file_extension(kb, store, clean, patch, contributor)
    pkind = KINDS[kind]
    if kind == "paper":
        summary, rationale, evidence, extra = _paper_texts(kb, store, patch, pdf_path)
        if extra.get("nothing_to_add"):
            return _no_op(f"this knowledge base already has the paper as {extra['existing']}, with every id it sent and "
                          "no team notes to add", existing=extra["existing"], state="present")
    else:
        found = existing_entry(store, kb, kind, patch["label"], patch.get("aliases") or [])
        if found:
            return _no_op(f"this knowledge base already has the {kind} {patch['label']!r} as {found}; map yours to it "
                          "with `acadus-kb mappings suggest`", existing=found, state="present")
        summary, rationale, evidence = _entry_texts(kb, store, patch)
    prop = file_proposal(store, pkind, summary, rationale, evidence, patch, created_by=contributor)
    if (prop.get("decision") or {}).get("outcome") == "rejected":
        return _no_op(f"the same contribution was rejected on {prop['decision']['at'][:10]}; it is not filed again "
                      "unchanged", proposal=prop["id"], state="rejected")
    return {"status": "success", "proposal": prop["id"], "kind": pkind, "state": "open"}


def _file_extension(kb, store, clean: dict, patch: dict, contributor: str) -> dict:
    from . import extensions
    found = extensions.contribution_kind(kb, clean["kind"], clean["extension"])
    if found is None:
        raise ContributionError(f"this knowledge base does not take {clean['kind']} contributions: the "
                                f"{clean['extension']} extension is not enabled here")
    prop = found[1].file(kb, store, patch, contributor)
    if prop.get("status") == "no-op":
        return prop
    if (prop.get("decision") or {}).get("outcome") == "rejected":
        return _no_op(f"the same contribution was rejected on {prop['decision']['at'][:10]}; it is not filed again "
                      "unchanged", proposal=prop["id"], state="rejected")
    return {"status": "success", "proposal": prop["id"], "kind": found[1].kind, "state": "open"}


def _stash_pdf(kb, patch: dict, pdf_path: Path | None) -> None:
    pdf = patch.get("pdf")
    if pdf is None:
        if pdf_path is not None:
            raise ContributionError("a PDF came without its entry in the payload (paper.pdf)")
        return
    if pdf_path is None or not Path(pdf_path).is_file():
        raise ContributionError("the payload names a PDF that did not arrive")
    data = Path(pdf_path).read_bytes()
    if len(data) != pdf["bytes"] or hashlib.sha256(data).hexdigest() != pdf["sha256"]:
        raise ContributionError("the PDF does not match the size and hash in the payload")
    if not data.startswith(b"%PDF-"):
        raise ContributionError("the file sent as the PDF is not a PDF")
    dest = kb.pdf_cache / f"{pdf['sha256']}.pdf"
    if not dest.exists():
        dest.parent.mkdir(parents=True, exist_ok=True)
        tmp = dest.with_suffix(".tmp")
        tmp.write_bytes(data)
        tmp.replace(dest)


def _paper_texts(kb, store, patch: dict, pdf_path) -> tuple[str, str, list, dict]:
    f = patch["fields"]
    who = patch["contributor"]
    have, how = existing_paper(kb, store, f)
    if have:
        fm, _ = store.doc(store.paper_rel(have))
        old = fm.get("source_ids") or {}
        new_ids = sorted(k for k, v in f["source_ids"].items() if v and not old.get(k))
        if not new_ids and not patch["team_notes"]:
            return "", "", [], {"nothing_to_add": True, "existing": have}
    _stash_pdf(kb, patch, pdf_path)
    title = f["title"]
    if have:
        adds = [f"the ids {', '.join(new_ids)}" if new_ids else None, "team notes" if patch["team_notes"] else None]
        summary = f"{who} sends {title!r}, which is already here as {have}"
        rationale = (f"This knowledge base already has the paper as {have} (same {how}). Approving adds "
                     f"{' and '.join(a for a in adds if a)} to it; it does not create a second record.")
        # No evidence item names it: the paper could be deleted before the decision (approving then adds a new one).
        return summary, rationale, [], {"existing": have}
    pv = paper_preview(kb, store, patch)
    summary = f"{who} contributes {title!r}"
    rationale = (f"{who} sends this paper from their own knowledge base. {pv['card_text']} "
                 + ("They shared their notes as team notes. " if patch["team_notes"] else "")
                 + "Approving adds the paper through intake and the validation gate; rejecting leaves this knowledge "
                 "base unchanged.")
    return summary, rationale, [], {}


def _entry_texts(kb, store, patch: dict) -> tuple[str, str, list]:
    kind, who = patch["subject_type"], patch["contributor"]
    links = "parents" if kind == "concept" else "about"
    resolved = resolve_links(kb, store, patch)
    known = [s for _, s in resolved if s]
    summary = f"{who} contributes the {kind} {patch['label']!r}"
    rationale = (f"{who} sends the {kind} {patch['label']!r} from their own knowledge base. "
                 + (f"Its {links} here: {', '.join(known)}. " if known else
                    f"None of its {links} ({', '.join(lbl for lbl, _ in resolved)}) is in this knowledge base yet; "
                    "approving needs one chosen. ")
                 + "Approving adds it to the registry with their definition; their next pull records the mapping.")
    return summary, rationale, []


def resolve_links(kb, store, patch: dict, extra: str | None = None) -> list[tuple[str, str | None]]:
    """(label, slug here or None) for each parent of a contributed concept
    (or each scope concept of a challenge): the upstream slug the
    contributor's mappings named when it exists here, else a label or alias
    match in this registry."""
    from .resolve import Vocabulary
    vocab = Vocabulary(store, kb.config)
    links = patch.get("parents") if patch["subject_type"] == "concept" else patch.get("about")
    out = []
    for link in links or []:
        slug = link.get("upstream")
        if not slug or vocab.entry("concept", slug) is None:
            slug = vocab.index["concept"].get(normalize_label(link["label"]))
        out.append((link["label"], slug))
    if extra:
        out.append((extra, extra if vocab.entry("concept", extra) else None))
    return out


# What approving would do -------------------------------------------------------------------

def card_plan(kb, store, patch: dict) -> dict:
    """{"action", "reason", "estimate_usd"}: what approving does about the
    paper's card. Actions: `reuse` (checked against the contributed PDF's
    text), `contributed` (quotes taken as sent), `pay` (this knowledge base
    cards it on the next sync), `keep` (the paper is already here)."""
    from .heal import card_estimate
    from .llm import version_is_current
    meta, card = patch.get("card_meta"), patch.get("card")
    est = card_estimate(kb)
    if card is None or meta is None:
        return {"action": "pay", "reason": "the contribution has no card", "estimate_usd": est}
    if not version_is_current(kb, "card", {"version": meta["version"], "model": meta.get("model")}):
        return {"action": "pay", "estimate_usd": est,
                "reason": "the card was made with another card prompt or schema than this knowledge base uses"}
    if patch.get("pdf"):
        return {"action": "reuse", "estimate_usd": 0.0, "saving_usd": est,
                "reason": "its quotes are checked against the text of the contributed PDF; the card is reused when they are found"}
    return {"action": "contributed", "estimate_usd": 0.0, "saving_usd": est,
            "reason": "this knowledge base has no text of its own yet, so the quotes are taken as sent and marked "
                      "contributed; the next sync fetches the text and checks them"}


def paper_preview(kb, store, patch: dict) -> dict:
    have, how = existing_paper(kb, store, patch["fields"])
    if have:
        return {"existing": have, "matched_by": how, "card": {"action": "keep", "estimate_usd": 0.0,
                                                               "reason": f"{have} keeps its own card"},
                "card_text": f"The paper is already here as {have}; it keeps its card."}
    c = card_plan(kb, store, patch)
    model = (patch.get("card_meta") or {}).get("model")
    if c["action"] == "pay":
        text = f"Its card cannot be reused ({c['reason']}): the next sync cards it, about ${c['estimate_usd']:.2f}."
    elif c["action"] == "reuse":
        text = f"Its card ({model or 'model unknown'}) is reused after the quote check against the contributed PDF, at no cost."
    else:
        text = (f"Its card ({model or 'model unknown'}) is reused with the contributor's quotes, marked as contributed, "
                "at no cost; this knowledge base checks them when it fetches the text.")
    return {"existing": None, "card": c, "card_text": text}


def preview(kb, proposal: dict) -> dict:
    """What the Review page shows next to a contribution."""
    store = Store(kb)
    patch = proposal["patch"]
    kind, item = item_of(patch)
    out: dict = {"contributor": patch.get("contributor"), "kind": kind, "item": item}
    if kind == "paper":
        out.update({k: v for k, v in paper_preview(kb, store, patch).items() if k != "card_text"})
        card = patch.get("card") or {}
        out["claims"] = [{"text": c.get("text"), "evidence": c.get("evidence"), "location": c.get("location")}
                         for c in card.get("claims") or []][:8]
        out["concepts"] = [c.get("label") for c in card.get("concept_candidates") or []]
        out["challenges"] = [c.get("label") for c in card.get("challenge_candidates") or []]
        out["model"] = (patch.get("card_meta") or {}).get("model")
        out["has_pdf"] = bool(patch.get("pdf"))
        out["team_notes"] = patch.get("team_notes")
    else:
        out["links"] = [{"label": lbl, "slug": s} for lbl, s in resolve_links(kb, store, patch)]
        out["existing"] = existing_entry(store, kb, kind, patch["label"], patch.get("aliases") or [])
    return out


# Receiving ---------------------------------------------------------------------------------

def receive(kb, payload, contributor: str, pdf_path: Path | None = None) -> dict:
    """Checks a payload and files it in `kb` under its lock: the path a local
    folder upstream takes (the server files from its queue with the same
    `file_contribution`)."""
    from .personal import user_email
    from .validate import Validator
    who = user_email(contributor)
    if not who:
        raise ContributionError("a contribution needs the contributor's email")
    clean = sanitize(payload, kb)
    with Lock(kb, "contribution"):
        store = Store(kb)
        res = file_contribution(kb, store, clean, who, pdf_path)
        done = store.commit(Validator(kb))
        if done["status"] != "success":
            raise KBError("the contribution did not pass this knowledge base's validation gate: "
                          + "; ".join(done["errors"][:3]))
    return res


def mine(store, contributor: str) -> list[dict]:
    """The contributions of one person in this knowledge base, open and
    decided, oldest first."""
    rows = []
    for p in open_proposals(store) + resolved_proposals(store):
        if not ours(p) or p["patch"].get("contributor") != contributor:
            continue
        kind, item = item_of(p["patch"])
        d = p.get("decision") or {}
        rows.append({"proposal": p["id"], "kind": kind, "item": item, "title": title_of(p["patch"]), "status": d.get("outcome") or "open", "sent_at": p["created_at"],
                     "decided_at": d.get("at"), "note": d.get("note"), "result": result_of(d.get("applied") or {})})
    return sorted(rows, key=lambda r: r["sent_at"])


def result_of(applied: dict) -> dict:
    """The part of an applied decision a contributor sees: where it went."""
    return {k: applied[k] for k in ("paper_id", "slug", "subject_type", "merged_into", "idea", "version") if applied.get(k)}


# Applying ----------------------------------------------------------------------------------

def _checked(ctx, patch: dict) -> tuple[dict, str]:
    """The patch checked again (a proposal file can be edited by hand), and
    the contributor."""
    from .apply import Obsolete
    from .personal import user_email
    try:
        clean = sanitize(payload_of(patch), ctx.kb)
    except ContributionError as e:
        raise Obsolete(f"the contribution no longer passes the checks: {e}")
    who = user_email(patch.get("contributor"))
    if not who:
        raise Obsolete("the contribution names no contributor")
    return clean, who


def trusted_card(card: dict) -> dict:
    """A contributed card when this knowledge base has no text to check it
    against: the structure rules of the card stage (sentinels, caps, an item
    needs a quote), with the quotes taken as sent. Raises CardRejected."""
    from .card import MAX_CLAIMS, MAX_CONTRIBUTIONS, CardRejected
    from .render import LIMITATIONS_SENTINEL, METHOD_SENTINEL
    from .validate import NONE_STATED_RE, is_valid_limitations
    quoted = lambda x: bool((x.get("evidence") or "").strip())  # noqa: E731
    clean = copy.deepcopy(card)
    clean["claims"] = [c for c in card.get("claims") or [] if quoted(c)][:MAX_CLAIMS]
    clean["concept_candidates"] = [c if c.get("parents") or not c.get("definition") else {**c, "definition": None}
                                   for c in card.get("concept_candidates") or [] if (c.get("label") or "").strip() and quoted(c)]
    clean["challenge_candidates"] = [c if c.get("about") or not c.get("statement") else {**c, "statement": None}
                                     for c in card.get("challenge_candidates") or [] if (c.get("label") or "").strip() and quoted(c)]
    clean["related_work_mentions"] = [m for m in card.get("related_work_mentions") or [] if quoted(m)]
    clean["contributions"] = [c.strip() for c in card.get("contributions") or [] if c.strip()][:MAX_CONTRIBUTIONS]
    lim = (card.get("limitations") or "").strip()
    if lim != LIMITATIONS_SENTINEL and NONE_STATED_RE.search(lim) and len(lim) < 120:
        lim = LIMITATIONS_SENTINEL
    if not is_valid_limitations(lim):
        raise CardRejected("limitations is neither the sentinel nor a sourced statement", [])
    clean["limitations"] = lim
    method = (card.get("method") or "").strip()
    clean["method"] = method if method and not re.match(r"^(not enough|insufficient|cannot be determined|unclear)",
                                                          method, re.IGNORECASE) else METHOD_SENTINEL
    clean["affiliations"] = list(dict.fromkeys(a.strip() for a in card.get("affiliations") or [] if a and a.strip()))
    return clean


def _append_notes(ctx, pid: str, notes: str, who: str, at: str) -> None:
    from .records import update_paper
    from .render import split_paper_body
    store = ctx.store
    fm, body = store.doc(store.paper_rel(pid))
    old = (split_paper_body(body).get("Notes") or "").strip()
    block = f"From {who} ({at[:10]}):\n\n{notes.strip()}"
    text = f"{old}\n\n{block}" if old else notes.strip()
    update_paper(store, pid, lambda f: None, ctx.labels(), machine=False, prose={"Notes": "\n" + text + "\n"})


def apply_contribute_paper(ctx, patch: dict, data: dict) -> dict:
    from .apply import Obsolete
    from .intake import intake
    from .records import update_paper
    from .sources import Candidate
    clean, who = _checked(ctx, patch)
    paper = clean["paper"]
    kb, store = ctx.kb, ctx.store
    f = paper["fields"]
    cand = Candidate(source="contribution", origin=f"contribution:{data['id']}", title=f["title"],
                     authors=list(f.get("authors") or []), year=f.get("year"), venue=f.get("venue"),
                     abstract=f.get("abstract"), url=f.get("url"), source_ids=dict(f["source_ids"]))
    if paper["pdf"]:
        local = kb.pdf_cache / f"{paper['pdf']['sha256']}.pdf"
        if not local.is_file():
            raise KBError("the contributed PDF is not in .acadus-kb/cache/pdf/ any more; reject this proposal and "
                          "ask for the contribution again")
        cand.pdf_path = local
    res = intake(kb, store, [cand], ctx.net, ctx.log)
    if res["skipped"]:
        raise Obsolete(res["skipped"][0]["reason"])
    if res["merged"]:
        pid = res["merged"][0]["paper_id"]
        if paper["team_notes"]:
            _append_notes(ctx, pid, paper["team_notes"], who, data["created_at"])
        return {"paper_id": pid, "merged_into": pid, "by": res["merged"][0]["by"], "team_notes": bool(paper["team_notes"])}
    pid = res["new"][0]
    update_paper(store, pid, lambda fm: fm.update(contributed_by=who, contributed_at=data["created_at"]), ctx.labels())
    if paper["team_notes"]:
        update_paper(store, pid, lambda fm: None, ctx.labels(), machine=False,
                     prose={"Notes": "\n" + paper["team_notes"].strip() + "\n"})
    out = _card_for(ctx, pid, paper, who)
    pid = out.pop("paper_id", pid)
    return {"paper_id": pid, **out, "dedupe_proposals": res["proposals"], "team_notes": bool(paper["team_notes"])}


def _card_for(ctx, pid: str, paper: dict, who: str) -> dict:
    from . import reuse as R
    from .acquire import acquire_paper
    from .card import CardRejected, check_card, paper_text
    from .heal import card_estimate
    from .records import update_paper
    from .resolve import Vocabulary
    from .stages import apply_card
    kb, store = ctx.kb, ctx.store
    plan = card_plan(kb, store, paper)
    if plan["action"] == "pay":
        return {"card": "pending", "reason": plan["reason"], "estimate_usd": plan["estimate_usd"]}
    meta = paper["card_meta"]
    est = card_estimate(kb)
    reuse = {"kind": "contributed", "from": who, "saving_usd": est, "model": meta.get("model"), "run": ctx.log.path.stem}
    vocab = Vocabulary(store, kb.config)
    if plan["action"] == "reuse":
        acquire_paper(kb, store, pid, ctx.net, ctx.labels())
        fm, _ = store.doc(store.paper_rel(pid))
        text, page_map = paper_text(kb, fm)
        if text is None or (fm.get("extraction") or {}).get("status") != "full":
            return {"card": "pending", "reason": "the contributed PDF gave no full text", "estimate_usd": est}
        own = fm["extraction"]["text_hash"]
        cached = ctx.cache.lookup_exact(own) if own != meta["text_hash"] else None
        if cached is not None:
            # The paper cache holds a card for exactly this text: it is the better match.
            card, reuse["from"], reuse["key"] = copy.deepcopy(cached["card"]), cached.get("producer") or who, cached["key"]
            reuse["model"] = cached.get("model")
        else:
            card = copy.deepcopy(paper["card"])
            if own != meta["text_hash"]:
                R.refresh_locations(card, text, page_map)
        try:
            clean, rejected, total = check_card(kb, card, text, page_map)
        except CardRejected as e:
            return {"card": "pending", "reason": f"the card failed the checks against this text: {e}", "estimate_usd": est}
        failed = [r for r in rejected if r.get("ratio") is not None]
        if total and len(failed) / total > float(kb.config.get("card.max_rejected_fraction") or 0.4):
            return {"card": "pending", "estimate_usd": est,
                    "reason": f"{len(failed)} of {total} quotes are not in the text of the contributed PDF"}
        for r in rejected:
            ctx.log.rejected({"paper_id": pid, "card_rejected": False, "reused": True, **r})
        reuse["quotes_checked"] = total
        pid = apply_card(ctx, vocab, pid, clean, reuse=reuse)
        R.record_reuse(ctx, pid, reuse)
        return {"paper_id": pid, "card": "reused", "quotes_checked": total, "dropped_items": len(failed), "saving_usd": est}
    try:
        clean = trusted_card(paper["card"])
    except CardRejected as e:
        return {"card": "pending", "reason": str(e), "estimate_usd": est}

    def mark(fm):
        ex = fm.setdefault("extraction", {})
        ex.update(status=meta["status"], text_source="contributed", text_hash=meta["text_hash"])
    update_paper(store, pid, mark, ctx.labels())
    reuse["trusted_quotes"] = True
    pid = apply_card(ctx, vocab, pid, clean, reuse=reuse)
    R.record_reuse(ctx, pid, reuse)
    return {"paper_id": pid, "card": "contributed", "trusted_quotes": True, "saving_usd": est}


def apply_contribute_concept(ctx, patch: dict, data: dict) -> dict:
    from .markdown import join_doc, split_doc
    from .mappings import approver
    from .resolve import Vocabulary, write_new_records
    clean, who = _checked(ctx, patch)
    kb, store = ctx.kb, ctx.store
    kind = clean["kind"]
    e = clean["entry"]
    found = existing_entry(store, kb, kind, e["label"], e.get("aliases") or [])
    if found:
        return {"slug": found, "subject_type": kind, "subject": e["slug"], "already_present": True}
    choice = getattr(ctx, "choice", None) or {}
    target = choice.get("target")
    vocab = Vocabulary(store, kb.config)
    if target and vocab.entry("concept", target) is None:
        raise KBError(f"there is no concept {target!r} here to use as a {'parent' if kind == 'concept' else 'scope'}")
    links = [s for _, s in resolve_links(kb, store, {"subject_type": kind, **e}, extra=target) if s]
    links = list(dict.fromkeys(links))
    if not links:
        what = "parents" if kind == "concept" else "scope concepts"
        raise KBError(f"none of the {what} of {e['label']!r} is in this knowledge base; approve with a {what[:-1]} of "
                      "yours: `acadus-kb proposals approve ID --target SLUG` (in the web UI, pick one)")
    structure = {"parents": links, "related": []} if kind == "concept" else {"about": links}
    slug = vocab._create(kind, e["label"], list(e.get("aliases") or []), e["definition"], structure)
    vocab.save()
    write_new_records(store, vocab)
    rel = f"{'concepts' if kind == 'concept' else 'challenges'}/{slug}.md"
    fm, body = split_doc(store.read(rel))
    fm.update(contributed_by=who, contributed_at=data["created_at"])
    store.write(rel, join_doc(fm, body))
    return {"slug": slug, "subject_type": kind, "subject": e["slug"], ("parents" if kind == "concept" else "about"): links,
            "approved_by": approver(kb, ctx.user), "at": now_utc()}
