"""Grounding: checking that an idea's evidence is text its target holds.

A grounding entry names a claim, paper, concept, or challenge in a layer
(`local` or an upstream) and a quote. The check is containment: after the
core's text normalization (`util.normalize_for_match`: whitespace, case,
quotes, dashes, ligatures) the quote must occur inside one of the target's
texts, each tried on its own and never joined with the others. A quote needs
at least 4 words and 20 characters, so a word or a stock phrase cannot pass.
There is no fuzzy ratio: a reworded quote does not hold.

Two moments, two rules. When an entry is added or changed, a missing target
or a quote that is not there is an error (the validator, the commands, and
the appliers use `Grounder.check`). Later the target can change under it: a
re-card drops a claim, a pull brings a different upstream. That is never an
error; `stale` reports it on read and the entry stays as it was written. A
read never raises for a layer: one that is not configured, not pulled, or not
available to the user makes the entry `verified: false` with a reason, and
only writes refuse an unconfigured upstream."""
from __future__ import annotations

from dataclasses import dataclass

from acadus_kb import upstreams
from acadus_kb.ids import parse_claim_id
from acadus_kb.kb import KBError, Store
from acadus_kb.markdown import split_doc, split_sections
from acadus_kb.render import CHALLENGE_SECTIONS, CONCEPT_SECTIONS, split_paper_body
from acadus_kb.util import normalize_for_match

from .model import LOCAL

MIN_WORDS, MIN_CHARS = 4, 20
OK, MISSING, MISMATCH, UNAVAILABLE = "ok", "missing", "mismatch", "unavailable"


@dataclass
class Target:
    kind: str
    id: str
    label: str
    texts: list[str]


@dataclass
class Result:
    status: str                  # ok, missing, mismatch, or unavailable (the layer cannot be read now)
    message: str = ""
    kind: str | None = None
    label: str | None = None
    ratio: float | None = None


def _paper_target(store, rel: str, pid: str) -> Target:
    fm, body = store.doc(rel)
    texts = []
    for c in fm.get("claims") or []:
        if not c.get("superseded"):
            texts += [c.get("text"), c.get("evidence")]
    for key in ("concepts", "challenges"):
        texts += [c.get("evidence") for c in fm.get(key) or []]
    texts.append(split_paper_body(body).get("Summary"))
    return Target("paper", pid, fm.get("title") or pid, [t for t in texts if t])


def _claim_target(store, claim: tuple[str, int], cid: str) -> Target | None:
    rel = store.paper_rel(claim[0])
    if rel is None:
        return None
    fm, _ = store.doc(rel)
    c = next((c for c in fm.get("claims") or [] if c.get("id") == cid and not c.get("superseded")), None)
    if c is None:
        return None
    return Target("claim", cid, c.get("text") or cid, [t for t in (c.get("text"), c.get("evidence")) if t])


def quote_problem(quote) -> str | None:
    """Why a quote is too short to be evidence, or None."""
    q = normalize_for_match(quote if isinstance(quote, str) else "")
    if len(q) < MIN_CHARS or len(q.split()) < MIN_WORDS:
        return f"evidence must be a quote of at least {MIN_WORDS} words and {MIN_CHARS} characters"
    return None


def holds(quote: str, texts: list[str]) -> bool:
    """True when the normalized quote occurs inside one of the normalized texts."""
    q = normalize_for_match(quote)
    return not quote_problem(quote) and any(q in normalize_for_match(t) for t in texts)


def _vocab_target(store, kind: str, slug: str) -> Target | None:
    rel = f"{kind}s/{slug}.md"
    text = store.read(rel)
    if text is None:
        return None
    try:
        fm, body = split_doc(text)
    except ValueError:
        return None
    if fm.get("stub"):
        return None
    sections = CONCEPT_SECTIONS if kind == "concept" else CHALLENGE_SECTIONS
    lead = split_sections(body, sections, tail="Discussion").get("What it is" if kind == "concept" else "Statement")
    texts = [lead] if lead else []
    field = "concepts" if kind == "concept" else "challenges"
    for _, pfm, _ in store.papers():
        texts += [c.get("evidence") for c in pfm.get(field) or [] if c.get("slug") == slug]
    return Target(kind, slug, fm.get("label") or slug, [t for t in texts if t])


class Ambiguous(KBError):
    """A slug that is both a concept and a challenge, named without a `target_kind`."""


def lookup(store, target: str, kind: str | None = None) -> Target | None:
    """The record `target` names in this store (a claim id, a paper id, a concept slug, or a challenge slug), or
    None. A slug that is both a concept and a challenge needs `kind` (`concept` or `challenge`)."""
    if kind in ("concept", "challenge"):
        return _vocab_target(store, kind, target)
    claim = parse_claim_id(target)
    if claim:
        return _claim_target(store, claim, target)
    rel = store.paper_rel(target)
    if rel:
        return _paper_target(store, rel, target)
    concept, challenge = _vocab_target(store, "concept", target), _vocab_target(store, "challenge", target)
    if concept and challenge:
        raise Ambiguous(f"{target!r} is both a concept and a challenge; set target_kind to say which")
    return concept or challenge


