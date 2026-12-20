"""Hosted KB folders: slugs, paths, creation, import, deletion, purging,
the snapshot tarball, and committing changes made through the web UI.

Every folder is `<data_dir>/kbs/<slug>`, and a path is only ever built from
a slug that passed `check_slug` (lowercase letters, digits, and inner
dashes, at most 64 characters), then checked to sit directly inside the
KBs folder. Nothing a request sends becomes a path any other way."""
from __future__ import annotations

import calendar
import gzip
import hashlib
import io
import os
import re
import secrets
import shutil
import subprocess
import tarfile
import time
from pathlib import Path

from .. import personal
from ..kb import KB, KBError
from .overlay import DbOverlayBackend

SLUG_RE = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?")
SNAPSHOT_EXCLUDE_TOP = {"overlay", ".acadus-kb"}
COPY_SKIP = {".env", ".git"}
STATE_KEEP = ("cache",)   # the derived caches worth keeping on import: text and PDFs cost time to fetch again


def check_slug(slug) -> str:
    if not isinstance(slug, str) or not SLUG_RE.fullmatch(slug):
        raise KBError("a KB slug is 1 to 64 lowercase letters, digits, and dashes, starting and ending with a letter or digit")
    return slug


def kb_folder(cfg, slug: str) -> Path:
    base = cfg.kbs_dir.resolve()
    path = (base / check_slug(slug)).resolve()
    if path.parent != base:
        raise KBError("a KB folder must sit directly inside the data dir's kbs/ folder")
    return path


def open_kb(cfg, db, kb_row: dict, user: str | None = None, kb_scope: int | None = None, upstreams: bool = True) -> KB:
    """The hosted KB with its personal state in the database. With `user`,
    the overlay serves that person only.

    An `[[upstreams]]` entry whose url names another KB on this server
    (`<public_base_url>/kb/<slug>`) is read in place, with no mirror:
    `kb.upstream_resolver` opens it for `user` when their role there is at
    least reader (and a KB-scoped token covers it), and returns None
    otherwise, so the layer reads as "not available to you". Without a user
    nothing resolves. An upstream KB is opened without upstreams of its own."""
    kb = KB(kb_folder(cfg, kb_row["slug"]))
    kb.personal_backend = DbOverlayBackend(db, kb_row["id"], bound_user=user)
    attach_cache(kb, db, kb_row, user, cfg.cache_max_record_kb * 1024)
    from .export import exporter
    kb.after_commit = lambda _sha, slug=kb_row["slug"]: exporter(cfg, db).notify(slug)
    if upstreams:
        kb.upstream_resolver = lambda up: resolve_upstream(cfg, db, up, user, kb_scope)
    return kb


def attach_cache(kb: KB, db, kb_row: dict, actor: str | None, max_bytes: int | None = None) -> None:
    """Gives a hosted KB the server's paper cache, in process. The KB's own
    `[cache]` backend is replaced (a hosted KB's config cannot point the
    server at a folder or another host); its `publish`, `near_hit`, and
    `near_hit_jaccard` stay in force, so a team can stop its cards being
    shared with `cache.publish = false`. Cards the actor pays for are
    published and credited to them."""
    from .cachestore import RECORD_MAX_BYTES, CacheStore, DbCacheBackend
    kb.config.set("cache.backend", "hosted")
    kb.hosted_cache = DbCacheBackend(CacheStore(db, max_bytes or RECORD_MAX_BYTES), actor,
                                     {"id": kb_row["id"], "slug": kb_row["slug"]})


def upstream_row(cfg, db, up) -> dict | None:
    """The kbs row an upstream names on this server, or None."""
    import sqlalchemy as sa
    from urllib.parse import urlsplit

    from . import db as D
    slug = up.hosted_slug()
    if not slug or not SLUG_RE.fullmatch(slug):
        return None
    mine, theirs = urlsplit(cfg.public_base_url), urlsplit(up.url or "")
    if (theirs.scheme, theirs.netloc.lower()) != (mine.scheme, mine.netloc.lower()):
        return None   # another server's KB: this one cannot answer for it
    with db.read() as con:
        return D.row_dict(con.execute(sa.select(D.kbs).where(D.kbs.c.slug == slug)).first())


