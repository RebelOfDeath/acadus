"""Hosted KB folders: slugs, paths, creation, import, deletion, and the
snapshot tarball.

Every folder is `<data_dir>/kbs/<slug>`, and a path is only ever built from
a slug that passed `check_slug` (lowercase letters, digits, and inner
dashes, at most 64 characters), then checked to sit directly inside the
KBs folder. Nothing a request sends becomes a path any other way."""
from __future__ import annotations

import gzip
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


def open_kb(cfg, db, kb_row: dict, user: str | None = None) -> KB:
    """The hosted KB with its personal state in the database. With `user`,
    the overlay serves that person only."""
    kb = KB(kb_folder(cfg, kb_row["slug"]))
    kb.personal_backend = DbOverlayBackend(db, kb_row["id"], bound_user=user)
    return kb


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


def import_folder(cfg, db, kb_id_for, slug: str, source: Path, kind: str, owner: str | None) -> dict:
    """Copies an acadus-kb folder in as a hosted KB.

    A git repository is cloned, so only committed content comes over, and
    the source's hooks and git config (which can run commands) do not. A
    folder without git is copied (no symlinks allowed, no `.env`) and
    committed. Personal state then moves into the database: a personal KB
    imported as shared goes through M3's `kind set shared --owner`, and the
    owner's rows leave `overlay/personal.sqlite` for the database; a shared
    KB brings the rows of every person who has a server account. Either way
    the overlay file is deleted from the hosted copy.

    `kb_id_for(dest)` registers the KB and returns its id once the folder
    is ready; it runs inside the import so a failure leaves neither."""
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
        else:
            shutil.copytree(src, tmp, symlinks=True,
                            ignore=lambda d, names: [n for n in names if n in COPY_SKIP or
                                                     (Path(d) == src and n == ".acadus-kb")])
            _git(tmp, "init", "-q")
        _git_identity(tmp)
        _copy_state_caches(src, tmp)
        if head(tmp) is None:
            _git(tmp, "add", "-A")
            _git(tmp, "commit", "-q", "-m", "acadus-kb server: import")
        os.replace(tmp, dest)
        moved_in = True
        kb = KB(dest)
        kb_id = kb_id_for(dest)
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
    trash = cfg.data_dir / "deleted"
    trash.mkdir(parents=True, exist_ok=True)
    dest = trash / f"{slug}-{time.strftime('%Y%m%dT%H%M%S', time.gmtime())}-{secrets.token_hex(3)}"
    os.replace(src, dest)
    return dest


# Snapshot ----------------------------------------------------------------------------------

def snapshot_excluded(name: str) -> bool:
    parts = [p for p in name.split("/") if p not in ("", ".")]
    if not parts:
        return False
    return parts[0] in SNAPSHOT_EXCLUDE_TOP or any(p == ".env" or p.startswith(".env.") for p in parts) or ".." in parts


def snapshot(root: Path) -> tuple[str, bytes]:
    """(HEAD sha, a gzipped tarball of the committed tree at HEAD) without
    `overlay/`, `.acadus-kb/`, any `.env`, or links, even when one of them
    was committed by mistake. The archive is deterministic for a commit."""
    sha = head(root)
    if sha is None:
        raise KBError("this KB has no commits yet")
    raw = subprocess.run(["git", "-C", str(root), "archive", "--format=tar", sha], capture_output=True, check=True,
                         stdin=subprocess.DEVNULL).stdout
    out = io.BytesIO()
    with gzip.GzipFile(fileobj=out, mode="wb", mtime=0) as gz, \
            tarfile.open(fileobj=io.BytesIO(raw), mode="r:") as src, \
            tarfile.open(fileobj=gz, mode="w", format=tarfile.PAX_FORMAT) as dst:
        for m in src:
            if snapshot_excluded(m.name) or not (m.isfile() or m.isdir()):
                continue
            m.uname = m.gname = ""
            m.uid = m.gid = 0
            dst.addfile(m, src.extractfile(m) if m.isfile() else None)
    return sha, out.getvalue()
