"""The validation gate.

Runs before any staged write moves into place (over the overlay the Store
presents) and on demand via `acadus-kb validate`. Includes validate.py's
attempt budget, which stops an automated run from looping."""
from __future__ import annotations

import json
import re

import jsonschema

from . import evidence as ev
from . import extensions
from .markdown import FrontmatterError, blocks_intact, split_doc
from .model import Snapshot
from .records import challenge_text, concept_text, order_paper_fm
from .render import (
    CHALLENGE_BLOCKS, CONCEPT_BLOCKS, LIMITATIONS, LIMITATIONS_SENTINEL, METHOD_SENTINEL, NOT_EXTRACTED, Labels,
    derived_paper_sections, split_paper_body,
)
from .util import atomic_write, dump_json, load_json

# A location: a section word, or a numbered heading in parentheses such as
# "(4 Why Self-Attention)", which GPT models write in place of "(Section 4)".
LIMITATIONS_CITATION_RE = re.compile(
    r"(section|sec\.|§|chapter|threats to validity|limitations|discussion|conclusion|appendix|p\.|pp\.|page)\s*\d*"
    r"|(?-i:\(\s*(?:[A-Z]\.)?\d+(?:\.\d+)*\.?\s+[A-Z][a-z][^()]{0,80}\))",
    re.IGNORECASE)
NONE_STATED_RE = re.compile(r"\b(no|not|none)\b.{0,30}\b(limitation|stated|mentioned|discussed|reported)", re.IGNORECASE)


def is_valid_limitations(text: str) -> bool:
    """The sentinel, or a sourced statement; a paraphrase of 'none stated'
    is rejected."""
    text = (text or "").strip()
    if text == LIMITATIONS_SENTINEL:
        return True
    if not text or NONE_STATED_RE.search(text) and len(text) < 120:
        return False
    return bool(LIMITATIONS_CITATION_RE.search(text))


def is_valid_method(text: str) -> bool:
    text = (text or "").strip()
    if text == METHOD_SENTINEL:
        return True
    return bool(text) and not re.search(r"^(not enough|insufficient|cannot determine|unclear)", text, re.IGNORECASE)


def with_packaged_additions(schema: dict, name: str, ext=None) -> dict:
    """A knowledge base keeps its own copy of each schema. What a newer
    packaged schema adds is merged in, so an older copy accepts records the
    current code writes: properties and definitions it lacks, at any depth,
    and values added to an enum (a new text source or proposal kind).
    Nothing in the local copy is removed or overridden. For an extension's
    schema, `ext` names the extension whose package holds the packaged copy."""
    from .assets import asset_text
    try:
        if ext is not None:
            from .extensions import packaged_text
            text = packaged_text(ext, f"schema/{name}.schema.json")
            if text is None:
                return schema
            packaged = json.loads(text)
        else:
            packaged = json.loads(asset_text(f"schema/{name}.schema.json"))
    except (FileNotFoundError, ValueError):
        return schema
    _merge_additions(schema, packaged)
    return schema


def _merge_additions(local: dict, packaged: dict) -> None:
    if isinstance(local.get("enum"), list) and isinstance(packaged.get("enum"), list):
        local["enum"] += [v for v in packaged["enum"] if v not in local["enum"]]
    for key in ("properties", "definitions"):
        if isinstance(packaged.get(key), dict):
            mine = local.setdefault(key, {})
            for k, v in packaged[key].items():
                if k not in mine:
                    mine[k] = v
                elif isinstance(mine[k], dict) and isinstance(v, dict):
                    _merge_additions(mine[k], v)
    for key in ("items", "additionalProperties"):
        if isinstance(local.get(key), dict) and isinstance(packaged.get(key), dict):
            _merge_additions(local[key], packaged[key])