def resolve_upstream(cfg, db, up, user: str | None, kb_scope: int | None = None):
    """The upstream's hosted KB for `user`, or None when they cannot read it."""
    from . import authz
    from .auth import find_user
    if not user:
        return None
    row = upstream_row(cfg, db, up)
    if row is None or (kb_scope is not None and kb_scope != row["id"]):
        return None
    with db.read() as con:
        person = find_user(con, user)
        if person is None:
            return None
        admin = bool(person["admin"]) or cfg.is_admin_email(person["email"]) or \
            (cfg.mode == "token" and person["email"] == cfg.token_user)
        role = authz.role_for(con, person, row["id"], admin)
    if role is None:
        return None
    return open_kb(cfg, db, row, user=user, upstreams=False)


def _git(root: Path, *args: str, check: bool = True, env: dict | None = None) -> subprocess.CompletedProcess:
    return subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True, check=check,
                          env=env, stdin=subprocess.DEVNULL)


def _git_identity(root: Path) -> None:
    for key, value in (("user.name", "acadus-kb server"), ("user.email", "acadus-kb@localhost")):
        if _git(root, "config", key, check=False).returncode:
            _git(root, "config", key, value)


def head(root: Path) -> str | None:
    r = _git(root, "rev-parse", "--verify", "-q", "HEAD", check=False)
    return r.stdout.strip() or None if r.returncode == 0 else None


# Creating ---------------------------------------------------------------------------------

def create_folder(cfg, slug: str, name: str, kind: str) -> Path:
    from ..init import init
    dest = kb_folder(cfg, slug)
    if dest.exists():
        raise KBError(f"{dest} already exists")
    cfg.kbs_dir.mkdir(parents=True, exist_ok=True)
    res = init(dest, name=name or slug, git=True, kind=kind)
    if not str(res.get("git", "")).startswith("initialized"):
        shutil.rmtree(dest, ignore_errors=True)
        raise KBError(f"could not create the KB's git repository: {res.get('git')}")
    return dest


def _symlinks(src: Path) -> list[str]:
    out = []
    for dirpath, dirnames, filenames in os.walk(src):
        rel = Path(dirpath).relative_to(src)
        if rel.parts[:1] == (".git",):
            continue
        for n in dirnames + filenames:
            if os.path.islink(os.path.join(dirpath, n)):
                out.append((rel / n).as_posix())
    return out


def _tree_links(root: Path) -> list[str]:
    """Paths in HEAD's tree that git stores as symbolic links (mode 120000).
    A checkout turns them into links that could point anywhere on the server."""
    r = _git(root, "ls-tree", "-r", "-z", "--full-tree", "HEAD", check=False)
    out = []
    for entry in r.stdout.split("\0"):
        meta, _, path = entry.partition("\t")
        if meta.split(" ")[:1] == ["120000"]:
            out.append(path)
    return out


def _env_path(path: str) -> bool:
    return any(p == ".env" or p.startswith(".env.") for p in path.split("/"))


def history_problems(root: Path, converting: bool) -> list[str]:
    """Why the history of a cloned KB may not be kept: a commit that touched
    `overlay/` or a `.env` file, and, for a personal KB becoming shared, any
    paper version with a `reading` block or non-empty `## Notes`, or a config
    with focus concepts (personal state an export would publish)."""
    from .. import recordtext
    from ..markdown import split_doc
    problems = []
    touched = _git(root, "-c", "core.quotePath=false", "log", "--all", "--format=", "--name-only", check=False).stdout
    paths = sorted({line for line in touched.splitlines() if line.strip()})
    bad = [p for p in paths if p.split("/")[0] == "overlay" or _env_path(p)]
    if bad:
        problems.append(f"commits touch {', '.join(bad[:5])}")
    if not converting:
        return problems
    objects = _git(root, "-c", "core.quotePath=false", "rev-list", "--objects", "--all", check=False).stdout
    blobs = [(sha, path) for sha, _, path in (line.partition(" ") for line in objects.splitlines())
             if path.startswith("papers/") and path.endswith(".md") or path == "acadus-kb.toml"]
    if not blobs:
        return problems
    r = subprocess.run(["git", "-C", str(root), "cat-file", "--batch"], input=("\n".join(s for s, _ in blobs) + "\n").encode(),
                       capture_output=True, stdin=None)
    data, pos, reading, notes, focus = r.stdout, 0, [], [], False
    for sha, path in blobs:
        header_end = data.index(b"\n", pos)
        size = int(data[pos:header_end].split()[2])
        text = data[header_end + 1:header_end + 1 + size].decode("utf-8", "replace")
        pos = header_end + 1 + size + 1
        if path == "acadus-kb.toml":
            focus = focus or bool(re.search(r"(?m)^\s*concepts\s*=\s*\[\s*[\"']", text))
            continue
        try:
            fm, _ = split_doc(text)
            parts = recordtext.split_notes(text)
        except Exception:
            continue
        if isinstance(fm, dict) and "reading" in fm:
            reading.append(path)
        if parts and parts[1].strip():
            notes.append(path)
    if reading:
        problems.append(f"{len(reading)} paper versions in the history have a reading block ({reading[0]})")
    if notes:
        problems.append(f"{len(notes)} paper versions in the history have notes ({notes[0]})")
    if focus:
        problems.append("acadus-kb.toml in the history lists focus concepts")
    return problems


