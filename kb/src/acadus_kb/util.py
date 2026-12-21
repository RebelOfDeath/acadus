"""Small pure helpers shared by every stage: hashing, time, normalization, JSON io."""
from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import tempfile
import unicodedata
from datetime import date, datetime, timezone
from pathlib import Path


def sha256_text(text: str) -> str:
    return "sha256:" + hashlib.sha256(text.encode("utf-8")).hexdigest()


def sha256_bytes(data: bytes) -> str:
    return "sha256:" + hashlib.sha256(data).hexdigest()


def short_hash(*parts: str, n: int = 6) -> str:
    """Lowercase base32 digest prefix, the id-suffix alphabet (a-z, 2-7)."""
    h = hashlib.sha256("\x1f".join(parts).encode("utf-8")).digest()
    return base64.b32encode(h).decode("ascii").lower()[:n]


def hex_hash(*parts: str, n: int = 6) -> str:
    return hashlib.sha256("\x1f".join(parts).encode("utf-8")).hexdigest()[:n]


def now_utc() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def today() -> str:
    """UTC, like every timestamp, so dates and timestamps compare cleanly."""
    return datetime.now(timezone.utc).date().isoformat()


def as_date(value) -> str | None:
    """Accepts a date, datetime, or ISO string and returns YYYY-MM-DD."""
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    m = re.match(r"(\d{4}-\d{2}-\d{2})", str(value))
    return m.group(1) if m else None


def normalize_label(text: str) -> str:
    """The registry key normalization: lower case, punctuation to spaces,
    and unicode folding so an en dash and a hyphen meet."""
    text = unicodedata.normalize("NFKD", text or "")
    text = "".join(c for c in text if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9\s]", " ", text.lower())).strip()


def slugify(label: str) -> str:
    return "-".join(re.findall(r"[a-z0-9]+", normalize_label(label))) or "untitled"


_QUOTES = str.maketrans({
    "‘": "'", "’": "'", "‚": "'", "‛": "'",
    "“": '"', "”": '"', "„": '"', "‟": '"',
    "‐": "-", "‑": "-", "‒": "-", "\u2013": "-", "\u2014": "-", "―": "-",
    " ": " ", "­": "",
})


def normalize_for_match(text: str) -> str:
    """Whitespace and case normalization for evidence presence checks. Also
    undoes the usual PDF-to-text damage: ligatures (NFKC), typographic quotes
    and dashes, soft hyphens, and words hyphenated across a line break."""
    text = unicodedata.normalize("NFKC", text or "").translate(_QUOTES)
    text = re.sub(r"(\w)-\s*\n\s*(\w)", r"\1\2", text)
    text = re.sub(r"[*_`#>|]", " ", text)
    return re.sub(r"\s+", " ", text).strip().lower()


def estimate_tokens(text: str) -> int:
    return max(1, len(text) // 4)


def load_json(path: Path, default=None):
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def dump_json(data) -> str:
    return json.dumps(data, indent=2, ensure_ascii=False, sort_keys=False) + "\n"


def atomic_write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def dedupe(items):
    return list(dict.fromkeys(items))


def first_author_surname(authors: list[str]) -> str:
    if not authors:
        return ""
    name = authors[0].strip()
    if "," in name:
        return name.split(",")[0].strip()
    return name.split()[-1] if name.split() else ""


def parse_budget(value, field: str = "budget") -> float:
    """A spend limit in USD, from a caller, a route body, a tool argument, or a config: a finite number of 0 or more.
    A string that reads as one is accepted (the config and the command line give strings); NaN, infinity, a negative
    number, a boolean, or anything else is a KBError that names `field`, so no limit can be a value every comparison
    answers 'fits' to."""
    import math
    from .kb import KBError
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        raise KBError(f"{field} must be a number of dollars, 0 or more, not {value!r}")
    try:
        number = float(value)
    except ValueError:
        raise KBError(f"{field} must be a number of dollars, 0 or more, not {value!r}") from None
    if not math.isfinite(number) or number < 0:
        raise KBError(f"{field} must be a finite number of dollars, 0 or more, not {value!r}")
    return number


def budget_arg(text: str) -> float:
    """argparse `type` for `--budget-usd`: `parse_budget`, with the refusal shown as a usage error."""
    import argparse
    from .kb import KBError
    try:
        return parse_budget(text, "--budget-usd")
    except KBError as e:
        raise argparse.ArgumentTypeError(str(e)) from None