class Validator:
    """`kind` overrides the KB's own (a conversion validates the records it
    is about to write under the kind it is converting to). `converting`
    skips the comparison with git HEAD, since a conversion moves reading
    state and notes out of (or back into) human_reviewed records on purpose;
    the converter checks those edits itself, byte for byte."""

    def __init__(self, kb, kind: str | None = None, converting: bool = False):
        self.kb = kb
        self.kind = kind or kb.kind
        self.converting = converting
        self.schemas = {name: with_packaged_additions(kb.load_schema(name), name)
                        for name in ("paper", "concept", "challenge", "proposal", "registry", "mapping")}
        if self.kind == "shared":
            # A shared record has no reading block (it is checked in _paper).
            req = self.schemas["paper"].get("required") or []
            self.schemas["paper"]["required"] = [k for k in req if k != "reading"]
        self.ratio = float(kb.config.get("card.evidence_ratio") or 0.90)
        # Extensions this KB enables: their proposal kinds join the proposal schema's enum (on this copy only),
        # and each one's schemas load from schema/<ext>/ with the same additive merge the core uses.
        from . import extensions
        self.extensions = extensions.enabled(kb)
        self.ext_schemas: dict[str, dict] = {}
        for ext in self.extensions:
            kinds = self.schemas["proposal"]["properties"]["kind"]["enum"]
            kinds += [k for k in ext.proposal_kinds if k not in kinds]
            self.ext_schemas[ext.name] = {}
            for name in ext.schemas:
                try:
                    self.ext_schemas[ext.name][name] = with_packaged_additions(extensions.load_schema(kb, ext, name), name, ext)
                except Exception as e:
                    extensions.report(ext.name, f"schema {name!r} cannot be loaded: {extensions.describe(e)}", kind="schema", kb=kb)

    def __call__(self, store, changed: list[str] | None = None) -> list[str]:
        return self.run(store, changed)

    def run(self, store, changed: list[str] | None = None) -> list[str]:
        errors: list[str] = []
        full = changed is None
        changed_set = set(changed or [])
        vocab_changed = full or any(r.startswith(("registry/", "concepts/", "challenges/")) for r in changed_set)
        papers_changed = full or any(r.startswith("papers/") for r in changed_set)

        # Registries.
        concept_reg = store.registry("concept")
        challenge_reg = store.registry("challenge")
        for kind, reg in (("concept", concept_reg), ("challenge", challenge_reg)):
            try:
                jsonschema.validate(reg, self.schemas["registry"])
            except jsonschema.ValidationError as e:
                errors.append(f"registry/{kind}s.json: {e.message}")
            slugs = [e["slug"] for e in reg if isinstance(e, dict) and "slug" in e]
            for dup in {s for s in slugs if slugs.count(s) > 1}:
                errors.append(f"registry/{kind}s.json: duplicate slug {dup!r}")
        concept_slugs = {e["slug"] for e in concept_reg}
        challenge_slugs = {e["slug"] for e in challenge_reg}
        for e in concept_reg:
            for field in ("parents", "related"):
                for s in e.get(field) or []:
                    if s not in concept_slugs:
                        errors.append(f"registry/concepts.json: {e['slug']}.{field} names unknown concept {s!r}")
            if not e.get("parents") and not e.get("root"):
                errors.append(f"registry/concepts.json: {e['slug']} has no parents and is not a root concept")
        for e in challenge_reg:
            if not e.get("about"):
                errors.append(f"registry/challenges.json: {e['slug']} has no scope concepts (about)")
            for s in e.get("about") or []:
                if s not in concept_slugs:
                    errors.append(f"registry/challenges.json: {e['slug']}.about names unknown concept {s!r}")

        if vocab_changed:
            from . import mappings
            errors += mappings.check(self.kb, store, self.schemas["mapping"], changed, concept_slugs, challenge_slugs)

        paper_ids = set(store.paper_ids())
        labels = Labels.from_store(store)
        snap = None

        # Papers.
        claim_index: dict[str, dict] = {}
        paper_docs = {}
        for rel in store.list("papers"):
            try:
                fm, body = store.doc(rel)
            except (FrontmatterError, ValueError) as e:
                errors.append(f"{rel}: {e}")
                continue
            paper_docs[rel] = (fm, body)
            for c in fm.get("claims") or []:
                if isinstance(c, dict) and "id" in c:
                    claim_index[c["id"]] = c
        for rel, (fm, body) in paper_docs.items():
            check_this = full or rel in changed_set or vocab_changed
            if not check_this:
                continue
            errors += self._paper(store, rel, fm, body, labels, concept_slugs, challenge_slugs, paper_ids, claim_index,
                                  deep=full or rel in changed_set)

        # Concept and challenge files.
        if vocab_changed or papers_changed:
            snap = Snapshot(store)
            for kind, reg, blocks in (("concept", concept_reg, CONCEPT_BLOCKS), ("challenge", challenge_reg, CHALLENGE_BLOCKS)):
                folder = f"{kind}s"
                listed = set(store.list(folder))
                for e in reg:
                    rel = f"{folder}/{e['slug']}.md"
                    if rel not in listed:
                        errors.append(f"{rel}: registry entry has no file")
                for rel in sorted(listed):
                    errors += self._vocab_file(store, snap, kind, rel, reg, blocks)

        # Proposals.
        for rel in store.list("proposals/open", ".json") + (store.list("proposals/resolved", ".json") if full else []):
            if not full and rel not in changed_set:
                continue
            data = store.read_json(rel)
            schema = self.schemas["proposal"]
            if rel.startswith("proposals/resolved") and isinstance(data, dict) and data.get("kind") not in schema["properties"]["kind"]["enum"]:
                # History is not re-validated against a closed list: a resolved proposal of a kind this KB
                # does not know (an extension that is now disabled) is checked with the kind left open.
                schema = {**schema, "properties": {**schema["properties"], "kind": {"type": "string"}}}
            try:
                jsonschema.validate(data, schema)
            except jsonschema.ValidationError as e:
                errors.append(f"{rel}: {e.message}")
                continue
            if rel.startswith("proposals/open"):
                for item in data.get("evidence") or []:
                    kind = item.get("kind")
                    if kind in (None, "paper"):
                        if item.get("paper_id") and item["paper_id"] not in paper_ids:
                            errors.append(f"{rel}: evidence names unknown paper {item['paper_id']!r}")
                        continue
                    errors += self._evidence_kind(rel, store, item, kind)
                for key in ("keep", "drop"):
                    pid = (data.get("patch") or {}).get(key)
                    if data["kind"] == "dedupe-papers" and pid not in paper_ids:
                        errors.append(f"{rel}: patch.{key} names unknown paper {pid!r}")

        errors += self._overlay_untracked()
        errors += self._private_untracked()

        # Human-reviewed records stay byte-identical to their committed version.
        errors += self._human_reviewed(store, changed)

        # Enabled extensions check their own records last.
        # An extension's checks run only when this run has something of its own to check, so a broken
        # validator cannot block a core write.
        for ext in self.extensions:
            if not extensions.touches(self.kb, store, ext, changed):
                continue
            for check in ext.validators:
                try:
                    errors += list(check(self.kb, store, changed, self.ext_schemas.get(ext.name, {})))
                except Exception as e:
                    extensions.report(ext.name, f"a validator raised {extensions.describe(e)}", kind="validator", kb=self.kb)
                    errors.append(f"extension {ext.name}: a validator raised {type(e).__name__}: {e}")
        return errors

    # Checks -------------------------------------------------------------------
    def _paper(self, store, rel, fm, body, labels, concept_slugs, challenge_slugs, paper_ids, claim_index, deep) -> list[str]:
        errors = []
        if self.kind == "shared" and "reading" in fm:
            errors.append(f"{rel}: a shared knowledge base keeps no `reading` block in its records; "
                          "reading status and personal notes live in each person's overlay")
        try:
            jsonschema.validate(fm, self.schemas["paper"])
        except jsonschema.ValidationError as e:
            return errors + [f"{rel}: {e.message} at {'/'.join(map(str, e.absolute_path))}"]
        pid = fm["paper_id"]
        if rel.rsplit("/", 1)[-1] != f"{pid}.md":
            errors.append(f"{rel}: file name does not match paper_id {pid!r}")
        for c in fm.get("concepts") or []:
            if c["slug"] not in concept_slugs:
                errors.append(f"{rel}: concept {c['slug']!r} is not in the registry")
        for c in fm.get("challenges") or []:
            if c["slug"] not in challenge_slugs:
                errors.append(f"{rel}: challenge {c['slug']!r} is not in the registry")
        for r in fm.get("related_work") or []:
            if r["paper_id"] not in paper_ids:
                errors.append(f"{rel}: related_work names unknown paper {r['paper_id']!r}")
        for cited in fm.get("cites") or []:
            if cited not in paper_ids:
                errors.append(f"{rel}: cites unknown paper {cited!r}")
        own = set()
        for c in fm.get("claims") or []:
            if not c["id"].startswith(pid + "#"):
                errors.append(f"{rel}: claim id {c['id']!r} does not belong to this paper")
            if c["id"] in own:
                errors.append(f"{rel}: duplicate claim id {c['id']!r}")
            own.add(c["id"])
        for link in fm.get("claim_links") or []:
            for end in ("src", "dst"):
                target = claim_index.get(link[end])
                if target is None:
                    errors.append(f"{rel}: claim link {end} {link[end]!r} does not exist")
                elif target.get("superseded"):
                    errors.append(f"{rel}: claim link {end} {link[end]!r} is superseded")
            if not link["src"].startswith(pid + "#"):
                errors.append(f"{rel}: claim link src {link['src']!r} is not one of this paper's claims")
        if fm.get("human_reviewed"):
            return errors
        sections = split_paper_body(body)
        fresh = derived_paper_sections(order_paper_fm(fm), labels)
        for name, content in fresh.items():
            if sections.get(name, "").strip() != content.strip():
                errors.append(f"{rel}: ## {name} does not match a fresh render from frontmatter")
        if "Notes" not in sections:
            errors.append(f"{rel}: missing the human-owned ## Notes section")
        carded = bool(((fm.get("extraction") or {}).get("stages") or {}).get("card"))
        if carded:
            if not is_valid_limitations(sections.get(LIMITATIONS, "")):
                errors.append(f"{rel}: ## {LIMITATIONS} is neither the sentinel nor a sourced statement")
            if not is_valid_method(sections.get("Method", "")) or sections.get("Method", "").strip() == NOT_EXTRACTED:
                errors.append(f"{rel}: ## Method is neither the sentinel nor a statement")
            if deep:
                errors += self._evidence(rel, fm)
        return errors

    def _evidence(self, rel: str, fm: dict) -> list[str]:
        from .acquire import load_text, text_path
        ex = fm.get("extraction") or {}
        card_input = ((ex.get("stages") or {}).get("card") or {}).get("input")
        if card_input and card_input != ex.get("text_hash"):
            # The card rests on another text (a contributed card before this KB fetched its own, or a text
            # that just changed): its quotes are checked against that text when it is here. The card stage
            # keeps or redoes the card for the new text.
            p = text_path(self.kb, card_input) if ":" in card_input else None
            text = p.read_text(encoding="utf-8") if p is not None and p.exists() else None
        else:
            text = load_text(self.kb, fm)
        if text is None:
            return []  # The text cache is derived; a fresh clone cannot check and does not fail.
        errors = []
        items = []
        items += [("concept", c["slug"], c.get("evidence")) for c in fm.get("concepts") or []]
        items += [("challenge", c["slug"], c.get("evidence")) for c in fm.get("challenges") or []]
        items += [("claim", c["id"], c.get("evidence")) for c in fm.get("claims") or [] if not c.get("superseded")]
        items += [("related_work", r["paper_id"], r.get("evidence")) for r in fm.get("related_work") or []]
        items += [("mention", m.get("citation_text"), m.get("evidence")) for m in fm.get("mentions") or []]
        for kind, key, quote in items:
            ok, ratio = ev.check(quote, text, self.ratio)
            if not ok:
                errors.append(f"{rel}: {kind} {key!r} evidence not found in the cached text (ratio {ratio})")
        return errors

    def _evidence_kind(self, rel: str, store, item: dict, kind) -> list[str]:
        """An evidence item with a `kind` other than `paper` belongs to an enabled extension that registered that
        kind (`Extension.evidence_kinds`); its checker says whether the item holds. Any other kind is an error."""
        for ext in self.extensions:
            check = ext.evidence_kinds.get(kind) if isinstance(kind, str) else None
            if check is None:
                continue
            try:
                why = check(self.kb, store, item)
            except Exception as e:
                extensions.report(ext.name, f"an evidence checker raised {extensions.describe(e)}", kind="validator", kb=self.kb)
                return [f"{rel}: evidence of kind {kind!r}: the {ext.name} extension's check raised {type(e).__name__}"]
            return [f"{rel}: evidence of kind {kind!r}: {why}"] if why else []
        return [f"{rel}: evidence has unknown kind {kind!r}"]

    def _vocab_file(self, store, snap, kind, rel, reg, blocks) -> list[str]:
        errors = []
        text = store.read(rel)
        try:
            fm, _ = split_doc(text)
        except (FrontmatterError, ValueError) as e:
            return [f"{rel}: {e}"]
        try:
            jsonschema.validate(fm, self.schemas[kind])
        except jsonschema.ValidationError as e:
            return [f"{rel}: {e.message} at {'/'.join(map(str, e.absolute_path))}"]
        slug = fm["slug"]
        if rel.rsplit("/", 1)[-1] != f"{slug}.md":
            errors.append(f"{rel}: file name does not match slug {slug!r}")
        entry = next((e for e in reg if e["slug"] == slug), None)
        if fm.get("stub"):
            if entry is not None:
                errors.append(f"{rel}: redirect stub is still in the registry")
            return errors
        if entry is None:
            return errors + [f"{rel}: not in registry/{kind}s.json and not a redirect stub"]
        missing = blocks_intact(text, blocks)
        for name in missing:
            errors.append(f"{rel}: GENERATED block '{name}' markers are missing or damaged")
        if missing or fm.get("human_reviewed"):
            return errors
        fresh = concept_text(snap, slug, text) if kind == "concept" else challenge_text(snap, slug, text)
        if fresh != text:
            fresh_fm, _ = split_doc(fresh)
            diff = [k for k in set(fm) | set(fresh_fm) if fm.get(k) != fresh_fm.get(k)]
            what = f"frontmatter fields {sorted(diff)}" if diff else "GENERATED blocks"
            hint = f" (edit registry/{kind}s.json, which the file mirrors)" if set(diff) & {"label", "aliases", "parents", "related", "about"} else ""
            errors.append(f"{rel}: {what} do not match a fresh regeneration{hint}")
        return errors

    def _overlay_untracked(self) -> list[str]:
        """A shared KB's overlay holds people's private state; git must not track it."""
        if self.kind != "shared" or self.converting:
            return []
        from .personal import tracked_overlay_files
        files = tracked_overlay_files(self.kb)
        return [f"{f}: tracked by git in a shared knowledge base; private state must stay out of git "
                f"(run `git rm --cached -r overlay` and keep `overlay/` in .gitignore)" for f in files]

    def _private_untracked(self) -> list[str]:
        """An extension's private folders hold what no one has reviewed; git must not track them."""
        from . import extensions
        return [f"{f}: tracked by git in a private folder of an extension; it must stay out of git "
                f"(run `git rm --cached -r {f.split('/')[0]}` and keep it in .gitignore)" for f in extensions.tracked_private_files(self.kb)]

    def _human_reviewed(self, store, changed: list[str] | None) -> list[str]:
        """Compares human_reviewed records with git HEAD, outside `reading`."""
        kb = self.kb
        if self.converting or not kb.is_git():
            return []
        errors = []
        rels = changed if changed is not None else store.list("papers") + store.list("concepts") + store.list("challenges")
        for rel in rels:
            if not rel.endswith(".md") or not rel.startswith(("papers/", "concepts/", "challenges/")):
                continue
            text = store.read(rel)
            if text is None:
                continue
            try:
                fm, body = split_doc(text)
            except ValueError:
                continue
            if not fm.get("human_reviewed"):
                continue
            head = kb.git("show", f"HEAD:{rel}", check=False)
            if head.returncode != 0:
                continue
            try:
                hfm, hbody = split_doc(head.stdout)
            except ValueError:
                continue
            if not hfm.get("human_reviewed"):
                continue
            fm.pop("reading", None)
            hfm.pop("reading", None)
            if json.dumps(fm, sort_keys=True) != json.dumps(hfm, sort_keys=True) or body != hbody:
                errors.append(f"{rel}: human_reviewed record differs from its committed version outside `reading`")
        return errors


# Attempt budget ----------------------------------------------------------------

def attempts_path(kb):
    return kb.state / "validate_state.json"


def attempts(kb) -> int:
    return int((load_json(attempts_path(kb), {}) or {}).get("attempts", 0))


def record_failure(kb) -> int:
    n = attempts(kb) + 1
    atomic_write(attempts_path(kb), dump_json({"attempts": n}))
    return n


def reset_attempts(kb) -> None:
    atomic_write(attempts_path(kb), dump_json({"attempts": 0}))


def limit_reached(kb) -> bool:
    return attempts(kb) >= int(kb.config.get("validate.max_attempts") or 5)
