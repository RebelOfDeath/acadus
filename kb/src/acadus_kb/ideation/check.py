"""The validator's checks on idea records and on open ideation proposals.

Structure is checked every time an idea file is written: the schema, the file
name, the version history, the links, and that the body is a fresh render of
the frontmatter. Grounding evidence is checked only for entries that are new
or changed in the file being written (compared with the file on disk before
this write). An entry already there whose target has since changed is stale,
which `get` reports; it never fails a validation, so a re-card or a pull cannot
block a core write."""
from __future__ import annotations

import jsonschema

from acadus_kb.ideation import model
from acadus_kb.kb import KBError
from acadus_kb.markdown import FrontmatterError

from . import refs, results, sessions
from .grounding import MISMATCH, MISSING, Grounder, new_entries
from .model import DIR


def _read(store, rel: str):
    text = store.read(rel)
    if text is None:
        return None
    return model.parse(text)


def _committed(store, rel: str) -> dict | None:
    """The file as it is on disk now (the write being validated is not in yet), or None if it is new or unreadable."""
    text = store.read_committed(rel)
    if text is None:
        return None
    try:
        return model.parse(text)[0]
    except (ValueError, FrontmatterError):
        return None


def _list(fm: dict | None, key: str) -> list[dict]:
    items = (fm or {}).get(key)
    return [e for e in items if isinstance(e, dict)] if isinstance(items, list) else []


def _renaming(store) -> bool:
    """True only inside `ideation authors map`, which sets the flag on the store it rewrites through: the one write
    that may change who is named on an earlier version or turn. Every other write is held to the strict rules."""
    return bool(getattr(store, "ideation_renaming", False))


def check(kb, store, changed, schemas) -> list[str]:
    schema = schemas.get("idea")
    if schema is None:
        return ["extension ideation: its schema idea.schema.json could not be loaded"]
    errors: list[str] = []
    present = {model.id_of(r) for r in store.list(DIR)}
    grounder = None
    for rel in store.list(DIR):
        if changed is not None and rel not in changed:
            continue
        try:
            parsed = _read(store, rel)
        except (ValueError, FrontmatterError) as e:
            errors.append(f"{rel}: {e}")
            continue
        if parsed is None:
            continue
        fm, sections = parsed
        try:
            jsonschema.validate(fm, schema)
        except jsonschema.ValidationError as e:
            errors.append(f"{rel}: {e.message} at {'/'.join(map(str, e.absolute_path))}")
            continue
        old = _committed(store, rel)
        errors += _record(rel, fm, sections, present, store, old)
        fresh = new_entries(_list(old, "grounding"), fm["grounding"])
        for entry in fresh:
            if entry["state"] != "accepted":
                continue
            grounder = grounder or Grounder(kb, store)
            try:
                res = grounder.check(entry)
            except Exception as e:        # an upstream name that is not configured
                errors.append(f"{rel}: grounding on {entry['target']!r} in layer {entry['layer']!r}: {e}")
                continue
            if res.status in (MISSING, MISMATCH):
                errors.append(f"{rel}: grounding on {entry['target']!r} in layer {entry['layer']!r}: {res.message}")
    errors += _sessions(store, changed, schemas.get("session"))
    errors += _results(store, changed, schemas.get("result"))
    errors += _proposals(store, changed)
    return errors


def _sessions(store, changed, schema) -> list[str]:
    """Session records: the schema, the file name, turns numbered from 1 and only ever appended to (against the
    file on disk), `suggested` only growing, and a transcript that is a fresh render of the turns."""
    rels = store.list(sessions.DIR)
    if not rels:
        return []
    if schema is None:
        return ["extension ideation: its schema session.schema.json could not be loaded"]
    errors: list[str] = []
    for rel in rels:
        if changed is not None and rel not in changed:
            continue
        try:
            text = store.read(rel)
            if text is None:
                continue
            fm, secs = sessions.parse(text)
        except (ValueError, FrontmatterError) as e:
            errors.append(f"{rel}: {e}")
            continue
        try:
            jsonschema.validate(fm, schema)
        except jsonschema.ValidationError as e:
            errors.append(f"{rel}: {e.message} at {'/'.join(map(str, e.absolute_path))}")
            continue
        if sessions.id_of(rel) != fm["session_id"]:
            errors.append(f"{rel}: file name does not match session_id {fm['session_id']!r}")
        if sessions.check_title(fm["title"]):
            errors.append(f"{rel}: {sessions.check_title(fm['title'])}")
        errors += [f"{rel}: {why}" for why in sessions.turn_problems(fm["turns"])]
        errors += [f"{rel}: {why}" for why in sessions.kind_problems(fm)]
        errors += [f"{rel}: {why}" for why in sessions.seed_problems(fm)]
        old = _committed_session(store, rel)
        if old is not None:
            errors += [f"{rel}: {why}" for why in sessions.history_problems(old, fm, _renaming(store))]
        for name in sessions.drift(fm, secs):
            errors.append(f"{rel}: ## {name} does not match a fresh render from frontmatter")
        if "Notes" not in secs:
            errors.append(f"{rel}: missing the human-owned ## Notes section")
    return errors


