"""The resolve stage: match candidate concept and challenge labels to the
registry, and promote what has gathered enough support.

Deterministic matching first: exact on normalized label or alias, then the
difflib matcher (cutoff 0.85). A score at or above `resolve.fuzzy_accept`
is applied as an alias; a score between the cutoff and fuzzy_accept is kept
on the pending entry as `near_miss`. Everything unmatched waits in
registry/pending.json until the promotion rules hold.

A concept whose proposed parents match nothing in
the registry promotes together with a *root* concept for its first proposed
parent (`root: true`, no parents). Without it an empty knowledge base could
never promote anything, since every promotion needs a parent that exists."""
from __future__ import annotations

import difflib

from .markdown import join_doc, split_doc, split_sections
from .records import refresh_challenge, refresh_concept, update_paper, Frozen
from .model import Snapshot
from .render import CONCEPT_SECTIONS
from .util import normalize_label, slugify, today

PROBLEM_STANCES = ("raises", "evidences", "reframes")
ROOT_PLACEHOLDER = "_Root concept, created as the parent of {children}. No definition has been extracted yet._"


def _norm(label: str) -> str:
    return normalize_label(label)


class Vocabulary:
    """The registry plus the pending queue for one run, with the matcher."""

    def __init__(self, store, config):
        self.store = store
        self.cfg = config
        self.registry = {"concept": store.registry("concept"), "challenge": store.registry("challenge")}
        self.pending = store.pending()
        self.cutoff = float(config.get("resolve.fuzzy_cutoff") or 0.85)
        self.accept = float(config.get("resolve.fuzzy_accept") or 0.92)
        self.min_papers = int(config.get("promotion.min_papers") or 2)
        self.problem_stances = set(config.get("promotion.challenge_stances") or PROBLEM_STANCES)
        self.touched_pending: dict[str, set[str]] = {"concepts": set(), "challenges": set()}
        self.promoted: dict[str, list[str]] = {"concept": [], "challenge": []}
        self.aliases_added: list[dict] = []
        self.backfill: dict[str, list[tuple[str, dict]]] = {}
        self._index()

    def _index(self) -> None:
        self.index = {}
        for kind, entries in self.registry.items():
            idx = {}
            for e in entries:
                idx[_norm(e["label"])] = e["slug"]
                for a in e.get("aliases") or []:
                    idx.setdefault(_norm(a), e["slug"])
                idx.setdefault(_norm(e["slug"].replace("-", " ")), e["slug"])
            self.index[kind] = idx

    def entry(self, kind: str, slug: str) -> dict | None:
        return next((e for e in self.registry[kind] if e["slug"] == slug), None)

    # Matching ----------------------------------------------------------------
    def match(self, kind: str, label: str, apply_alias: bool = True) -> tuple[str | None, str | None, float]:
        """(slug, near_miss, score). An exact or accepted-fuzzy match returns
        slug; a near miss returns near_miss; otherwise both are None."""
        norm = _norm(label)
        idx = self.index[kind]
        if not norm:
            return None, None, 0.0
        if norm in idx:
            return idx[norm], None, 1.0
        close = difflib.get_close_matches(norm, list(idx), n=1, cutoff=self.cutoff)
        if not close:
            return None, None, 0.0
        score = difflib.SequenceMatcher(None, norm, close[0]).ratio()
        slug = idx[close[0]]
        if score >= self.accept:
            if apply_alias:
                self.add_alias(kind, slug, label)
            return slug, None, score
        return None, slug, score

    def add_alias(self, kind: str, slug: str, alias: str) -> bool:
        e = self.entry(kind, slug)
        if e is None or _norm(alias) in {_norm(e["label"]), *(_norm(a) for a in e.get("aliases") or [])}:
            return False
        e.setdefault("aliases", []).append(alias.strip())
        self.index[kind][_norm(alias)] = slug
        self.aliases_added.append({"kind": kind, "slug": slug, "alias": alias.strip()})
        return True

    def nearest(self, kind: str, label: str, n: int = 10) -> list[tuple[float, str]]:
        norm = _norm(label)
        best: dict[str, float] = {}
        for key, slug in self.index[kind].items():
            r = difflib.SequenceMatcher(None, norm, key).ratio()
            if r > best.get(slug, 0):
                best[slug] = r
        return sorted(((r, s) for s, r in best.items()), reverse=True)[:n]

    # Per paper ----------------------------------------------------------------
    def forget_paper(self, paper_id: str) -> None:
        for bucket in ("concepts", "challenges"):
            for key, entry in list(self.pending[bucket].items()):
                kept = [p for p in entry["papers"] if p["paper_id"] != paper_id]
                if len(kept) == len(entry["papers"]):
                    continue
                entry["papers"] = kept
                if not kept:
                    del self.pending[bucket][key]
                else:
                    self.touched_pending[bucket].add(key)

    def resolve_paper(self, paper_id: str, text_hash: str, concept_cands: list[dict], challenge_cands: list[dict]
                      ) -> tuple[list[dict], list[dict]]:
        """Returns (concept links, challenge links) for the paper; the rest go
        to pending. The paper's earlier pending references are replaced."""
        self.forget_paper(paper_id)
        concepts: dict[str, dict] = {}
        for c in concept_cands:
            slug, near, _ = self.match("concept", c["label"])
            link = {"relation": c["relation"], "evidence": c["evidence"], "location": c.get("location") or ""}
            if slug:
                concepts.setdefault(slug, {"slug": slug, **link})
            else:
                self._pend("concepts", c["label"], paper_id, text_hash, link, c.get("definition"),
                           c.get("parents") or [], near, "parents")
        challenges: dict[str, dict] = {}
        for c in challenge_cands:
            slug, near, _ = self.match("challenge", c["label"])
            link = {"stance": c["stance"], "evidence": c["evidence"], "location": c.get("location") or ""}
            if slug:
                challenges.setdefault(slug, {"slug": slug, **link})
            else:
                self._pend("challenges", c["label"], paper_id, text_hash, link, c.get("statement"),
                           c.get("about") or [], near, "about")
        return sorted(concepts.values(), key=lambda x: x["slug"]), sorted(challenges.values(), key=lambda x: x["slug"])

    def _pend(self, bucket, label, paper_id, text_hash, link, definition, structure, near, structure_key) -> None:
        key = _norm(label)
        entry = self.pending[bucket].get(key)
        if entry is None:
            entry = {"label": label.strip(), "aliases": [], "definition": "", structure_key: [], "papers": [],
                     "first_seen": today(), "near_miss": None, "possible_alias_of": None}
            self.pending[bucket][key] = entry
        elif label.strip() != entry["label"] and label.strip() not in entry["aliases"]:
            entry["aliases"].append(label.strip())
        had_structure = bool(entry.get(structure_key))
        if definition and (not entry.get("definition") or (structure and not had_structure)):
            entry["definition"] = definition.strip()
        known = {_norm(s) for s in entry.get(structure_key) or []}
        for s in structure:
            if s and _norm(s) not in known:
                entry.setdefault(structure_key, []).append(s.strip())
                known.add(_norm(s))
        if near and not entry.get("near_miss"):
            entry["near_miss"] = near
        entry["last_seen"] = today()
        entry["papers"].append({"paper_id": paper_id, "text_hash": text_hash, **link})
        self.touched_pending[bucket].add(key)

    # Promotion ----------------------------------------------------------------
    def distinct_papers(self, entry: dict) -> int:
        return len({p.get("text_hash") or p["paper_id"] for p in entry["papers"]})

    def _resolve_parents(self, labels: list[str]) -> list[str]:
        out = []
        for label in labels:
            slug, _, _ = self.match("concept", label, apply_alias=False)
            if slug and slug not in out:
                out.append(slug)
        return out

    def _new_slug(self, kind: str, label: str) -> str:
        base = slugify(label)
        taken = {e["slug"] for e in self.registry[kind]}
        folder = "concepts" if kind == "concept" else "challenges"
        slug, n = base, 2
        while slug in taken or self.store.exists(f"{folder}/{slug}.md"):
            slug, n = f"{base}-{n}", n + 1
        return slug

    def _create(self, kind: str, label: str, aliases: list[str], definition: str, structure: dict, root=False) -> str:
        slug = self._new_slug(kind, label)
        entry = {"slug": slug, "label": label, "aliases": [a for a in dict.fromkeys(aliases) if _norm(a) != _norm(label)],
                 "definition": definition or "", **structure, "first_seen": today()}
        if root:
            entry["root"] = True
        self.registry[kind].append(entry)
        self._index()
        self.promoted[kind].append(slug)
        return slug

    def promote_all(self) -> None:
        """Runs promotion to a fixpoint: promoting a concept can make its
        children or a challenge scoped to it promotable in the same pass."""
        changed = True
        while changed:
            changed = False
            changed |= self._sweep()
            for key in sorted(self.pending["concepts"]):
                entry = self.pending["concepts"].get(key)
                if entry and self._try_promote_concept(key, entry):
                    changed = True
            for key in sorted(self.pending["challenges"]):
                entry = self.pending["challenges"].get(key)
                if entry and self._try_promote_challenge(key, entry):
                    changed = True

    def _try_promote_concept(self, key: str, entry: dict, visiting: frozenset = frozenset()) -> bool:
        if not entry.get("definition") or not entry.get("parents") or entry.get("possible_alias_of"):
            return False
        if self.distinct_papers(entry) < self.min_papers:
            return False
        parents = self._resolve_parents(entry["parents"])
        if not parents:
            # A parent that is itself pending and promotable goes first, so it
            # keeps its own parents; otherwise a root is created for it and the
            # sweep folds the pending parent into that root.
            wanted = {_norm(p) for p in entry["parents"]}
            for k in sorted(self.pending["concepts"]):
                other = self.pending["concepts"].get(k)
                if k != key and k not in visiting and other and _norm(other["label"]) in wanted:
                    self._try_promote_concept(k, other, visiting | {key})
            parents = self._resolve_parents(entry["parents"])
        if not parents:
            root_label = entry["parents"][0]
            root = self._create("concept", root_label, [], "", {"parents": [], "related": []}, root=True)
            parents = [root]
        slug = self._create("concept", entry["label"], entry.get("aliases") or [], entry["definition"],
                            {"parents": parents, "related": []})
        self._backfill("concept", slug, entry, "relation")
        del self.pending["concepts"][key]
        return True

    def states_problem(self, entry: dict) -> bool:
        return any(p.get("stance") in self.problem_stances for p in entry["papers"])

    def _try_promote_challenge(self, key: str, entry: dict) -> bool:
        """A challenge promotes once enough papers name it, it has a statement
        and a registered scope concept, and at least one paper states it as a
        problem (raises, evidences, or reframes it). One that only papers
        addressing it support is left for a human to confirm
        (`review_candidates`)."""
        if not entry.get("definition") or not entry.get("about") or entry.get("possible_alias_of"):
            return False
        if self.distinct_papers(entry) < self.min_papers or not self.states_problem(entry):
            return False
        about = self._resolve_parents(entry["about"])
        if not about:
            return False
        self.promote_challenge(key, entry, about)
        return True

    def promote_challenge(self, key: str, entry: dict, about: list[str]) -> str:
        slug = self._create("challenge", entry["label"], entry.get("aliases") or [], entry["definition"], {"about": about})
        self._backfill("challenge", slug, entry, "stance")
        del self.pending["challenges"][key]
        return slug

    def review_candidates(self) -> list[tuple[str, dict, list[str]]]:
        """Challenges complete in every respect but one: no paper states them
        as a problem. Each becomes a promote-challenge proposal."""
        out = []
        for key in sorted(self.pending["challenges"]):
            e = self.pending["challenges"][key]
            if not e.get("definition") or e.get("possible_alias_of") or self.states_problem(e):
                continue
            if self.distinct_papers(e) < self.min_papers:
                continue
            about = self._resolve_parents(e.get("about") or [])
            if about:
                out.append((key, e, about))
        return out

    def blockers(self, kind: str, entry: dict) -> list[str]:
        """Why a pending candidate has not promoted, in the order a reader
        would fix them."""
        out = []
        n = self.distinct_papers(entry)
        if n < self.min_papers:
            out.append(f"{n} of {self.min_papers} papers")
        if entry.get("possible_alias_of"):
            out.append(f"alias proposal open ({entry['possible_alias_of']})")
        if kind == "concept":
            if not entry.get("definition"):
                out.append("needs a definition")
            if not entry.get("parents"):
                out.append("needs a parent")
        else:
            if not entry.get("definition"):
                out.append("needs a statement")
            if not self._resolve_parents(entry.get("about") or []):
                out.append("needs a scope concept in the registry")
            if not self.states_problem(entry):
                out.append("only addressing papers; needs your review")
        return out

    def _backfill(self, kind: str, slug: str, entry: dict, rel_key: str) -> None:
        for p in entry["papers"]:
            link = {"slug": slug, rel_key: p[rel_key], "evidence": p.get("evidence"), "location": p.get("location") or ""}
            self.backfill.setdefault(p["paper_id"], []).append((kind, link))

    def _sweep(self) -> bool:
        """Pending entries whose label now matches the registry are absorbed."""
        changed = False
        for bucket, kind, rel_key in (("concepts", "concept", "relation"), ("challenges", "challenge", "stance")):
            for key in sorted(self.pending[bucket]):
                entry = self.pending[bucket][key]
                if entry.get("possible_alias_of"):
                    continue
                slug = None
                for label in [entry["label"], *entry.get("aliases", [])]:
                    s, _, _ = self.match(kind, label, apply_alias=False)
                    if s:
                        slug = s
                        break
                if not slug:
                    continue
                reg = self.entry(kind, slug)
                for label in [entry["label"], *entry.get("aliases", [])]:
                    self.add_alias(kind, slug, label)
                if reg is not None and reg.get("root") and not reg.get("definition") and entry.get("definition"):
                    reg["definition"] = entry["definition"]
                self._backfill(kind, slug, entry, rel_key)
                del self.pending[bucket][key]
                changed = True
        return changed

    # Persisting -----------------------------------------------------------------
    def save(self) -> None:
        self.store.save_registry("concept", self.registry["concept"])
        self.store.save_registry("challenge", self.registry["challenge"])
        self.store.save_pending(self.pending)


