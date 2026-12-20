"""Writers for idea records: every change to `ideas/` goes through here, onto a `Store`
(so the validation gate sees it before anything lands). Each function loads the
record, applies one change through `model`, and re-renders, keeping the human-owned Notes."""
from __future__ import annotations

import os

from acadus_kb.kb import KBError

from . import model
from .grounding import MISMATCH, MISSING, UNAVAILABLE, Grounder, entry_of, key_of


def _name(user) -> str | None:
    """An email (lower-cased) or a plain name from a user context: a string or an object with `.email`."""
    if user is None:
        return None
    text = (user if isinstance(user, str) else getattr(user, "email", None) or "").strip()
    return (text.lower() if "@" in text else text) or None


def who(kb, user=None) -> str:
    """Who is acting: the user given (`--user`), else ACADUS_USER, else the git `user.email` of the KB's
    repository, by the core's own rule (`mappings.approver`: the placeholder `init` writes is never a person).
    A plain name is accepted only when given explicitly; nothing found is an error, so no record ever carries a
    guess such as a login name."""
    from acadus_kb.mappings import approver
    name = _name(user) or _name(os.environ.get("ACADUS_USER"))
    if name:
        return name
    found = approver(kb, None)
    if found:
        return found
    raise KBError("who is acting? pass --user EMAIL or set ACADUS_USER (this knowledge base has no git user.email)")


def exists(store, idea_id: str) -> bool:
    return store.exists(model.rel_of(idea_id))


def load(store, idea_id: str) -> tuple[dict, str]:
    """The frontmatter and the human-owned Notes of an idea."""
    text = store.read(model.rel_of(idea_id)) if model.is_idea_id(idea_id) else None
    if text is None:
        raise KBError(f"no idea {idea_id!r}")
    try:
        fm, sections = model.parse(text)
    except ValueError as e:
        raise KBError(f"{model.rel_of(idea_id)}: {e}")
    return fm, sections.get("Notes", "")


def put(store, fm: dict, notes: str = "") -> bool:
    return store.write(model.rel_of(fm["idea_id"]), model.render(fm, notes))


def ids(store) -> list[str]:
    return [model.id_of(r) for r in store.list(model.DIR)]


def _check_enum(name: str, value: str, allowed: tuple) -> None:
    if value not in allowed:
        raise KBError(f"{name} must be one of {', '.join(allowed)}, not {value!r}")


def create(store, *, type: str, title: str, statement: str, who: str, status: str = "draft", grounding=(), links=(),
           sources=(), suggested_by: str | None = None, seed: str | None = None, now: str | None = None,
           how: str = "created", speakers=()) -> dict:
    """Writes a new idea and returns its frontmatter. `grounding` entries are written as given (the caller
    has checked them). `who` becomes an author (`how`: created, or accepted when they accepted a suggestion), and so
    do the `speakers` of the conversation it came from."""
    _check_enum("type", type, model.TYPES)
    _check_enum("status", status, model.STATUSES)
    bad = model.check_text(title, statement)
    if bad:
        raise KBError(bad)
    now = now or model.stamp()
    idea_id = model.new_id(title, seed or f"{now}|{who}", taken=set(ids(store)))
    said = {str(x).lower() for x in speakers}
    authors = [model.author(who, "spoke" if who.lower() in said else how, now)]
    for name in dict.fromkeys(speakers):
        if name.lower() not in {a["id"].lower() for a in authors}:
            authors.append(model.author(name, "spoke", now))
    fm = model.blank(idea_id, type=type, title=title, statement=statement, who=who, now=now, status=status,
                     suggested_by=suggested_by, authors=authors)
    fm["grounding"], fm["links"], fm["sources"] = list(grounding), list(links), list(sources)
    for link in fm["links"]:
        check_link(store, idea_id, link)
    put(store, fm)
    return fm


def edit(store, idea_id: str, *, who: str, statement=None, type=None, title=None) -> dict:
    """Changes the statement, type, or title. Returns the new frontmatter, `changed`, and `version_moved`."""
    if type is not None:
        _check_enum("type", type, model.TYPES)
    bad = model.check_text(title, statement)
    if bad:
        raise KBError(bad)
    fm, notes = load(store, idea_id)
    new, changed, moved = model.change(fm, who=who, now=model.stamp(), statement=statement, type=type, title=title)
    if changed:
        put(store, new, notes)
    return {"frontmatter": new, "changed": changed, "version_moved": moved, "previous_version": fm["version"]}