def _results(store, changed, schema) -> list[str]:
    """Result records: the schema, the file name, the outcome, the shape of each run (a reference that matches its
    parts, a fingerprint with its inputs hash, and a commit unless the run was dirty or the project is not under
    git), a fresh render, and, for a result that is new or changed against the file on disk, that the idea version it
    tests exists. A result whose idea has gone since is orphaned on read, never an error here."""
    rels = store.list(results.DIR)
    if not rels:
        return []
    if schema is None:
        return ["extension ideation: its schema result.schema.json could not be loaded"]
    errors: list[str] = []
    for rel in rels:
        if changed is not None and rel not in changed:
            continue
        try:
            text = store.read(rel)
            if text is None:
                continue
            fm, secs = results.parse(text)
        except (ValueError, FrontmatterError) as e:
            errors.append(f"{rel}: {e}")
            continue
        try:
            jsonschema.validate(fm, schema)
        except jsonschema.ValidationError as e:
            errors.append(f"{rel}: {e.message} at {'/'.join(map(str, e.absolute_path))}")
            continue
        if results.id_of(rel) != fm["result_id"]:
            errors.append(f"{rel}: file name does not match result_id {fm['result_id']!r}")
        bad = model.check_text(statement=fm["statement"])
        if bad:
            errors.append(f"{rel}: {bad}")
        seen = set()
        for run in fm["runs"]:
            where = f"{rel}: run {run['ref']}"
            try:
                project, producer, run_id = refs.parse_run_ref(run["ref"])
            except ValueError as e:
                errors.append(f"{where}: {e}")
                continue
            if (producer, run_id) != (run["producer_id"], run["run_id"]) or run.get("project") not in (None, project):
                errors.append(f"{where}: the reference does not match the run's project, producer_id, and run_id")
            if run["ref"] in seen:
                errors.append(f"{where}: cited twice")
            seen.add(run["ref"])
            for why in results.entry_problems(run):
                errors.append(f"{where}: {why}")
            ids = [a["id"] for a in run.get("artifacts") or []]
            if len(set(ids)) != len(ids):
                errors.append(f"{where}: duplicate artifact ids")
        exp = fm.get("experiment")
        if exp:
            for run in fm["runs"]:
                if run.get("experiment_id") != exp["id"]:
                    errors.append(f"{rel}: run {run['ref']} carries experiment_id {run.get('experiment_id')!r}, not the result's experiment {exp['id']!r}")
            if exp.get("aggregate"):
                covered = {rid for c in exp["aggregate"]["configurations"] for rid in c["run_ids"]}
                if covered != {r["run_id"] for r in fm["runs"]}:
                    errors.append(f"{rel}: the experiment's aggregate does not cover exactly the cited runs")
        for name in results.drift(fm, secs):
            errors.append(f"{rel}: ## {name} does not match a fresh render from frontmatter")
        if "Notes" not in secs:
            errors.append(f"{rel}: missing the human-owned ## Notes section")
        if _committed_result(store, rel) == fm:
            continue                                  # unchanged against the file on disk: its idea may have gone since
        try:
            idea_id, n = results.parse_tests(fm["tests"])
        except ValueError as e:
            errors.append(f"{rel}: {e}")
            continue
        why = results.idea_problem(store, idea_id, n)
        if why:
            errors.append(f"{rel}: tests {fm['tests']}: {why}")
    return errors