def fresh_history(root: Path, message: str) -> str:
    """Replaces the repository's history with one commit holding HEAD's tree,
    deletes every other ref, and drops the old objects."""
    branch = _git(root, "symbolic-ref", "--short", "HEAD").stdout.strip()
    tree = _git(root, "rev-parse", "HEAD^{tree}").stdout.strip()
    new = _git(root, "commit-tree", tree, "-m", message).stdout.strip()
    _git(root, "update-ref", f"refs/heads/{branch}", new)
    for ref in _git(root, "for-each-ref", "--format=%(refname)").stdout.split():
        if ref != f"refs/heads/{branch}":
            _git(root, "update-ref", "-d", ref)
    _git(root, "reflog", "expire", "--expire=now", "--all", check=False)
    _git(root, "gc", "-q", "--prune=now", check=False)
    return new


def _uncommitted(src: Path, clone: Path) -> list[str]:
    """Files in the source that differ from its last commit, found by
    comparing with the fresh clone. No git command runs inside the source:
    its repository config can name filters and monitors that run commands."""
    tracked = {p for p in _git(clone, "ls-files", "-z").stdout.split("\0") if p}
    out = [p for p in sorted(tracked) if not (src / p).is_file() or (src / p).read_bytes() != (clone / p).read_bytes()]
    extra = []
    for dirpath, dirnames, filenames in os.walk(src):
        rel = Path(dirpath).relative_to(src)
        dirnames[:] = [d for d in dirnames if not (rel == Path(".") and d in (".git", ".acadus-kb"))]
        extra += [(rel / n).as_posix() for n in filenames if (rel / n).as_posix() not in tracked]
    if extra:
        r = subprocess.run(["git", "-C", str(clone), "check-ignore", "--no-index", "-z", "--stdin"], input="\0".join(extra),
                           capture_output=True, text=True)
        ignored = {p for p in r.stdout.split("\0") if p}
        out += sorted(p for p in extra if p not in ignored)
    return out


def _copy_state_caches(src: Path, dest: Path) -> None:
    for name in STATE_KEEP:
        s = src / ".acadus-kb" / name
        if s.is_dir() and not _symlinks(s):
            shutil.copytree(s, dest / ".acadus-kb" / name, symlinks=True, dirs_exist_ok=True)


def _ignore_private_dirs(root: Path) -> None:
    """Writes the `.gitignore` line of each private folder of the extensions the imported KB enables, and commits it
    when the repository already has a commit, so the hosted copy keeps those folders out of git as a local one does."""
    from .. import extensions
    kb = KB(root)
    added = [line for ext in extensions.enabled(kb) for line in extensions.ignore_private(kb, ext)]
    if added and head(root) is not None:
        _git(root, "add", ".gitignore")
        _git(root, "commit", "-q", "-m", "acadus-kb server: keep private folders out of git", check=False)


