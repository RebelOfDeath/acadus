"""Subscriptions: other knowledge bases this one reads next to its own.

`[[upstreams]]` in acadus-kb.toml names each one (`name`, a hosted KB `url`
or a local `path`, and `token_env`). `acadus-kb pull` fetches a snapshot of
the upstream's committed content into `.acadus-kb/upstreams/<name>/`, a
mirror that is derived state and never committed, and builds its index with
the ordinary indexer. Read commands never pull; they use the mirror as it is,
so everything works offline once a mirror exists.

A pull writes into a temporary folder and swaps it into place with a rename,
so an interrupted or failed pull leaves the previous mirror usable. What it
records about the upstream (ETag, time, HEAD) goes to
`.acadus-kb/upstreams/<name>.json`.

The tarball comes from outside, so it is never trusted: only regular files
under a short allow-list of folders are written, a link or a path that leaves
the mirror stops the pull, and the download and the unpacked size are capped
(`federation.upstreams_max_mb`). The token is read from the environment
variable that `token_env` names, sent only as a bearer header, and never
written to disk, a log, or an error message.

A server that hosts the upstream itself sets `kb.upstream_resolver`; then no
mirror exists and `layer_kb` asks the resolver (which applies the acting
user's role) for the upstream's KB."""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import tarfile
import tempfile
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

from .kb import KB, KBError
from .util import atomic_write, now_utc

UPSTREAMS_DIR = "upstreams"
LOCAL = "local"
NAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,39}$")
RESERVED = {LOCAL, "all"}
# What a mirror keeps from a snapshot: the records, the vocabulary, resolved proposals (for timelines),
# and the config (for the KB's kind). Everything else (overlay/, .env, prompts, inbox) is dropped. The public
# record folders of the extensions the pulling KB enables are kept too (`keep_dirs`); a KB that enables none keeps what
# main kept.
KEEP_FILES = ("acadus-kb.toml",)
KEEP_DIRS = ("papers/", "concepts/", "challenges/", "registry/", "proposals/resolved/")
DROP_FILES = ("registry/sources.json",)
MAX_FILES = 200_000
LOOPBACK = {"127.0.0.1", "localhost", "::1", "[::1]"}
CONNECT_TIMEOUT_S = 10
READ_TIMEOUT_S = 60


class UnsafeArchive(KBError):
    """A snapshot that holds a path outside the mirror, or too much."""


@dataclass(frozen=True)
class Upstream:
    name: str
    url: str | None = None
    path: str | None = None
    token_env: str | None = None
    max_mb: float | None = None

    @property
    def alias(self) -> str:
        """The schema name the `sql` tool attaches this mirror under."""
        return "up_" + self.name.replace("-", "_")

    @property
    def source(self) -> str:
        return self.url or self.path or ""

    @property
    def snapshot_url(self) -> str:
        return self.url.rstrip("/") + "/api/snapshot"

    def hosted_slug(self) -> str | None:
        """`hall` for `https://host/kb/hall`: what a server that hosts the
        upstream itself looks up."""
        if not self.url:
            return None
        parts = [p for p in urlsplit(self.url).path.split("/") if p]
        return parts[parts.index("kb") + 1] if "kb" in parts[:-1] else None


# Config ------------------------------------------------------------------------------

def has_upstreams(kb) -> bool:
    return bool(kb.config.get("upstreams"))


def _check_url(label: str, url: str) -> None:
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise KBError(f"{label}: url must be an http or https URL, not {parts.scheme or url!r}")
    if parts.username or parts.password or parts.query or parts.fragment:
        raise KBError(f"{label}: url must not carry credentials, a query, or a fragment; "
                      "name the token's environment variable in token_env instead")
    if parts.scheme == "http" and parts.hostname not in LOOPBACK:
        raise KBError(f"{label}: a token must not travel over plain http; use an https URL "
                      "(http is accepted only for a loopback address)")