def set_links(fm: dict, concepts: list[dict], challenges: list[dict]) -> None:
    """A fresh card's links replace the paper's earlier machine links."""
    fm["concepts"] = sorted([_clean(c) for c in concepts], key=lambda c: c["slug"])
    fm["challenges"] = sorted([_clean(c) for c in challenges], key=lambda c: c["slug"])


def _clean(link: dict) -> dict:
    return {k: v for k, v in link.items() if v not in (None, "") or k in ("slug",)}


def apply_backfill(store, vocab: Vocabulary, labels, log=None) -> list[str]:
    """Writes back-filled links onto supporting papers after promotion."""
    touched = []
    for pid, links in sorted(vocab.backfill.items()):
        if store.paper_rel(pid) is None:
            continue

        def mutate(fm, links=links):
            for kind, link in links:
                field = "concepts" if kind == "concept" else "challenges"
                items = fm.get(field) or []
                if any(x["slug"] == link["slug"] for x in items):
                    continue
                items.append(_clean(link))
                fm[field] = sorted(items, key=lambda x: x["slug"])
        try:
            if update_paper(store, pid, mutate, labels):
                touched.append(pid)
        except Frozen:
            if log:
                log.event("frozen-skip", paper_id=pid, reason="human_reviewed; back-filled link not written")
    vocab.backfill.clear()
    return touched