def import_folder(cfg, db, kb_id: int, slug: str, source: Path, kind: str, owner: str | None,
                  keep_history: bool = False) -> dict:
    """Copies an acadus-kb folder in as a hosted KB.

    A git repository is cloned, so only committed content comes over, and
    the source's hooks and git config (which can run commands) do not. A
    commit with a symbolic link in it is refused. A folder without git is
    copied (no symlinks allowed, no `.env`) and committed. Personal state
    then moves into the database: a personal KB imported as shared goes
    through M3's `kind set shared --owner`, and the owner's rows leave
    `overlay/personal.sqlite` for the database; a shared KB brings the rows
    of every person who has a server account. Either way the overlay file is
    deleted from the hosted copy.

    The hosted KB then starts with a fresh history: one commit holding the
    converted tree, because an export pushes the whole history and the old
    commits can hold the reading state and notes the conversion moved out.
    `keep_history` keeps the history instead, and is refused when the
    history touched `overlay/` or a `.env`, or (for a personal KB becoming
    shared) holds reading blocks, notes, or focus concepts.

    `kb_id` is the KB's row, registered before the folder exists, so two
    imports of one slug cannot both get this far."""
    src = Path(source).expanduser().resolve()
    if not (src / "acadus-kb.toml").is_file():
        raise KBError(f"{src} is not an acadus-kb folder (no acadus-kb.toml)")
    links = _symlinks(src)
    if links:
        raise KBError(f"{src} contains symbolic links, which a hosted KB may not have: {', '.join(links[:5])}")
    src_kind = KB(src).kind
    if src_kind == "shared" and kind == "personal":
        raise KBError("this folder is a shared KB; import it as shared, or convert it with `kind set personal` first")
    if kind == "shared" and src_kind == "personal" and not owner:
        raise KBError("importing a personal KB as shared needs --owner EMAIL: the person whose reading state moves into the server")
    dest = kb_folder(cfg, slug)
    if dest.exists():
        raise KBError(f"{dest} already exists")
    cfg.kbs_dir.mkdir(parents=True, exist_ok=True)
    tmp = cfg.kbs_dir / f".import-{slug}-{secrets.token_hex(4)}"
    info: dict = {"source": str(src), "source_kind": src_kind, "kind": kind}
    moved_in = False
    try:
        if (src / ".git").exists():
            r = subprocess.run(["git", "clone", "-q", "--no-hardlinks", "--", str(src), str(tmp)],
                               capture_output=True, text=True, stdin=subprocess.DEVNULL)
            if r.returncode:
                raise KBError(f"git clone failed: {r.stderr.strip()[:300]}")
            _git(tmp, "remote", "remove", "origin", check=False)
            dirty = _uncommitted(src, tmp)
            if dirty:
                info["not_imported_uncommitted"] = dirty[:50]
            if head(tmp) is None:
                raise KBError(f"{src} is a git repository without commits")
            links = _tree_links(tmp) or _symlinks(tmp)
            if links:
                raise KBError(f"{src}'s last commit contains symbolic links, which a hosted KB may not have: "
                              f"{', '.join(links[:5])}")
            if keep_history:
                problems = history_problems(tmp, converting=kind == "shared" and src_kind == "personal")
                if problems:
                    raise KBError("--keep-history refused, because an export would publish the old commits: "
                                  + "; ".join(problems) + ". Import without --keep-history to start a fresh history")
                info["history"] = "kept"
        else:
            from .. import extensions
            private = set(extensions.private_dirs(KB(src)))     # not copied: a private folder never depends on .gitignore
            shutil.copytree(src, tmp, symlinks=True,
                            ignore=lambda d, names: [n for n in names if n in COPY_SKIP or
                                                     (Path(d) == src and (n == ".acadus-kb" or n in private))])
            _git(tmp, "init", "-q")
        _git_identity(tmp)
        _ignore_private_dirs(tmp)
        _copy_state_caches(src, tmp)
        if head(tmp) is None:
            _git(tmp, "add", "-A")
            _git(tmp, "commit", "-q", "-m", "acadus-kb server: import")
        os.replace(tmp, dest)
        moved_in = True
        kb = KB(dest)
        backend = DbOverlayBackend(db, kb_id)
        file_overlay = personal.SqliteOverlayBackend(personal.overlay_path(kb))
        if kind == "shared" and src_kind == "personal":
            from ..convert import to_shared
            res = to_shared(kb, owner)
            info["converted"] = {k: res[k] for k in ("reading_moved", "notes_moved", "focus_concepts_moved")}
            movers = [personal.user_email(owner)]
            others = [u for u in file_overlay.users() if u not in movers]
            if others:
                info["overlay_not_imported"] = others
        elif kind == "shared":
            # The source's overlay file is ignored by git, so the clone has none: read it in place.
            file_overlay = personal.SqliteOverlayBackend(personal.overlay_path(KB(src)))
            movers = file_overlay.users()
        else:
            movers = []
        if movers:
            moved, skipped = {}, []
            from .auth import find_user
            for email in movers:
                with db.read() as con:
                    known = find_user(con, email) is not None
                if known:
                    moved[email] = backend.import_from(file_overlay, email)
                else:
                    skipped.append(email)
            info["overlay_moved"] = moved
            if skipped:
                info["overlay_not_imported"] = sorted(set(info.get("overlay_not_imported", [])) | set(skipped))
        if kind == "shared":
            hosted = personal.overlay_path(kb)
            if hosted.exists():
                hosted.unlink()
                try:
                    hosted.parent.rmdir()
                except OSError:
                    pass
            personal.ignore_overlay(kb)
            if _git(dest, "status", "--porcelain", check=False).stdout.strip():
                _git(dest, "add", "-A")
                _git(dest, "commit", "-q", "-m", "acadus-kb server: keep overlay/ out of git", check=False)
        if not keep_history:
            fresh_history(dest, f"acadus-kb server: import {slug}")
            info["history"] = "fresh"
        info["head"] = head(dest)
        return info
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        if moved_in:
            shutil.rmtree(dest, ignore_errors=True)
        raise