class Grounder:
    """Checks and labels grounding entries for one KB, opening each layer's store once. `strict` (the default,
    for writes) raises a KBError for an upstream that is not configured; reads pass `strict=False`."""

    def __init__(self, kb, store=None):
        self.kb = kb
        self.local = store or Store(kb)
        self._stores: dict[str, Store | None] = {}
        self._why: dict[str, str] = {}
        self._unconfigured: set[str] = set()
        self._targets: dict[tuple, Target | None] = {}

    def layer_store(self, layer: str, strict: bool = True) -> Store | None:
        """The store behind a layer, or None with a reason in `unavailable_reason` (not configured, never pulled,
        not available to this user)."""
        if layer == LOCAL:
            return self.local
        if layer not in self._stores:
            try:
                upstreams.get_upstream(self.kb, layer)
            except KBError as e:                     # not configured (or the upstreams config is unreadable)
                self._stores[layer], self._why[layer] = None, str(e)
                self._unconfigured.add(layer)
            else:
                try:
                    self._stores[layer] = Store(upstreams.layer_kb(self.kb, layer))
                except KBError as e:                 # never pulled, or not available to this user
                    self._stores[layer], self._why[layer] = None, str(e)
        if strict and layer in self._unconfigured:
            raise KBError(self._why[layer])
        return self._stores[layer]

    def unavailable_reason(self, layer: str) -> str:
        return self._why.get(layer, f"layer {layer} cannot be read")

    def target(self, layer: str, target: str, kind: str | None = None, strict: bool = True) -> Target | None | bool:
        """The target record, None when the layer has no such record, False when the layer cannot be read."""
        store = self.layer_store(layer, strict)
        if store is None:
            return False
        key = (layer, target, kind)
        if key not in self._targets:
            self._targets[key] = lookup(store, target, kind)
        return self._targets[key]

    def check(self, entry: dict, strict: bool = True) -> Result:
        layer, target = entry["layer"], entry["target"]
        try:
            found = self.target(layer, target, entry.get("target_kind"), strict)
        except Ambiguous as e:
            return Result(MISSING, str(e))
        if found is False:
            return Result(UNAVAILABLE, self.unavailable_reason(layer))
        if found is None:
            return Result(MISSING, f"{target!r} is not a claim, paper, concept, or challenge of {layer}")
        bad = quote_problem(entry["evidence"])
        if bad:
            return Result(MISMATCH, bad, found.kind, found.label)
        if not holds(entry["evidence"], found.texts):
            return Result(MISMATCH, f"the evidence is not text the {found.kind} {target!r} holds", found.kind, found.label)
        return Result(OK, "", found.kind, found.label)

    def describe(self, entry: dict) -> dict:
        """The entry with what a reader needs: the target's kind and label, and whether it is stale. An entry whose
        layer cannot be read now is not stale; it is `verified: false` with the reason. Never raises for a layer."""
        res = self.check(entry, strict=False) if entry["state"] == "accepted" else self._label_only(entry)
        out = {**entry, "kind": res.kind, "label": res.label}
        if entry["state"] != "accepted":
            return out
        out["stale"] = res.status in (MISSING, MISMATCH)
        if out["stale"]:
            out["reason"] = res.message
        elif res.status == UNAVAILABLE:
            out["verified"] = False
            out["reason"] = res.message
        return out

    def _label_only(self, entry: dict) -> Result:
        try:
            found = self.target(entry["layer"], entry["target"], entry.get("target_kind"), strict=False)
        except Ambiguous:
            return Result(MISSING)
        if not found:
            return Result(MISSING if found is None else UNAVAILABLE)
        return Result(OK, "", found.kind, found.label)


def entry_of(target: str, relation: str, evidence: str, layer: str = LOCAL, location: str | None = None,
             state: str = "accepted", target_kind: str | None = None, by: str | None = None,
             at: str | None = None) -> dict:
    out = {"target": target.strip(), "layer": layer or LOCAL, "relation": relation, "evidence": evidence.strip()}
    if location:
        out["location"] = location
    if target_kind:
        out["target_kind"] = target_kind
    out["state"] = state
    if state == "accepted" and by:
        out["accepted_by"], out["accepted_at"] = by, at or ""
    return out


def key_of(entry: dict) -> tuple:
    """What makes two entries the same grounding: the target, its layer, the relation, and the kind."""
    return (entry["target"], entry["layer"], entry["relation"], entry.get("target_kind"))


def new_entries(old: list[dict], new: list[dict]) -> list[dict]:
    """The entries of `new` that `old` does not already hold unchanged."""
    return [e for e in new if e not in old]