def add_author(store, idea_id: str, who: str, how: str) -> dict:
    """Makes `who` an author of the idea unless they already are."""
    fm, notes = load(store, idea_id)
    new = model.add_author(fm, who, how, model.stamp())
    if new is not fm:
        put(store, new, notes)
    return new


def set_status(store, idea_id: str, status: str, who: str) -> dict:
    _check_enum("status", status, model.STATUSES)
    fm, notes = load(store, idea_id)
    new, changed, _ = model.change(fm, who=who, now=model.stamp(), status=status)
    if changed:
        put(store, new, notes)
    return {"frontmatter": new, "changed": changed, "previous": fm["status"]}


def set_notes(store, idea_id: str, text: str) -> dict:
    """Replaces the human-owned `## Notes` of an idea. Notes are no part of the version history and the statement is
    not touched, so nothing else in the record moves."""
    fm, notes = load(store, idea_id)
    text = text.replace("\r\n", "\n").strip()
    changed = text != notes.strip()
    if changed:
        put(store, fm, f"\n{text}\n" if text else "")
    return {"frontmatter": fm, "changed": changed}


def check_link(store, idea_id: str, link: dict) -> None:
    _check_enum("relation", link["relation"], model.LINK_RELATIONS)
    target = link["idea"]
    if model.link_layer(link) != model.LOCAL:
        return check_layer_link(store, link)
    if target == idea_id:
        raise KBError("an idea cannot link to itself")
    if not exists(store, target):
        raise KBError(f"no idea {target!r} to link to; links go to ideas of this knowledge base")
    if link.get("version"):
        top = load(store, target)[0]["version"]
        if link["version"] > top:
            raise KBError(f"{target} has no version {link['version']} (it is at version {top})")


def check_layer_link(store, link: dict) -> None:
    """A link to an idea of an upstream: the layer must be one of this KB's upstreams and the idea id well formed.
    Whether the idea is there is not checked (the mirror may not be pulled, or may not hold it yet); `get` and the
    idea's page report a link whose target cannot be found."""
    from acadus_kb import upstreams
    if link["relation"] != "contributed-as":
        raise KBError(f"only a contributed-as link names a layer; a {link['relation']} link goes to an idea of this "
                      "knowledge base")
    if not model.is_idea_id(link["idea"]):
        raise KBError(f"{link['idea']!r} is not an idea id")
    try:
        upstreams.get_upstream(store.kb, link["layer"])
    except KBError as e:
        raise KBError(f"a link to an idea of layer {link['layer']!r}: {e}")


def add_link(store, idea_id: str, target: str, relation: str, version: int | None = None, layer: str | None = None) -> dict:
    link = {"idea": target, "relation": relation}
    if version:
        link["version"] = int(version)
    if layer and layer != model.LOCAL:
        link["layer"] = layer
    check_link(store, idea_id, link)
    fm, notes = load(store, idea_id)
    if link in fm["links"]:
        return {"frontmatter": fm, "changed": False}
    fm = {**fm, "links": [*fm["links"], link], "updated_at": model.stamp()}
    put(store, fm, notes)
    return {"frontmatter": fm, "changed": True}


def link_contributed(store, idea_id: str, target: str, layer: str, version: int | None = None) -> dict:
    """The `contributed-as` link from `idea_id` to the idea `target` of the upstream `layer`. A link with the same
    idea, relation, and layer that is already there counts: it gets the version when it has none, and is never
    added twice (a second one would fail the validator's duplicate rule)."""
    fm, notes = load(store, idea_id)
    same = [l for l in fm["links"] if (l["idea"], l["relation"], model.link_layer(l)) == (target, "contributed-as", layer)]
    if not same:
        return add_link(store, idea_id, target, "contributed-as", version, layer=layer)
    if version and not same[0].get("version"):
        links = [{**l, "version": int(version)} if l is same[0] else l for l in fm["links"]]
        fm = {**fm, "links": links, "updated_at": model.stamp()}
        put(store, fm, notes)
        return {"frontmatter": fm, "changed": True}
    return {"frontmatter": fm, "changed": False}


def remove_link(store, idea_id: str, target: str, relation: str | None = None, layer: str | None = None) -> dict:
    fm, notes = load(store, idea_id)
    keep = [l for l in fm["links"] if not (l["idea"] == target and (relation is None or l["relation"] == relation)
                                           and model.link_layer(l) == (layer or model.LOCAL))]
    if len(keep) == len(fm["links"]):
        raise KBError(f"{idea_id} has no link to {target}" + (f" with relation {relation}" if relation else ""))
    removed = len(fm["links"]) - len(keep)
    fm = {**fm, "links": keep, "updated_at": model.stamp()}
    put(store, fm, notes)
    return {"frontmatter": fm, "removed": removed}