def upstream_list(kb) -> list[Upstream]:
    """The configured upstreams, validated. A bad entry is an error that
    names it; reads of a KB with no `[[upstreams]]` never reach this."""
    raw = kb.config.get("upstreams") or []
    if not isinstance(raw, list):
        raise KBError("upstreams must be an array of tables: [[upstreams]]")
    cap = float(kb.config.get("federation.upstreams_max_mb") or 500)
    out: list[Upstream] = []
    names, aliases = set(), set()
    for i, e in enumerate(raw, 1):
        label = f"upstreams entry {i}"
        if not isinstance(e, dict):
            raise KBError(f"{label} must be a table")
        name = e.get("name")
        if not isinstance(name, str) or not NAME_RE.match(name):
            raise KBError(f"{label}: name must be lower-case letters, digits, hyphens, and underscores "
                          f"(at most 40, starting with a letter or digit), not {name!r}")
        label = f"upstream {name!r}"
        if name in RESERVED:
            raise KBError(f"{label}: the names {', '.join(sorted(RESERVED))} are reserved for layer selection")
        if name in names:
            raise KBError(f"{label} is listed twice")
        url, path = e.get("url") or None, e.get("path") or None
        if bool(url) == bool(path):
            raise KBError(f"{label}: give exactly one of url (a hosted knowledge base) or path (a local folder)")
        if url:
            if not isinstance(url, str):
                raise KBError(f"{label}: url must be a string")
            _check_url(label, url)
        token_env = e.get("token_env") or None
        if token_env is not None and (not isinstance(token_env, str) or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", token_env)):
            raise KBError(f"{label}: token_env must be the name of an environment variable, not the token itself")
        max_mb = e.get("max_mb")
        if max_mb is not None and not (isinstance(max_mb, (int, float)) and max_mb > 0):
            raise KBError(f"{label}: max_mb must be a positive number")
        up = Upstream(name, url, str(path) if path else None, token_env, float(max_mb) if max_mb else cap)
        if up.alias in aliases:
            raise KBError(f"{label}: its SQL schema name {up.alias} collides with another upstream (hyphens become underscores)")
        names.add(name)
        aliases.add(up.alias)
        out.append(up)
    return out


def get_upstream(kb, name: str) -> Upstream:
    for u in upstream_list(kb):
        if u.name == name:
            return u
    known = ", ".join(u.name for u in upstream_list(kb)) or "none"
    raise KBError(f"no upstream named {name!r} (this knowledge base subscribes to: {known})")


def token_for(up: Upstream) -> str | None:
    """The bearer token from the environment variable `token_env` names. The
    message for a missing one names the variable, never a value."""
    if not up.token_env:
        return None
    value = (os.environ.get(up.token_env) or "").strip()
    if not value:
        raise KBError(f"upstream {up.name!r}: the environment variable {up.token_env} is not set; "
                      "export the access token there (it is never read from the config file)")
    return value


# Layout ------------------------------------------------------------------------------

def upstreams_dir(kb) -> Path:
    return kb.state / UPSTREAMS_DIR


def mirror_root(kb, name: str) -> Path:
    if not NAME_RE.match(name):
        raise KBError(f"not an upstream name: {name!r}")
    return upstreams_dir(kb) / name


def meta_path(kb, name: str) -> Path:
    return upstreams_dir(kb) / f"{name}.json"


def read_meta(kb, name: str) -> dict:
    try:
        return json.loads(meta_path(kb, name).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def write_meta(kb, name: str, meta: dict) -> None:
    atomic_write(meta_path(kb, name), json.dumps(meta, indent=2, ensure_ascii=False, sort_keys=True) + "\n")


def recover(kb, name: str) -> None:
    """Puts back the previous mirror when a pull was killed between moving it
    aside and moving the new one in."""
    final = mirror_root(kb, name)
    if final.exists():
        return
    for old in sorted(upstreams_dir(kb).glob(f".old-{name}-*")):
        if old.is_dir():
            os.replace(old, final)
            return


def has_mirror(kb, name: str) -> bool:
    recover(kb, name)
    return (mirror_root(kb, name) / ".acadus-kb" / "index.sqlite").exists()


def mirror_kb(kb, name: str) -> KB | None:
    """The mirror as a KB (None when it was never pulled)."""
    return limited_mirror(kb, mirror_root(kb, name)) if has_mirror(kb, name) else None


def limited_mirror(kb, root: Path) -> KB:
    """A mirror's KB, with the extensions it uses limited to those the pulling `kb` enables: its own `acadus-kb.toml`
    (kept as the upstream wrote it) may enable more, and a plain KB's mirror must index, store, and answer as it did
    before extensions existed."""
    from . import extensions
    m = KB(root)
    m.extensions_limit = frozenset(e.name for e in extensions.enabled(kb))
    return m


def layer_kb(kb, name: str) -> KB:
    """The KB behind a layer: this one for `local`, a hosted upstream through
    the server's resolver, or the pulled mirror. KBError when there is none."""
    if name == LOCAL:
        return kb
    up = get_upstream(kb, name)
    if kb.upstream_resolver is not None:
        hosted = kb.upstream_resolver(up)
        if hosted is None:
            raise KBError(f"upstream {name!r} is not available to you")
        return hosted
    m = mirror_kb(kb, name)
    if m is None:
        raise KBError(f"upstream {name!r} has not been pulled yet; run `acadus-kb pull {name}`")
    return m


def status(kb, up: Upstream) -> dict:
    """What the mirror of `up` looks like now, for `pull --status`, the web
    UI, and the layer notes in query results."""
    meta = read_meta(kb, up.name)
    hosted = kb.upstream_resolver is not None
    pulled = hosted or has_mirror(kb, up.name)
    stale = meta.get("stale") or None
    out = {"name": up.name, "source": up.source, "hosted": hosted, "pulled": pulled,
           "pulled_at": meta.get("pulled_at"), "checked_at": meta.get("checked_at"), "etag": meta.get("etag"),
           "head": meta.get("head"), "stale": bool(stale), "stale_since": (stale or {}).get("since"),
           "stale_reason": (stale or {}).get("reason"), "last_error": meta.get("last_error"),
           "papers": meta.get("papers"), "concepts": meta.get("concepts"), "kind": meta.get("kind"),
           "bytes": meta.get("bytes")}
    kb_id = _upstream_id(kb, up, meta)
    if kb_id:
        out["id"] = kb_id        # only when the upstream has one, so the output for upstreams without ids is unchanged
    return out


def _upstream_id(kb, up: Upstream, meta: dict) -> str | None:
    """The `[kb] id` of the upstream: from the config its mirror kept (a pull keeps the snapshot's `acadus-kb.toml`), or, on a server
    that reads an upstream in place, from that KB's own config. A KB that enables no extension and has no id of its own
    has no use for the upstream's, so it sees none: its `upstreams` output and its doctor are what they were."""
    from . import extensions
    if not extensions.enabled(kb) and not kb.config.get("kb.id"):
        return None
    if kb.upstream_resolver is not None:
        try:
            hosted = kb.upstream_resolver(up)
            value = hosted.config.get("kb.id") if hosted is not None else None
        except Exception:
            return None
        return value if isinstance(value, str) and value else None
    from .config import CONFIG_NAME, Config
    try:                                        # the mirror keeps the upstream's own config, so even an unchanged pull has it
        value = Config.load(mirror_root(kb, up.name) / CONFIG_NAME).get("kb.id")
    except Exception:
        return None
    return value if isinstance(value, str) and value else None


def statuses(kb) -> list[dict]:
    return [status(kb, u) for u in upstream_list(kb)] if has_upstreams(kb) else []


# Layer selection ---------------------------------------------------------------------

@dataclass
class Selection:
    names: list[str]            # `local` first when selected, then upstream names in config order
    warnings: list[str]
    federated: bool             # the KB has upstreams, so results carry a layer

    @property
    def single(self) -> str | None:
        return self.names[0] if len(self.names) == 1 else None


def _tokens(layer) -> list[str]:
    if layer is None:
        return []
    items = [layer] if isinstance(layer, str) else list(layer)
    out = []
    for item in items:
        out += [t.strip() for t in str(item).split(",") if t.strip()]
    return out


def select_layers(kb, layer=None, default=None) -> Selection:
    """Resolves a layer argument: `local`, an upstream name, `all`, or a comma
    list or sequence of them. With none given, `default` (the tool context's
    layers) applies, and then `all` for a KB with upstreams and `local` for
    one without, so a KB with no upstreams behaves as it always has. A named
    upstream that has not been pulled is an error; one reached through `all`
    or the default is skipped with a warning. On the server, a hosted
    upstream the acting person cannot read is handled the same way: an
    error when named, skipped with a warning through `all`."""
    if not has_upstreams(kb):
        tokens = _tokens(layer) or _tokens(default)
        bad = [t for t in tokens if t not in (LOCAL, "all")]
        if bad:
            raise KBError(f"no upstream named {bad[0]!r}: this knowledge base has no [[upstreams]] in its config")
        return Selection([LOCAL], [], False)
    ups = upstream_list(kb)
    known = [u.name for u in ups]
    tokens = _tokens(layer) or _tokens(default)
    wanted: list[str] = []
    implicit: set[str] = set()
    for t in tokens or ["all"]:
        if t == "all":
            wanted += [LOCAL, *known]
            implicit |= set(known)
        elif t == LOCAL or t in known:
            wanted.append(t)
        else:
            raise KBError(f"no layer named {t!r}; the layers are local, {', '.join(known)}, and all")
    ordered = [n for n in [LOCAL, *known] if n in wanted]
    names, warnings = [], []
    for n in ordered:
        if n == LOCAL:
            names.append(n)
            continue
        up = next(u for u in ups if u.name == n)
        st = status(kb, up)
        if st["hosted"] and kb.upstream_resolver(up) is None:
            if n in implicit:
                warnings.append(f"upstream {n} is not available to you")
                continue
            raise KBError(f"upstream {n!r} is not available to you")
        if not st["pulled"]:
            if n in implicit:
                warnings.append(f"upstream {n} has not been pulled; run `acadus-kb pull {n}`")
                continue
            raise KBError(f"upstream {n!r} has not been pulled yet; run `acadus-kb pull {n}`")
        if st["stale"]:
            warnings.append(f"upstream {n}: access was lost on {(st['stale_since'] or '')[:10]} ({st['stale_reason']}); "
                            f"showing the copy pulled {(st['pulled_at'] or 'earlier')[:10]}")
        names.append(n)
    return Selection(names, warnings, True)


def layer_infos(kb, sel: Selection) -> list[dict]:
    """One entry per layer a result drew on, for the `layers` note."""
    out = []
    for n in sel.names:
        if n == LOCAL:
            out.append({"layer": LOCAL})
        else:
            st = status(kb, get_upstream(kb, n))
            out.append({"layer": n, "pulled_at": st["pulled_at"], "stale": st["stale"]})
    return out


# Pull --------------------------------------------------------------------------------

def _clean_name(name: str) -> str:
    """A tar member name, normalized, or UnsafeArchive when it could leave the mirror."""
    if "\x00" in name or "\\" in name or name.startswith("/") or re.match(r"^[A-Za-z]:", name):
        raise UnsafeArchive(f"the snapshot holds an unsafe path {name[:80]!r}")
    parts = [p for p in name.split("/") if p not in ("", ".")]
    if any(p == ".." for p in parts):
        raise UnsafeArchive(f"the snapshot holds a path that leaves the mirror: {name[:80]!r}")
    return "/".join(parts)


def keep_dirs(kb=None) -> tuple[str, ...]:
    """The folders a mirror keeps: the core's, then the public record folders of the extensions `kb` enables. A KB
    that enables nothing keeps the core's folders only, so its mirrors, its refetch decisions, and its layered reads
    are what they were before extensions existed. Without a KB, every installed extension counts (a reader that has
    no KB to ask). A private folder of any installed extension is never kept, whatever else claims it."""
    from . import extensions
    private = set(extensions.installed_private_dirs())
    exts = extensions.installed().values() if kb is None else extensions.enabled(kb)
    return KEEP_DIRS + tuple(f"{d}/" for e in exts for d in e.record_dirs if d not in private)


def keep_signature(kb=None) -> str:
    """What a pull records about the extension folders it kept, so enabling an extension later makes the next
    pull fetch the snapshot again instead of answering 'unchanged'. Empty when no enabled extension adds a folder."""
    extra = keep_dirs(kb)[len(KEEP_DIRS):]
    return hashlib.sha256("\0".join(extra).encode()).hexdigest()[:12] if extra else ""


def _wanted(rel: str, dirs: tuple[str, ...] | None = None) -> bool:
    return rel not in DROP_FILES and (rel in KEEP_FILES or any(rel.startswith(d) for d in (dirs or KEEP_DIRS)))


def extract_snapshot(tar_path: Path, dest: Path, max_bytes: int, kb=None) -> dict:
    """Unpacks the records of a snapshot into `dest`. Raises UnsafeArchive for
    a path outside `dest`, a size above `max_bytes`, or too many files; links,
    devices, and anything outside the allow-list are skipped, and never
    written, so nothing in the tarball can point the mirror at another place."""
    stats = {"files": 0, "bytes": 0, "skipped_links": 0, "ignored": 0}
    declared = 0
    keep = keep_dirs(kb)
    dest.mkdir(parents=True, exist_ok=True)
    root = dest.resolve()
    try:
        tar = tarfile.open(tar_path, "r:*")
    except (tarfile.TarError, OSError, EOFError) as e:
        raise KBError(f"the snapshot is not a readable tarball ({type(e).__name__})")
    with tar:
        try:
            for m in tar:
                rel = _clean_name(m.name)
                if not rel or m.isdir():
                    continue
                if m.issym() or m.islnk():
                    stats["skipped_links"] += 1
                    continue
                if not m.isreg():
                    stats["ignored"] += 1
                    continue
                declared += max(m.size, 0)
                if declared > max_bytes:
                    raise UnsafeArchive(f"the snapshot unpacks to more than {max_bytes // (1 << 20)} MB "
                                        "(federation.upstreams_max_mb)")
                if not _wanted(rel, keep):
                    stats["ignored"] += 1
                    continue
                stats["files"] += 1
                if stats["files"] > MAX_FILES:
                    raise UnsafeArchive(f"the snapshot holds more than {MAX_FILES} files")
                target = dest / rel
                if root not in target.resolve().parents:
                    raise UnsafeArchive(f"the snapshot holds a path that leaves the mirror: {rel[:80]!r}")
                target.parent.mkdir(parents=True, exist_ok=True)
                src = tar.extractfile(m)
                if src is None:
                    continue
                written = 0
                with src, open(target, "wb") as out:
                    while chunk := src.read(1 << 16):
                        written += len(chunk)
                        if stats["bytes"] + written > max_bytes:
                            raise UnsafeArchive(f"the snapshot unpacks to more than {max_bytes // (1 << 20)} MB "
                                                "(federation.upstreams_max_mb)")
                        out.write(chunk)
                stats["bytes"] += written
        except (tarfile.TarError, EOFError, OSError) as e:
            if isinstance(e, UnsafeArchive):
                raise
            raise KBError(f"the snapshot is damaged ({type(e).__name__})")
    return stats


def _strip_personal_state(root: Path) -> int:
    """A mirror holds no one's personal state. A snapshot of a personal KB
    carries its owner's `reading` blocks and notes, which are not the reader's
    to see. Each record is rewritten the way a shared KB keeps it: the `reading`
    block becomes a top-level `added_at` (the date the paper entered that KB,
    which timelines use) and the notes are emptied. The reader's own state on
    these papers comes from their overlay. An extension's record folders get the
    same rule through its `strip_personal` hook (ideation removes sessions and
    empties an idea's notes), and a file the hook cannot read is removed."""
    from . import recordtext
    from .config import CONFIG_NAME, Config
    cfg = Config.load(root / CONFIG_NAME)
    if (cfg.get("kb.kind") or "personal") == "shared":
        return 0
    changed = _strip_extension_files(root)
    for p in sorted((root / "papers").rglob("*.md")) if (root / "papers").is_dir() else []:
        text = p.read_text(encoding="utf-8")
        try:
            new = text
            if recordtext.reading_block(text) is not None:
                try:
                    new, _ = recordtext.swap_reading_for_added_at(text)
                except KBError:   # an unusual record: drop the block and the date, keeping neither
                    new = recordtext.drop_keys(text, ("reading", "added_at"))
            if recordtext.split_notes(new) is not None:
                new = recordtext.with_notes(new, "")
        except KBError:   # not a readable record: it could hold private text that cannot be separated, so it goes
            p.unlink()
            changed += 1
            continue
        if new != text:
            p.write_text(new, encoding="utf-8")
            changed += 1
    return changed


def _strip_extension_files(root: Path) -> int:
    """Runs each installed extension's `strip_personal` over the files of its record folders in a mirror of a
    personal KB, and over the resolved proposals of the kinds the extension adds (`proposals/resolved/*.json`), so a
    conversation quoted in one does not outlive the idea it became. A hook that raises on a file removes that file,
    since it may hold what cannot be separated."""
    from . import extensions
    changed = 0
    for ext in extensions.installed().values():
        if ext.strip_personal is None:
            continue
        kinds = set(ext.proposal_kinds)
        proposals = [p for p in sorted((root / "proposals" / "resolved").glob("*.json")) if p.is_file()] if kinds else []
        for p in proposals:
            try:
                kind = json.loads(p.read_text(encoding="utf-8")).get("kind")
            except (ValueError, AttributeError, OSError):
                continue
            if kind not in kinds:
                continue
            rel = p.relative_to(root).as_posix()
            try:
                text = p.read_text(encoding="utf-8")
                new = ext.strip_personal(rel, text)
            except Exception:
                new = None
            if new is None:
                p.unlink()
                changed += 1
            elif new != text:
                p.write_text(new, encoding="utf-8")
                changed += 1
        for d in ext.record_dirs:
            for p in sorted((root / d).rglob("*")) if (root / d).is_dir() else []:
                if not p.is_file():
                    continue
                rel = p.relative_to(root).as_posix()
                try:
                    text = p.read_text(encoding="utf-8")
                    new = ext.strip_personal(rel, text)
                except Exception:
                    new = None
                if new is None:
                    p.unlink()
                    changed += 1
                elif new != text:
                    p.write_text(new, encoding="utf-8")
                    changed += 1
    return changed


def _build_mirror(tmp: Path, kb=None) -> dict:
    """Checks that `tmp` is a knowledge base snapshot, strips personal state,
    and builds its index."""
    from . import index
    from .config import CONFIG_NAME, Config
    if not any((tmp / d).is_dir() for d in ("papers", "concepts", "registry")) and not (tmp / CONFIG_NAME).exists():
        raise KBError("the snapshot holds no acadus-kb content (no papers, concepts, registry, or acadus-kb.toml)")
    for d in ("papers", "concepts", "challenges"):
        (tmp / d).mkdir(exist_ok=True)
    _strip_personal_state(tmp)
    mkb = limited_mirror(kb, tmp) if kb is not None else KB(tmp)
    res = index.update(mkb, full=True)
    # The mirror's own config says whether it is shared or personal; keep that for the status line.
    kind = Config.load(tmp / CONFIG_NAME).get("kb.kind") or "personal"
    import sqlite3
    con = sqlite3.connect(mkb.index_path)
    try:
        con.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        papers = con.execute("SELECT count(*) FROM nodes WHERE kind = 'paper'").fetchone()[0]
        concepts = con.execute("SELECT count(*) FROM nodes WHERE kind = 'concept' AND status IS NOT 'stub'").fetchone()[0]
    finally:
        con.close()
    return {"papers": papers, "concepts": concepts, "kind": kind, "claims": res.get("claims")}


def _swap(tmp: Path, final: Path) -> None:
    """Moves `tmp` to `final`, keeping the old folder until the new one is in place."""
    old = None
    if final.exists():
        old = final.with_name(f".old-{final.name}-{os.getpid()}")
        shutil.rmtree(old, ignore_errors=True)
        os.replace(final, old)
    try:
        os.replace(tmp, final)
    except OSError:
        if old is not None:
            os.replace(old, final)
        raise
    if old is not None:
        shutil.rmtree(old, ignore_errors=True)


def _etag_head(etag: str | None) -> str | None:
    if not etag:
        return None
    return re.sub(r"^W/", "", etag.strip()).strip('"') or None


def _download(kb, up: Upstream, dest: Path, etag: str | None, offline: bool) -> dict:
    """Fetches the snapshot into `dest`. Returns {"status": "ok", "etag"} or {"status": "unchanged"}
    or {"status": "stale"|"failed", "reason"}. The token is read here and goes only into the header."""
    import requests
    if offline or kb.config.get("network.offline"):
        return {"status": "offline", "reason": "offline: the network is switched off"}
    token = token_for(up)
    headers = {"User-Agent": kb.config.get("network.user_agent") or "acadus-kb", "Accept": "application/x-tar, application/gzip, */*"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if etag:
        headers["If-None-Match"] = etag
    cap = int(up.max_mb * (1 << 20))
    host = urlsplit(up.url).netloc
    session = requests.Session()
    session.max_redirects = 3
    try:
        resp = session.get(up.snapshot_url, headers=headers, stream=True, timeout=(CONNECT_TIMEOUT_S, READ_TIMEOUT_S))
    except requests.RequestException as e:
        return {"status": "failed", "reason": f"could not reach {host}: {type(e).__name__}"}
    with resp:
        code = resp.status_code
        if code == 304:
            return {"status": "unchanged", "etag": etag}
        if code in (401, 403, 404):
            return {"status": "stale", "reason": f"{host} answered {code}"
                    + (" (the token is not accepted or cannot read this knowledge base)" if code != 404 else
                       " (the knowledge base is gone or this token cannot read it)")}
        if code != 200:
            return {"status": "failed", "reason": f"{host} answered {code}"}
        length = resp.headers.get("Content-Length")
        if length and length.isdigit() and int(length) > cap:
            return {"status": "failed", "reason": f"the snapshot is {int(length) // (1 << 20)} MB, above the "
                    f"{up.max_mb:g} MB cap (federation.upstreams_max_mb or this upstream's max_mb)"}
        size = 0
        try:
            with open(dest, "wb") as f:
                for chunk in resp.iter_content(1 << 16):
                    size += len(chunk)
                    if size > cap:
                        return {"status": "failed", "reason": f"the download passed the {up.max_mb:g} MB cap "
                                "(federation.upstreams_max_mb or this upstream's max_mb)"}
                    f.write(chunk)
        except requests.RequestException as e:
            return {"status": "failed", "reason": f"the download from {host} broke off: {type(e).__name__}"}
        return {"status": "ok", "etag": resp.headers.get("ETag")}


def _folder_snapshot(kb, up: Upstream, dest: Path, known_etag: str | None) -> dict:
    """A snapshot of a local folder. A git repository gives its committed
    state (`git archive HEAD`, the same as a hosted KB's snapshot); a plain
    folder gives its record files. The ETag is HEAD or a hash of the files."""
    src = Path(up.path).expanduser()
    src = src if src.is_absolute() else kb.root / src
    if not src.is_dir():
        return {"status": "failed", "reason": f"the folder {up.path} does not exist"}
    here, there = kb.root.resolve(), src.resolve()
    if there == here or kb.state.resolve() in (there, *there.parents):
        return {"status": "failed", "reason": "an upstream cannot be this knowledge base itself"}
    if (src / ".git").exists() and shutil.which("git"):
        head = subprocess.run(["git", "-C", str(src), "rev-parse", "HEAD"], capture_output=True, text=True)
        if head.returncode == 0:
            etag = f'"{head.stdout.strip()}"'
            if known_etag and etag == known_etag:
                return {"status": "unchanged", "etag": etag}
            r = subprocess.run(["git", "-C", str(src), "archive", "--format=tar", "-o", str(dest), "HEAD"],
                               capture_output=True, text=True)
            if r.returncode != 0:
                return {"status": "failed", "reason": "git archive failed: " + (r.stderr.strip().splitlines() or ["?"])[-1][:200]}
            return {"status": "ok", "etag": etag}
    files = []
    keep = keep_dirs(kb)
    for rel in sorted(p.relative_to(src).as_posix() for p in src.rglob("*") if p.is_file() and not p.is_symlink()):
        if _wanted(rel, keep):
            st = (src / rel).stat()
            files.append((rel, st.st_size, st.st_mtime_ns))
    digest = hashlib.sha256(json.dumps(files).encode()).hexdigest()
    etag = f'"{digest[:40]}"'
    if known_etag and etag == known_etag:
        return {"status": "unchanged", "etag": etag}
    with tarfile.open(dest, "w") as tar:
        for rel, _, _ in files:
            tar.add(src / rel, arcname=rel, recursive=False)
    return {"status": "ok", "etag": etag}


def _clear_leftovers(kb) -> None:
    for p in upstreams_dir(kb).glob(".tmp-*"):
        shutil.rmtree(p, ignore_errors=True) if p.is_dir() else p.unlink(missing_ok=True)


def pull_one(kb, up: Upstream, force: bool = False, offline: bool = False) -> dict:
    """Pulls one upstream. Always returns a result dict; only a configuration
    mistake (a missing token variable) raises KBError."""
    if kb.upstream_resolver is not None:
        return {"name": up.name, "status": "hosted", "reason": "this server reads the upstream directly; there is nothing to pull"}
    base = upstreams_dir(kb)
    base.mkdir(parents=True, exist_ok=True)
    recover(kb, up.name)
    meta = read_meta(kb, up.name)
    present = has_mirror(kb, up.name)
    etag = meta.get("etag") if present and not force and (meta.get("keep") or "") == keep_signature(kb) else None
    work = Path(tempfile.mkdtemp(prefix=f".tmp-{up.name}-", dir=base))
    tar_path = work / "snapshot.tar"
    tree = work / "tree"
    try:
        try:
            got = _download(kb, up, tar_path, etag, offline) if up.url else _folder_snapshot(kb, up, tar_path, etag)
        except KBError as e:  # a missing token variable: report it for this upstream and go on to the next
            got = {"status": "failed", "reason": str(e)}
        now = now_utc()
        if got["status"] == "unchanged":
            write_meta(kb, up.name, {**meta, "checked_at": now, "stale": None, "last_error": None})
            return {"name": up.name, "status": "unchanged", "etag": etag, "head": _etag_head(etag)}
        if got["status"] in ("stale", "failed", "offline"):
            if got["status"] == "stale" and present:
                write_meta(kb, up.name, {**meta, "checked_at": now,
                                         "stale": meta.get("stale") or {"since": now, "reason": got["reason"]}})
                return {"name": up.name, "status": "stale", "reason": got["reason"]}
            if got["status"] == "stale":
                got = {"status": "failed", "reason": got["reason"]}
            if present:
                write_meta(kb, up.name, {**meta, "checked_at": now, "last_error": got["reason"]})
            return {"name": up.name, "status": got["status"], "reason": got["reason"]}
        try:
            stats = extract_snapshot(tar_path, tree, int(up.max_mb * (1 << 20)), kb)
            info = _build_mirror(tree, kb)
        except KBError as e:
            if present:
                write_meta(kb, up.name, {**meta, "checked_at": now, "last_error": str(e)})
            return {"name": up.name, "status": "failed", "reason": str(e)}
        _swap(tree, mirror_root(kb, up.name))
        new_etag = got.get("etag")
        write_meta(kb, up.name, {"name": up.name, "source": up.source, "etag": new_etag, "head": _etag_head(new_etag),
                                 "pulled_at": now, "checked_at": now, "stale": None, "last_error": None,
                                 "papers": info["papers"], "concepts": info["concepts"], "kind": info["kind"],
                                 "bytes": stats["bytes"], **({"keep": keep_signature(kb)} if keep_signature(kb) else {})})
        res = {"name": up.name, "status": "pulled", "etag": new_etag, "head": _etag_head(new_etag),
               "papers": info["papers"], "concepts": info["concepts"], "files": stats["files"], "bytes": stats["bytes"]}
        if stats["skipped_links"]:
            res["skipped_links"] = stats["skipped_links"]
        return res
    finally:
        shutil.rmtree(work, ignore_errors=True)


def prune(kb) -> list[str]:
    """Deletes mirrors of upstreams that are no longer configured."""
    base = upstreams_dir(kb)
    if not base.is_dir():
        return []
    keep = {u.name for u in upstream_list(kb)} if has_upstreams(kb) else set()
    gone = []
    for p in sorted(base.iterdir()):
        if p.name.startswith("."):
            continue
        name = p.name[:-5] if p.suffix == ".json" else p.name
        if name in keep:
            continue
        shutil.rmtree(p, ignore_errors=True) if p.is_dir() else p.unlink(missing_ok=True)
        if name not in gone:
            gone.append(name)
    return gone


def pull(kb, name: str | None = None, force: bool = False, offline: bool = False) -> dict:
    """`acadus-kb pull [NAME]`: every upstream, or the named one. With no name
    it also removes the mirrors of upstreams no longer in the config."""
    from .kb import Lock
    ups = upstream_list(kb)
    if name is not None:
        ups = [get_upstream(kb, name)]
    if not ups and name is None and not upstreams_dir(kb).exists():
        return {"status": "nothing-to-do", "reason": "this knowledge base has no [[upstreams]]", "upstreams": []}
    with Lock(kb, "pull"):
        upstreams_dir(kb).mkdir(parents=True, exist_ok=True)
        _clear_leftovers(kb)
        results = [pull_one(kb, u, force=force, offline=offline) for u in ups]
        pruned = prune(kb) if name is None else []
    ok = all(r["status"] in ("pulled", "unchanged", "hosted") for r in results)
    return {"status": "success" if ok else "partial", "upstreams": results, "pruned": pruned,
            "pulled_at": now_utc() if any(r["status"] == "pulled" for r in results) else None}


def age_text(iso: str | None) -> str:
    if not iso:
        return "never"
    try:
        from datetime import datetime, timezone
        then = datetime.fromisoformat(iso.replace("Z", "+00:00"))
        hours = (datetime.now(timezone.utc) - then).total_seconds() / 3600
    except ValueError:
        return iso
    if hours < 1:
        return f"{max(1, int(hours * 60))} min ago"
    if hours < 48:
        return f"{int(hours)} h ago"
    return f"{int(hours / 24)} days ago"