def delete_folder(cfg, slug: str) -> Path | None:
    """Moves the folder to `<data_dir>/deleted/` (an admin can restore it by
    hand; nothing personal is in it, since a shared KB's overlay is in the
    database and goes with the KB's rows)."""
    src = kb_folder(cfg, slug)
    if not src.exists():
        return None
    trash = cfg.deleted_dir
    trash.mkdir(parents=True, exist_ok=True)
    dest = trash / f"{slug}-{time.strftime('%Y%m%dT%H%M%S', time.gmtime())}-{secrets.token_hex(3)}"
    os.replace(src, dest)
    shutil.rmtree(cfg.snapshots_dir / slug, ignore_errors=True)
    return dest


DELETED_RE = re.compile(r"(?P<slug>.+)-(?P<at>\d{8}T\d{6})-[0-9a-f]{6}")


def deleted_folders(cfg) -> list[tuple[Path, float]]:
    """(folder, deletion time as epoch seconds) for each folder in deleted/."""
    out = []
    if not cfg.deleted_dir.is_dir():
        return out
    for d in sorted(cfg.deleted_dir.iterdir()):
        if not d.is_dir() or d.is_symlink():
            continue
        m = DELETED_RE.fullmatch(d.name)
        try:
            at = calendar.timegm(time.strptime(m.group("at"), "%Y%m%dT%H%M%S")) if m else d.stat().st_mtime
        except (ValueError, OSError):
            at = d.stat().st_mtime
        out.append((d, at))
    return out


def purge_deleted(cfg, older_than_days: float | None = None) -> list[str]:
    """Removes folders of deleted KBs; with `older_than_days`, only those
    deleted at least that many days ago. Returns the folder names removed."""
    cutoff = time.time() - older_than_days * 86400 if older_than_days is not None else None
    removed = []
    for d, at in deleted_folders(cfg):
        if cutoff is None or at <= cutoff:
            shutil.rmtree(d)
            removed.append(d.name)
    return removed


# Web edits ---------------------------------------------------------------------------------

def commit_changes(kb, message: str) -> str | None:
    """Commits what an in-process write (a proposal decision, team notes, a
    proposal filed over MCP) changed in the record folders, so the snapshot
    and the export see it. Personal state is never in those folders in a
    shared KB. Skipped while another writer holds the KB's lock: its own
    commit picks the change up. A KB opened by `open_kb` then schedules its
    git export (`export.Exporter`)."""
    from ..kb import Lock
    from ..team import owned_paths
    paths = [p for p in owned_paths(kb) if (kb.root / p).exists()]
    if not paths or not kb.is_git():
        return None
    try:
        with Lock(kb, "web-commit"):
            if not _git(kb.root, "status", "--porcelain", "--", *paths, check=False).stdout.strip():
                return None
            _git_identity(kb.root)
            _git(kb.root, "add", "-A", "--", *paths)
            _git(kb.root, "commit", "-q", "-m", message, check=False)
            sha = head(kb.root)
    except KBError:
        return None
    hook = getattr(kb, "after_commit", None)
    if hook is not None and sha:
        hook(sha)   # the debounced git export
    return sha


# Snapshot ----------------------------------------------------------------------------------