def write_new_records(store, vocab: Vocabulary) -> None:
    """Creates files for newly promoted concepts and challenges and fills a
    root concept's placeholder once a definition arrives."""
    snap = Snapshot(store)
    children: dict[str, list[str]] = {}
    for e in vocab.registry["concept"]:
        for p in e.get("parents") or []:
            children.setdefault(p, []).append(e["slug"])
    for e in vocab.registry["concept"]:
        rel = f"concepts/{e['slug']}.md"
        definition = e.get("definition") or ""
        if e.get("root") and not definition:
            kids = ", ".join(f"[[concepts/{c}]]" for c in sorted(children.get(e["slug"], []))) or "other concepts"
            definition = ROOT_PLACEHOLDER.format(children=kids)
        if not store.exists(rel):
            refresh_concept(store, snap, e["slug"], definition)
        elif e.get("root") and e.get("definition"):
            text = store.read(rel)
            fm, body = split_doc(text)
            secs = split_sections(body, CONCEPT_SECTIONS, tail="Discussion")
            if secs.get("What it is", "").startswith("_Root concept, created as the parent of"):
                body = body.replace(secs["What it is"], e["definition"], 1)
                store.write(rel, join_doc(fm, body))
    for e in vocab.registry["challenge"]:
        rel = f"challenges/{e['slug']}.md"
        if not store.exists(rel):
            refresh_challenge(store, snap, e["slug"], e.get("definition") or "")