def check_result_evidence(kb, store, item) -> str | None:
    """An evidence item of kind `result` names a result record of this knowledge base."""
    rid = item.get("paper_id")
    if not isinstance(rid, str) or not results.is_result_id(rid) or store.read(results.rel_of(rid)) is None:
        return f"names an unknown result {rid!r}"
    return None


def _committed_result(store, rel: str) -> dict | None:
    text = store.read_committed(rel)
    if text is None:
        return None
    try:
        return results.parse(text)[0]
    except (ValueError, FrontmatterError):
        return None


def _committed_session(store, rel: str) -> dict | None:
    text = store.read_committed(rel)
    if text is None:
        return None
    try:
        return sessions.parse(text)[0]
    except (ValueError, FrontmatterError):
        return None


def _record(rel: str, fm: dict, sections: dict, present: set, store, old: dict | None) -> list[str]:
    errors = []
    if old is not None:
        errors += [f"{rel}: {why}" for why in model.history_problems(old, fm, _renaming(store))]
    iid = fm["idea_id"]
    if model.id_of(rel) != iid:
        errors.append(f"{rel}: file name does not match idea_id {iid!r}")
    if [v["version"] for v in fm["versions"]] != list(range(1, fm["version"])):
        errors.append(f"{rel}: versions must hold every earlier version, 1 to {fm['version'] - 1}, in order")
    bad = model.check_text(fm["title"], fm["statement"])
    if bad:
        errors.append(f"{rel}: {bad}")
    ids = [a["id"].lower() for a in fm["authors"]]
    for dup in sorted({i for i in ids if ids.count(i) > 1}):
        errors.append(f"{rel}: author {dup!r} is listed more than once; authors are unique by id")
    seen = set()
    fresh_links = new_entries(_list(old, "links"), fm["links"])       # a link whose target vanished later is not an error
    for link in fm["links"]:
        layer = model.link_layer(link)
        key = (link["idea"], link["relation"]) if layer == model.LOCAL else (link["idea"], link["relation"], layer)
        if key in seen:
            errors.append(f"{rel}: duplicate link {link['relation']} {link['idea']}")
        seen.add(key)
        if layer != model.LOCAL:        # an idea of an upstream: the layer must exist; the idea may not be in the mirror yet
            if link["relation"] != "contributed-as":
                errors.append(f"{rel}: only a contributed-as link names a layer, not {link['relation']} {link['idea']}")
            if link in fresh_links:
                try:
                    from acadus_kb import upstreams
                    upstreams.get_upstream(store.kb, layer)
                except Exception as e:
                    errors.append(f"{rel}: link to {link['idea']!r} in layer {layer!r}: {e}")
            continue
        if link["idea"] == iid:
            errors.append(f"{rel}: an idea cannot link to itself")
        elif link not in fresh_links:
            continue
        elif link["idea"] not in present:
            errors.append(f"{rel}: link names unknown idea {link['idea']!r}")
        elif link.get("version"):
            try:
                top = model.parse(store.read(model.rel_of(link["idea"])))[0].get("version")
            except (ValueError, FrontmatterError, TypeError):
                top = None
            if isinstance(top, int) and link["version"] > top:
                errors.append(f"{rel}: link to {link['idea']} names version {link['version']}, which does not exist")
    for name in model.drift(fm, sections):
        errors.append(f"{rel}: ## {name} does not match a fresh render from frontmatter")
    if "Notes" not in sections:
        errors.append(f"{rel}: missing the human-owned ## Notes section")
    return errors


def _proposals(store, changed) -> list[str]:
    """The patch of an open ideation proposal has its required keys and legal values."""
    from .contribute import PROPOSAL as CONTRIBUTE, sanitize_body
    from .proposals import KINDS_REQUIRED, patch_problem
    errors = []
    for rel in store.list("proposals/open", ".json"):
        if changed is not None and rel not in changed:
            continue
        data = store.read_json(rel)
        if isinstance(data, dict) and data.get("kind") == CONTRIBUTE and isinstance(data.get("patch"), dict):
            try:
                sanitize_body(data["patch"].get("body"))
            except KBError as e:
                errors.append(f"{rel}: {e}")
            continue
        if not isinstance(data, dict) or data.get("kind") not in KINDS_REQUIRED:
            continue
        why = patch_problem(data["kind"], data.get("patch"))
        if why:
            errors.append(f"{rel}: {why}")
    return errors