def snapshot_excluded(name: str, private: tuple = ()) -> bool:
    """Whether a path of the tree stays out of a snapshot. `private` names top-level folders of installed
    extensions whose records only some people may read."""
    parts = [p for p in name.split("/") if p not in ("", ".")]
    if not parts:
        return False
    return parts[0] in SNAPSHOT_EXCLUDE_TOP or parts[0] in private or any(p == ".env" or p.startswith(".env.") for p in parts) or ".." in parts


def enabled_private_dirs(root: Path) -> tuple[str, ...]:
    """The private folders of the extensions the KB at `root` enables, which are the ones its snapshot leaves out.
    A KB that enables nothing has none, so its snapshot, name, and ETag are what they were before extensions existed
    and a `transcripts/` folder it commits for its own reasons stays in. When the config cannot be read, every
    installed extension's private folders are left out."""
    from .. import extensions
    from ..kb import KB
    try:
        return extensions.private_dirs(KB(root))
    except Exception:
        return extensions.installed_private_dirs()


def snapshot_tag(root: Path | None = None, sha: str | None = None) -> str:
    """What the snapshot's file name and ETag carry for the private folders left out of it: a digest of the enabled
    extensions' private folders that are present at the top level of the commit being archived (`git ls-tree`). The
    name and the ETag change only when the snapshot's content does, so an older cached tarball that holds such a folder
    is never served for the same commit, and a KB that enables nothing keeps the names it has always had."""
    private = enabled_private_dirs(root) if root is not None else ()
    if not private or root is None:
        return ""
    sha = sha or head(root)
    if sha is None:
        return ""
    out = subprocess.run(["git", "-C", str(root), "ls-tree", "--name-only", sha], capture_output=True, text=True,
                         stdin=subprocess.DEVNULL)
    present = sorted(set(out.stdout.splitlines()) & set(private)) if out.returncode == 0 else []
    return "-" + hashlib.sha256("\0".join(present).encode()).hexdigest()[:8] if present else ""


def cached_snapshot(cfg, slug: str, root: Path) -> tuple[str, Path]:
    """(HEAD sha, the snapshot file for it) from `<data_dir>/snapshots/<slug>/`,
    built once per commit; older files for the KB are removed."""
    sha = head(root)
    if sha is None:
        raise KBError("this KB has no commits yet")
    private = enabled_private_dirs(root)
    tag = snapshot_tag(root, sha)
    folder = cfg.snapshots_dir / check_slug(slug)
    path = folder / f"{sha}{tag}.tar.gz"
    if not path.is_file():
        folder.mkdir(parents=True, exist_ok=True)
        built_sha, data = snapshot(root, sha, private)
        tmp = folder / f".{built_sha}-{secrets.token_hex(4)}.tmp"
        tmp.write_bytes(data)
        os.replace(tmp, folder / f"{built_sha}{tag}.tar.gz")
        path = folder / f"{built_sha}{tag}.tar.gz"
        sha = built_sha
        for old in folder.iterdir():
            if old.name != path.name and not old.name.startswith("."):
                old.unlink(missing_ok=True)
    return sha, path


def snapshot(root: Path, sha: str | None = None, private: tuple = ()) -> tuple[str, bytes]:
    """(HEAD sha, a gzipped tarball of the committed tree at HEAD) without
    `overlay/`, `.acadus-kb/`, any `.env`, or links, even when one of them
    was committed by mistake. The archive is deterministic for a commit."""
    sha = sha or head(root)
    if sha is None:
        raise KBError("this KB has no commits yet")
    raw = subprocess.run(["git", "-C", str(root), "archive", "--format=tar", sha], capture_output=True, check=True,
                         stdin=subprocess.DEVNULL).stdout
    out = io.BytesIO()
    with gzip.GzipFile(fileobj=out, mode="wb", mtime=0) as gz, \
            tarfile.open(fileobj=io.BytesIO(raw), mode="r:") as src, \
            tarfile.open(fileobj=gz, mode="w", format=tarfile.PAX_FORMAT) as dst:
        for m in src:
            if snapshot_excluded(m.name, private) or not (m.isfile() or m.isdir()):
                continue
            m.uname = m.gname = ""
            m.uid = m.gid = 0
            dst.addfile(m, src.extractfile(m) if m.isfile() else None)
    return sha, out.getvalue()
