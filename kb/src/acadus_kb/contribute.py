"""`acadus-kb contribute` and `acadus-kb contributions`: sending a paper, a
concept, or a challenge from this knowledge base to one of its upstreams,
and seeing what became of it.

What a paper contribution carries, and nothing else:

- the record's metadata (work ids, title, authors, year, venue, URL,
  abstract), read from the record after `personal.strip_personal`, so no
  reading block, no `added_at`, and no notes; tags, the Zotero key, and the
  file hash stay here too, since they belong to this library;
- its card, as the card stage's raw output rebuilt from the record (the same
  rebuild `copy` uses), with the text hash and card version it was made
  from. It is published to the paper cache first when one is configured, so
  the upstream (and everyone else) can reuse it;
- team notes only with `--team-notes`: the person's own notes on the paper,
  shown in `--plan` before anything is sent;
- the PDF only with `--pdf FILE`.

A concept or challenge carries its label, aliases, definition, and its
parents (or scope concepts) by label, with the upstream slug each maps to
when an `exactMatch` mapping says so.

`--plan` shows the payload exactly as it would be sent. The payload is
checked here with the same `contributions.sanitize` the receiving side runs.

Transport: for a `url` upstream the payload goes to the server
(`POST <url>/api/contributions`, the bearer token from `token_env`), which
files it as the person the token belongs to. For a `path` upstream it is
filed straight into that folder under its lock, as the person `--user`,
`ACADUS_USER`, or the git email names.

An enabled extension can add kinds (`extensions.ContributionKind`); its own command calls
`contribute_extension`, which builds the extension's payload, runs the same checks and the same transport, and
logs the contribution like the others. After a pull, the extension's `followup` runs for each one the upstream
approved (ideation links the contributor's idea to the one that was created).

What was sent is listed in `.acadus-kb/contributions.json` (derived state,
never committed); `contributions` asks each upstream for the current status.
After a pull, an accepted concept or challenge gets an `exactMatch` mapping
to the entry the upstream created for it (`semapv:ManualMappingCuration`,
with the contributor as author)."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from urllib.parse import urlsplit

from .contributions import PDF_MAX, SOURCE_KEYS, ContributionError, sanitize
from .kb import KB, KBError, Lock, Store
from .util import dump_json, now_utc, today

LOG = "contributions.json"
WHAT = ("paper", "concept", "challenge")
NOT_SENT = ["reading status, priority, and dates", "personal notes (unless --team-notes)", "focus concepts", "tags",
            "the Zotero key and file hash", "links and claim links made in this knowledge base"]
CONNECT_TIMEOUT_S = 10
READ_TIMEOUT_S = 120


# The local list ------------------------------------------------------------------------------

def log_path(kb) -> Path:
    return kb.state / LOG


def read_log(kb) -> list[dict]:
    try:
        data = json.loads(log_path(kb).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [r for r in data if isinstance(r, dict)] if isinstance(data, list) else []


def _save_log(kb, rows: list[dict]) -> None:
    from .util import atomic_write
    atomic_write(log_path(kb), dump_json(rows))


def _remember(kb, entry: dict) -> None:
    rows = read_log(kb)
    key = (entry["upstream"], entry["kind"], entry["item"])
    rows = [r for r in rows if (r.get("upstream"), r.get("kind"), r.get("item")) != key or r.get("status") in
            ("approved", "rejected", "obsolete")] + [entry]
    _save_log(kb, rows)


# Payloads ------------------------------------------------------------------------------------

def paper_payload(kb, pid: str, team_notes: bool = False, pdf: str | None = None, user=None) -> tuple[dict, dict]:
    """(payload, local info) for one paper of this knowledge base."""
    from .llm import version_is_current
    from .markdown import split_doc
    from .mirrorcards import card_from_record
    from .personal import for_kb, strip_personal
    store = Store(kb)
    rel = store.paper_rel(pid)
    if rel is None:
        raise KBError(f"no paper {pid!r} in this knowledge base")
    text = store.read(rel)
    fm, body = split_doc(strip_personal(text))
    ids = fm.get("source_ids") or {}
    fields = {"source_ids": {k: str(ids[k]) for k in SOURCE_KEYS if ids.get(k)}, "title": fm.get("title") or "Untitled",
              "authors": list(fm.get("authors") or []), "year": fm.get("year"), "venue": fm.get("venue"),
              "url": fm.get("url"), "abstract": fm.get("abstract")}
    ex = fm.get("extraction") or {}
    st = (ex.get("stages") or {}).get("card")
    card = meta = None
    if st and ex.get("text_hash") and st.get("input") == ex["text_hash"] and ex.get("status") in ("full", "abstract-only"):
        card = card_from_record(fm, body, store)
        meta = {"text_hash": ex["text_hash"], "version": st["version"], "model": st.get("model"), "at": st.get("at"),
                "status": ex["status"]}
    notes = None
    if team_notes:
        notes = (for_kb(kb, user).get_notes(pid) or "").strip() or None
    pdf_info, pdf_path = None, None
    if pdf:
        pdf_path = Path(pdf).expanduser()
        if not pdf_path.is_file():
            raise KBError(f"no such file: {pdf}")
        data = pdf_path.read_bytes()
        if not data.startswith(b"%PDF-"):
            raise KBError(f"{pdf} is not a PDF")
        if len(data) > PDF_MAX:
            raise KBError(f"{pdf} is larger than {PDF_MAX // (1 << 20)} MB")
        pdf_info = {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}
    payload = {"format": 1, "kind": "paper", "paper": {"paper_id": pid, "fields": fields, "card": card, "card_meta": meta,
                                                       "team_notes": notes, "pdf": pdf_info}}
    current = bool(st) and version_is_current(kb, "card", st)
    return payload, {"fm": fm, "card_current": current, "pdf_path": pdf_path, "had_notes_flag": team_notes}


def entry_payload(kb, kind: str, slug: str, upstream: str) -> dict:
    """The payload for a concept or challenge: its registry entry, with each
    parent (or scope concept) by label and by the upstream slug an
    `exactMatch` mapping gives it."""
    from . import mappings
    store = Store(kb)
    entries = {e["slug"]: e for e in store.registry(kind)}
    e = entries.get(slug)
    if e is None:
        raise KBError(f"no {kind} {slug!r} in this knowledge base")
    rows = mappings.committed_rows(kb, upstream)
    mine = next((r for r in rows if r["subject_type"] == kind and r["subject_id"] == slug
                 and r["predicate_id"] == mappings.EXACT), None)
    if mine:
        raise KBError(f"{slug} is already mapped to {upstream}:{mine['object_id']} (same as); there is nothing to contribute")
    exact = {r["subject_id"]: r["object_id"] for r in rows if r["subject_type"] == "concept" and r["predicate_id"] == mappings.EXACT}
    concepts = {x["slug"]: x for x in store.registry("concept")}
    field = "parents" if kind == "concept" else "about"
    links = [{"label": (concepts.get(s) or {}).get("label") or s.replace("-", " "), "upstream": exact.get(s)}
             for s in e.get(field) or []]
    if not links:
        raise KBError(f"{slug} has no {field}; a {kind} is contributed with at least one, so the upstream can place it")
    return {"format": 1, "kind": kind, "entry": {"slug": slug, "label": e["label"], "aliases": list(e.get("aliases") or []),
                                                 "definition": e.get("definition") or "", field: links}}


# Reaching the upstream -----------------------------------------------------------------------

def _folder(kb, up) -> KB:
    src = Path(up.path).expanduser()
    src = src if src.is_absolute() else kb.root / src
    if not (src / "acadus-kb.toml").is_file():
        raise KBError(f"upstream {up.name!r}: {up.path} is not an acadus-kb folder")
    if src.resolve() == kb.root.resolve():
        raise KBError("an upstream cannot be this knowledge base itself")
    return KB(src.resolve())


def contributor_for(kb, user=None) -> str | None:
    """Who files into a folder upstream: --user, ACADUS_USER, or the git email."""
    import os
    from .mappings import approver
    from .personal import user_email
    return user_email(user) or user_email(os.environ.get("ACADUS_USER") or None) or approver(kb)


def _need_contributor(kb, user) -> str:
    who = contributor_for(kb, user)
    if not who:
        raise KBError("say who is contributing: --user EMAIL, ACADUS_USER, or `git config user.email` in this knowledge base")
    return who


def _hosted(kb) -> None:
    if kb.upstream_resolver is not None:
        raise KBError("this knowledge base is hosted on the server: contribute from its web UI (POST api/contribute)")


def _http(kb, up, method: str, path: str, **kw):
    import requests
    from .upstreams import token_for
    if kb.config.get("network.offline"):
        raise KBError("offline: the network is switched off (network.offline)")
    token = token_for(up)
    if not token:
        raise KBError(f"upstream {up.name!r} has no token_env: a server needs a personal access token to accept a contribution")
    host = urlsplit(up.url).netloc
    headers = {"Authorization": f"Bearer {token}", "User-Agent": kb.config.get("network.user_agent") or "acadus-kb"}
    try:
        resp = requests.request(method, up.url.rstrip("/") + path, headers=headers,
                                timeout=(CONNECT_TIMEOUT_S, READ_TIMEOUT_S), allow_redirects=False, **kw)
    except requests.RequestException as e:
        raise KBError(f"could not reach {host}: {type(e).__name__}")
    try:
        data = resp.json()
    except ValueError:
        data = {}
    if resp.status_code in (200, 201, 202):
        return data
    reason = data.get("error") if isinstance(data, dict) else None
    if resp.status_code == 401:
        raise KBError(f"{host} did not accept the token in ${up.token_env}")
    if resp.status_code == 403:
        raise KBError(f"{host} refused: {reason or 'your role does not allow this'} (contributing needs the contributor role)")
    if resp.status_code == 404:
        raise KBError(f"{host} answered 404: the knowledge base is gone, or this token cannot read it")
    raise KBError(f"{host} refused the contribution ({resp.status_code}): {reason or resp.reason}")


def _send_url(kb, up, clean: dict, pdf_path: Path | None) -> dict:
    if pdf_path is None:
        return _http(kb, up, "POST", "/api/contributions", json=clean)
    files = {"payload": (None, json.dumps(clean, ensure_ascii=False).encode("utf-8"), "application/json"),
             "pdf": (pdf_path.name, pdf_path.read_bytes(), "application/pdf")}
    return _http(kb, up, "POST", "/api/contributions", files=files)


def _publish(kb, info: dict, card: dict, user=None) -> dict:
    """Publishes the card to the paper cache before it is sent, when a cache
    is configured and publishing is on. Never fails the contribution."""
    from . import papercache as pc
    from .acquire import load_text
    from .llm import stage_version
    if (kb.config.get("cache.backend") or "none") == "none" or not kb.config.get("cache.publish", True):
        return {"status": "off"}
    if not info["card_current"]:
        return {"status": "skipped", "reason": "the card was made with another card prompt than this knowledge base uses now"}
    fm = info["fm"]
    text = load_text(kb, fm)
    if text is None:
        return {"status": "skipped", "reason": "the paper's text is not in this knowledge base's text cache"}
    ex = fm["extraction"]
    st = ex["stages"]["card"]
    record = pc.build_record(fm, text, ex["text_hash"], stage_version(kb, "card"), card, st.get("model"), None,
                             pc.producer_name(user), None)
    try:
        backend = pc.make_backend(kb)
        wrote = backend.publish(record) if backend is not None else False
    except Exception as e:  # a cache that cannot be written is a warning, as in the card stage
        return {"status": "failed", "reason": str(e)[:200]}
    return {"status": "published" if wrote else "already-cached"}


# Commands ------------------------------------------------------------------------------------

def contribute(kb, what: str, ref: str, to: str, team_notes: bool = False, pdf: str | None = None, plan: bool = False,
               user=None) -> dict:
    from .contributions import existing_paper, receive
    from .upstreams import get_upstream, layer_kb
    if what not in WHAT:
        raise KBError(f"contribute a paper, a concept, or a challenge, not {what!r}")
    _hosted(kb)
    up = get_upstream(kb, to)
    if what != "paper" and (team_notes or pdf):
        raise KBError("--team-notes and --pdf go with a paper")
    info: dict = {}
    if what == "paper":
        payload, info = paper_payload(kb, ref, team_notes=team_notes, pdf=pdf, user=user)
    else:
        payload = entry_payload(kb, what, ref, up.name)
    try:
        clean = sanitize(payload)
    except ContributionError as e:
        raise KBError(f"this contribution cannot be sent: {e}")
    target = _folder(kb, up) if up.path else None
    who = _need_contributor(kb, user) if target is not None else None
    out = {"to": up.name, "kind": what, "item": ref, "transport": "path" if target is not None else "url"}
    if plan:
        have = None
        if what == "paper":
            try:
                src = target or layer_kb(kb, up.name)
                have = existing_paper(src, Store(src), clean["paper"]["fields"])[0]
            except KBError:
                have = None
        p = clean.get("paper") or {}
        return {"status": "success", **out, "plan": {
            "contributor": who or f"the account of the token in ${up.token_env}", "payload": clean,
            "team_notes": p.get("team_notes"), "pdf": {"file": str(info["pdf_path"]), **p["pdf"]} if p.get("pdf") else None,
            "card": "sent" if p.get("card") else ("none" if what == "paper" else None),
            "upstream_has": have, "not_sent": NOT_SENT if what == "paper" else [],
            "cache_publish": what == "paper" and bool(p.get("card")) and (kb.config.get("cache.backend") or "none") != "none"
            and bool(kb.config.get("cache.publish", True))}}
    if what == "paper" and team_notes and not clean["paper"]["team_notes"]:
        out["note"] = "you have no notes on this paper, so no team notes were sent"
    if what == "paper" and clean["paper"]["card"] is not None:
        out["cache"] = _publish(kb, info, clean["paper"]["card"], who or contributor_for(kb, user))
    if target is not None:
        res = receive(target, clean, who, info.get("pdf_path"))
    else:
        res = _send_url(kb, up, clean, info.get("pdf_path"))
    status = "no-op" if res.get("status") == "no-op" else "success"
    state = res.get("state") or ("open" if status == "success" else "no-op")
    entry = {"upstream": up.name, "kind": what, "item": ref,
             "title": clean["paper"]["fields"]["title"] if what == "paper" else clean["entry"]["label"],
             "proposal": res.get("proposal"), "id": res.get("id"), "status": state, "sent_at": now_utc()}
    if state in ("open", "queued", "rejected"):
        _remember(kb, entry)
    return {**{k: v for k, v in res.items() if k not in ("status", "state")}, "status": status, **out, "state": state}


def contribute_extension(kb, extension: str, kind: str, ref: str, to: str, plan: bool = False, user=None, role=None) -> dict:
    """Sends what an enabled extension's contribution kind builds for `ref` to the upstream `to`. The payload is
    checked here with the same `contributions.sanitize` the receiving side runs (which refuses personal state and
    oversize text before the extension's own check)."""
    from . import extensions
    from .contributions import receive
    from .upstreams import get_upstream
    found = extensions.contribution_kind(kb, kind, extension)
    if found is None:
        raise KBError(f"the {extension} extension is not enabled here, or has no {kind!r} contribution")
    ext, ck = found
    _hosted(kb)
    up = get_upstream(kb, to)
    if not plan and ck.may is not None:
        ok, why = ck.may(kb, user, role, ref)
        if not ok:
            raise KBError(why)
    body, info = ck.build(kb, ref, up, plan)
    try:
        clean = sanitize({"format": 1, "kind": kind, "extension": ext.name, "body": body}, kb)
    except ContributionError as e:
        raise KBError(f"this contribution cannot be sent: {e}")
    target = _folder(kb, up) if up.path else None
    who = _need_contributor(kb, user) if target is not None else None
    out = {"to": up.name, "kind": kind, "item": ref, "transport": "path" if target is not None else "url"}
    if plan:
        return {"status": "success", **out, "plan": {
            "contributor": who or f"the account of the token in ${up.token_env}", "payload": clean, **(info or {})}}
    res = receive(target, clean, who) if target is not None else _send_url(kb, up, clean, None)
    status = "no-op" if res.get("status") == "no-op" else "success"
    state = res.get("state") or ("open" if status == "success" else "no-op")
    entry = {"upstream": up.name, "kind": kind, "item": ref, "extension": ext.name, "title": ck.title(clean["body"]),
             "proposal": res.get("proposal"), "id": res.get("id"), "status": state, "sent_at": now_utc(),
             **({"sent_version": (info or {}).get("version")} if (info or {}).get("version") else {})}
    if state in ("open", "queued", "rejected"):
        _remember(kb, entry)
    return {**{k: v for k, v in res.items() if k not in ("status", "state")}, "status": status, **out, "state": state}


def _remote_rows(kb, up, user=None) -> list[dict]:
    from .contributions import mine
    if up.path:
        target = _folder(kb, up)
        return mine(Store(target), _need_contributor(kb, user))
    return list((_http(kb, up, "GET", "/api/contributions") or {}).get("contributions") or [])


def contributions(kb, to: str | None = None, user=None, offline: bool = False) -> dict:
    """What this person sent to each upstream (or one) and its status, asked
    of the upstream; the local list stands in for one that cannot be reached."""
    from .upstreams import get_upstream, has_upstreams, upstream_list
    _hosted(kb)
    ups = [get_upstream(kb, to)] if to else (upstream_list(kb) if has_upstreams(kb) else [])
    log = read_log(kb)
    rows, warnings = [], []
    for up in ups:
        fetched = None
        if not (offline and up.url):
            try:
                fetched = _remote_rows(kb, up, user)
            except KBError as e:
                warnings.append(f"{up.name}: {e}; showing what this knowledge base last knew")
        if fetched is None:
            rows += [{**r, "known": "last known"} for r in log if r.get("upstream") == up.name]
            continue
        rows += [{"upstream": up.name, **r} for r in fetched]
        _update_log(kb, up.name, fetched)
    return {"status": "success", "contributions": rows, "warnings": warnings}


def _update_log(kb, name: str, fetched: list[dict]) -> None:
    rows = read_log(kb)
    by = {(r.get("kind"), r.get("item"), r.get("proposal")): r for r in fetched}
    changed = False
    for r in rows:
        if r.get("upstream") != name:
            continue
        got = by.get((r.get("kind"), r.get("item"), r.get("proposal")))
        if got and got.get("status") != r.get("status"):
            r["status"], r["result"] = got.get("status"), got.get("result") or {}
            changed = True
    if changed:
        _save_log(kb, rows)


# After a pull --------------------------------------------------------------------------------

def after_pull(kb, pulled: dict, user=None, offline: bool = False) -> dict:
    """For each concept or challenge this knowledge base contributed to an
    upstream that was just pulled: once the upstream accepted it and the
    mirror holds the entry, writes an `exactMatch` from the local entry to it
    (`mappings.write_rows`, `semapv:ManualMappingCuration`)."""
    names = {r["name"] for r in pulled.get("upstreams") or [] if r.get("status") in ("pulled", "unchanged")}
    log = read_log(kb)
    todo = sorted({r["upstream"] for r in log if r.get("upstream") in names and r.get("kind") in ("concept", "challenge")
                   and not r.get("mapped") and r.get("status") not in ("rejected", "obsolete")}
                  | {r["upstream"] for r in log if r.get("upstream") in names and r.get("extension") and not r.get("mapped")
                     and r.get("status") not in ("rejected", "obsolete")})
    if not todo:
        return {}
    from .upstreams import get_upstream
    out: dict = {"mapped": [], "waiting": [], "warnings": []}
    for name in todo:
        up = get_upstream(kb, name)
        if offline and up.url:
            continue
        try:
            fetched = _remote_rows(kb, up, user)
        except KBError as e:
            out["warnings"].append(f"{name}: {e}")
            continue
        _update_log(kb, name, fetched)
        for r in fetched:
            if r.get("kind") in ("concept", "challenge") and r.get("status") == "approved" and (r.get("result") or {}).get("slug"):
                res = record_mapping(kb, name, r["kind"], r["item"], r["result"]["slug"], r.get("proposal"), user)
                out["mapped" if res["status"] == "mapped" else "waiting"].append({"upstream": name, **res})
        _followups(kb, name, out)
    return {k: v for k, v in out.items() if v}


def _followups(kb, name: str, out: dict) -> None:
    """The `followup` of each extension contribution to `name` that the upstream approved and that is not done."""
    from . import extensions
    for r in read_log(kb):
        if r.get("upstream") != name or not r.get("extension") or r.get("mapped") or r.get("status") != "approved":
            continue
        ck = extensions.installed_contribution(r["extension"], r["kind"])
        if ck is None or ck.followup is None:
            continue
        try:
            res = ck.followup(kb, name, r, r.get("result") or {})
        except KBError as e:
            res = {"status": "waiting", "reason": str(e)}
        if res.get("status") == "linked":
            rows = read_log(kb)
            for row in rows:
                if (row.get("upstream"), row.get("kind"), row.get("item"), row.get("proposal")) == (name, r["kind"], r["item"], r.get("proposal")):
                    row["mapped"] = True
            _save_log(kb, rows)
        out.setdefault("linked" if res.get("status") == "linked" else "link_waiting", []).append(
            {"upstream": name, "subject_type": r["kind"], "subject_id": r["item"], **res})


def record_mapping(kb, upstream: str, kind: str, subject: str, target: str, proposal: str | None, user=None) -> dict:
    """The exactMatch from a contributed local entry to the upstream entry it
    became. A no-op when it exists; waits when the mirror does not hold the
    entry yet or the subject is gone here."""
    from . import mappings
    from .upstreams import layer_kb
    from .validate import Validator
    base = {"subject_id": subject, "subject_type": kind, "object_id": target}
    try:
        remote = mappings.registry_by_slug(layer_kb(kb, upstream), kind)
    except KBError as e:
        return {**base, "status": "waiting", "reason": str(e)}
    if target not in remote:
        return {**base, "status": "waiting", "reason": f"the {upstream} mirror does not hold {target} yet; pull again later"}
    with Lock(kb, "contributions mapping"):
        store = Store(kb)
        if subject not in {e["slug"] for e in store.registry(kind)}:
            return {**base, "status": "waiting", "reason": f"{subject} is no longer in this knowledge base"}
        rows = mappings.read_rows(store, upstream)
        if any(mappings.row_key(r) == (kind, subject, target) for r in rows):
            _mark_mapped(kb, upstream, kind, subject)
            return {**base, "status": "mapped", "note": "already mapped"}
        other = next((r for r in rows if r["subject_type"] == kind and r["subject_id"] == subject
                      and r["predicate_id"] == mappings.EXACT), None)
        if other:
            return {**base, "status": "waiting", "reason": f"{subject} already has an exactMatch, {upstream}:{other['object_id']}"}
        row = {"subject_id": subject, "predicate_id": mappings.EXACT, "object_id": target,
               "object_label": remote[target]["label"], "mapping_justification": mappings.MANUAL,
               "author_id": contributor_for(kb, user), "mapping_date": today(), "subject_type": kind,
               "comment": f"Contributed to {upstream} and accepted there" + (f" ({proposal})." if proposal else ".")}
        mappings.write_rows(store, upstream, [*rows, row])
        res = store.commit(Validator(kb))
        if res["status"] != "success":
            return {**base, "status": "waiting", "reason": "; ".join(res["errors"][:2])}
    _mark_mapped(kb, upstream, kind, subject)
    return {**base, "status": "mapped"}


def _mark_mapped(kb, upstream: str, kind: str, subject: str) -> None:
    rows = read_log(kb)
    for r in rows:
        if (r.get("upstream"), r.get("kind"), r.get("item")) == (upstream, kind, subject):
            r["mapped"] = True
    _save_log(kb, rows)
