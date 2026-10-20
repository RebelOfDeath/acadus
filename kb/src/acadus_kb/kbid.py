"""The knowledge base identifier: `[kb] id` in acadus-kb.toml.

`kb-` and 26 characters of Crockford base32 (lower case, no i, l, o, u) from 128 random bits, for example
`kb-01jb3k9x4q8m2r7t5v6w0y1z2a`. It names the knowledge base, never its folder, server, or slug, so it survives a
move, a rename, a clone, and an export. It is written only when something needs it (`acadus-kb id --create`, or an
extension that links to this KB from outside, such as ideation's results), so a KB that never needs one keeps its
config exactly as it is."""
from __future__ import annotations

import re
import secrets
import shutil

from . import tomledit
from .config import CONFIG_NAME, Config
from .kb import KBError

ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz"      # Crockford base32, lower case
PREFIX = "kb-"
LENGTH = 26                                          # 26 x 5 bits = 130 bits; the first character carries 3 of them
ID_RE = re.compile(r"^kb-[0-9a-hjkmnp-tv-z]{26}$")


def valid(value) -> bool:
    return isinstance(value, str) and bool(ID_RE.match(value))


def generate() -> str:
    """A new id from 128 random bits."""
    n = secrets.randbits(128)
    chars = []
    for _ in range(LENGTH):
        chars.append(ALPHABET[n & 31])
        n >>= 5
    return PREFIX + "".join(reversed(chars))


def get(kb) -> str | None:
    """The id this KB's config holds (as written, so a malformed one is visible to `doctor`), or None."""
    value = kb.config.get("kb.id")
    return value if isinstance(value, str) and value.strip() else None


def _write(kb, value: str) -> None:
    path = kb.root / CONFIG_NAME
    text = path.read_bytes().decode("utf-8") if path.exists() else ""      # bytes: CRLF stays as it is
    try:
        edited = tomledit.set_value(text, "kb", "id", value)
    except tomledit.UnsafeEdit as e:
        raise KBError(f"acadus-kb.toml cannot be edited safely ({e}); the id is {value}: add `id = \"{value}\"` under "
                      f"[kb] by hand")
    atomic_write_bytes(path, edited)
    kb.config = Config.load(path)


def atomic_write_bytes(path, text: str) -> None:
    """Writes `text` exactly (no newline translation) through a temporary file."""
    import os
    import tempfile
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(text.encode("utf-8"))
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def config_clean(kb) -> bool | None:
    """True when git tracks `acadus-kb.toml` and it has no uncommitted change, False when it has one (or is not
    tracked), None when the KB is not a git repository (or git is missing)."""
    if not kb.is_git() or not shutil.which("git"):
        return None
    out = kb.git("status", "--porcelain", "--", CONFIG_NAME, check=False).stdout.strip()
    return not out


def commit_config(kb, message: str, was_clean: bool | None) -> dict:
    """Commits `acadus-kb.toml` alone (the way `kind set` commits its change) when the KB is a git repository and the
    file had no other uncommitted change before the id was written (`was_clean`, from `config_clean`). Otherwise says
    that the file must be committed for mirrors, the org server, and clones to see the id. Never raises."""
    if was_clean is None:
        return {"committed": False}
    note = (f"{CONFIG_NAME} has uncommitted changes of its own, so it was not committed; commit it so that mirrors, "
            f"the org server, and clones see the id")
    if not was_clean:
        return {"committed": False, "note": note}
    r = kb.git("add", "--", CONFIG_NAME, check=False)
    r = kb.git("commit", "-m", message, "--only", "--", CONFIG_NAME, check=False) if r.returncode == 0 else r
    if r.returncode != 0:
        return {"committed": False, "note": f"git could not commit {CONFIG_NAME} ({(r.stderr or r.stdout).strip()[:200]}); "
                                            f"commit it so that mirrors, the org server, and clones see the id"}
    return {"committed": True, "commit": kb.git("rev-parse", "HEAD", check=False).stdout.strip()}


def ensure(kb) -> str:
    """The KB's id, written first when it has none. Every other byte of acadus-kb.toml stays as it was. The caller
    holds the KB's lock when other writers may run."""
    current = get(kb)
    if current is None:
        value = generate()
        _write(kb, value)
        return value
    if not valid(current):
        raise KBError(f"[kb] id {current!r} is not a knowledge base id (kb- and 26 characters of 0-9 and a-z without "
                      f"i, l, o, u); `acadus-kb id --reset` writes a new one")
    return current


def reset(kb) -> str:
    """Gives this KB a new id, for a copy that became its own knowledge base."""
    value = generate()
    _write(kb, value)
    return value