def import_idea(store, *, type: str, title: str, statement: str, version: int, version_at: str, version_by: str,
                versions=(), authors=(), who: str, grounding=(), contributed_by: str, contributed_from: str,
                notes: str = "", seed: str, now: str | None = None) -> dict:
    """Writes a new idea that arrives from another knowledge base with its version history kept: `versions` are the
    earlier versions as sent and `version` the current one, so the new idea is at the version its contributor sent.
    The idea is a draft with a fresh id; `contributed_by`, `contributed_at`, and `contributed_from` say where it came
    from. `grounding` entries are written as given (the caller has checked them). Returns the frontmatter."""
    _check_enum("type", type, model.TYPES)
    bad = model.check_text(title, statement)
    if bad:
        raise KBError(bad)
    now = now or model.stamp()
    idea_id = model.new_id(title, seed, taken=set(ids(store)))
    fm = model.blank(idea_id, type=type, title=title, statement=statement, who=contributed_by, now=now)
    fm.update(version=version, version_at=version_at, version_by=version_by, versions=[dict(v) for v in versions])
    names = list(dict.fromkeys([*authors, contributed_by]))
    fm["authors"] = [model.author(a, "contributed", now) for a in names]
    fm.update(contributed_by=contributed_by, contributed_at=now, contributed_from=contributed_from, grounding=list(grounding))
    put(store, model.order(fm), notes)
    return fm


def verify(grounder: Grounder, entry: dict, allow_unverified: bool = True) -> str | None:
    """Raises a KBError when an entry may not be accepted: its target is missing or its quote is not in the
    target. A layer that cannot be read is a warning (returned) when `allow_unverified`, else an error."""
    res = grounder.check(entry)
    if res.status in (MISSING, MISMATCH):
        raise KBError(res.message)
    if res.status == UNAVAILABLE:
        if not allow_unverified:
            raise KBError(f"layer {entry['layer']!r} cannot be read now, so {entry['target']!r} cannot be checked: {res.message}")
        return f"{entry['target']}: not verified, {res.message}"
    return None


def ground(store, grounder: Grounder, idea_id: str, entry: dict, replace: bool = False,
           allow_unverified: bool = True) -> dict:
    """Adds an accepted grounding entry after the evidence check. An accepted entry for the same target, layer,
    relation, and kind is never silently replaced: an identical one is a no-op and a different one is refused
    unless `replace`. A suggested one is upgraded."""
    if entry["relation"] not in model.RELATIONS:
        raise KBError(f"relation must be one of {', '.join(model.RELATIONS)}, not {entry['relation']!r}")
    fm, notes = load(store, idea_id)
    key = key_of(entry)
    mine = [e for e in fm["grounding"] if key_of(e) == key]
    accepted = next((e for e in mine if e["state"] == "accepted"), None)
    if accepted and not replace:
        if (accepted["evidence"], accepted.get("location")) == (entry["evidence"], entry.get("location")):
            return {"frontmatter": fm, "changed": False, "warning": None, "replaced": None, "identical": True}
        raise KBError(f"{idea_id} is already grounded on {entry['target']} ({entry['relation']}) by "
                      f"{accepted.get('accepted_by') or 'someone'}; use --replace to change it")
    warning = verify(grounder, entry, allow_unverified) if entry["state"] == "accepted" else None
    kept = [e for e in fm["grounding"] if key_of(e) != key]
    new = {**fm, "grounding": [*kept, entry], "updated_at": model.stamp()}
    put(store, new, notes)
    return {"frontmatter": new, "changed": True, "warning": warning, "replaced": accepted, "identical": False}


def unground(store, idea_id: str, target: str, layer: str | None = None, relation: str | None = None) -> dict:
    fm, notes = load(store, idea_id)
    keep = [e for e in fm["grounding"]
            if not (e["target"] == target and layer in (None, e["layer"]) and relation in (None, e["relation"]))]
    removed = len(fm["grounding"]) - len(keep)
    if not removed:
        raise KBError(f"{idea_id} has no grounding entry for {target}")
    fm = {**fm, "grounding": keep, "updated_at": model.stamp()}
    put(store, fm, notes)
    return {"frontmatter": fm, "removed": removed}


__all__ = ["who", "create", "edit", "add_author", "set_status", "set_notes", "add_link", "remove_link", "ground", "unground", "load", "put",
           "exists", "ids", "verify", "entry_of", "import_idea"]
