"""Text fingerprints for the paper cache: a MinHash signature over word
5-shingles of the normalized text.

Two versions of one paper share most of their shingles, so the fraction of
equal signature slots estimates their Jaccard similarity. Only the signature
leaves the knowledge base: 128 numbers from which the text cannot be
rebuilt. The hash functions are derived from fixed strings with SHA-256 and
the shingles are hashed with BLAKE2b, so a signature is the same in every
process, on every machine, and in every Python version (Python's own
`hash()` is salted per process and is not used)."""
from __future__ import annotations

import base64
import hashlib
import re
import struct
from functools import lru_cache

from .util import normalize_for_match

PERMUTATIONS = 128
SHINGLE_WORDS = 5
KIND = f"minhash-{PERMUTATIONS}-w{SHINGLE_WORDS}-v1"
_PRIME = (1 << 61) - 1
_WORD = re.compile(r"[^\W_]+")


@lru_cache(maxsize=1)
def _coefficients() -> tuple[tuple[int, int], ...]:
    """(a, b) for h(x) = (a * x + b) mod p, one pair per permutation."""
    out = []
    for i in range(PERMUTATIONS):
        a = int.from_bytes(hashlib.sha256(f"acadus-minhash-a-{i}".encode()).digest()[:8], "big") % (_PRIME - 1) + 1
        b = int.from_bytes(hashlib.sha256(f"acadus-minhash-b-{i}".encode()).digest()[:8], "big") % _PRIME
        out.append((a, b))
    return tuple(out)


def words(text: str) -> list[str]:
    return _WORD.findall(normalize_for_match(text))


def shingle_hashes(text: str) -> set[int]:
    """Hashes of every run of five consecutive words. A text with fewer than
    five words is one shingle; a text with none has no fingerprint."""
    ws = words(text)
    if not ws:
        return set()
    runs = [" ".join(ws[i:i + SHINGLE_WORDS]) for i in range(max(1, len(ws) - SHINGLE_WORDS + 1))]
    return {int.from_bytes(hashlib.blake2b(r.encode(), digest_size=8).digest(), "big") % _PRIME for r in runs}


@lru_cache(maxsize=32)
def _signature(text: str) -> tuple[int, ...] | None:
    hashes = shingle_hashes(text)
    if not hashes:
        return None
    return tuple(min((a * x + b) % _PRIME for x in hashes) & 0xFFFFFFFF for a, b in _coefficients())


def fingerprint(text: str) -> dict | None:
    """{"kind", "signature"}, the signature as base64 of 128 big-endian
    32-bit integers, or None for a text with no words."""
    sig = _signature(text)
    if sig is None:
        return None
    return {"kind": KIND, "signature": base64.b64encode(struct.pack(f">{PERMUTATIONS}I", *sig)).decode("ascii")}


def decode(fp: dict | None) -> tuple[int, ...] | None:
    """The signature of a stored fingerprint, or None when it is absent,
    of another kind, or damaged."""
    if not isinstance(fp, dict) or fp.get("kind") != KIND:
        return None
    try:
        raw = base64.b64decode(fp.get("signature") or "", validate=True)
        return struct.unpack(f">{PERMUTATIONS}I", raw)
    except (ValueError, struct.error):
        return None


def jaccard(a: dict | None, b: dict | None) -> float | None:
    """The estimated Jaccard similarity of the two texts' shingle sets, or
    None when either fingerprint is missing or incomparable."""
    sa, sb = decode(a), decode(b)
    if sa is None or sb is None:
        return None
    return round(sum(1 for x, y in zip(sa, sb) if x == y) / PERMUTATIONS, 4)


# Locality-sensitive hashing ---------------------------------------------------------------
#
# A server with tens of thousands of records cannot compare a query against every signature.
# The 128 signature slots are cut into BANDS bands of ROWS slots; two texts are candidates when
# at least one band is identical in both. For two texts with Jaccard similarity J the chance that
# they share a band is 1 - (1 - J^ROWS)^BANDS, which for 32 bands of 4 rows is above 0.9999999 at
# J = 0.8, about 0.9998 at 0.7, 0.988 at 0.6 and 0.87 at 0.5. A candidate still has to pass the
# real comparison (`jaccard` over the full signatures), so a band collision costs one comparison
# and never produces a wrong hit; the only error is a pair below about 0.6 that no band catches.
BANDS = 32
ROWS = 4
TITLE_PERMUTATIONS = 24
TITLE_ROWS = 2
_STOPWORDS = frozenset("a an and are as at be by for from in is it of on or the to with via using towards toward "
                       "into than that this their its study case".split())


def bands(fp: dict | None) -> list[str]:
    """The band keys of a fingerprint, `<band>:<hash>`, or [] when it has
    none. The hash is 64 bits of BLAKE2b over the band's four slots."""
    sig = decode(fp)
    if sig is None:
        return []
    out = []
    for b in range(BANDS):
        chunk = struct.pack(f">{ROWS}I", *sig[b * ROWS:(b + 1) * ROWS])
        out.append(f"{b:02d}:{hashlib.blake2b(chunk, digest_size=8).hexdigest()}")
    return out


def lsh_probability(jaccard_value: float, nbands: int = BANDS, rows: int = ROWS) -> float:
    """The chance that two texts of this Jaccard similarity share at least one band."""
    return 1.0 - (1.0 - jaccard_value ** rows) ** nbands


def title_words(title: str | None) -> list[str]:
    from .util import normalize_label
    words = [w for w in normalize_label(title or "").split() if len(w) >= 3 and w not in _STOPWORDS]
    return sorted(set(words))


def title_bands(title: str | None) -> list[str]:
    """Band keys of a title's word set (a MinHash of 24 slots in 12 bands of 2),
    so titles that differ by a word or two meet in at least one band. [] for a
    title with fewer than two content words."""
    words = title_words(title)
    if len(words) < 2:
        return []
    hashes = [int.from_bytes(hashlib.blake2b(w.encode(), digest_size=8).digest(), "big") % _PRIME for w in words]
    sig = [min((a * x + b) % _PRIME for x in hashes) & 0xFFFFFFFF for a, b in _coefficients()[:TITLE_PERMUTATIONS]]
    out = []
    for b in range(TITLE_PERMUTATIONS // TITLE_ROWS):
        chunk = struct.pack(f">{TITLE_ROWS}I", *sig[b * TITLE_ROWS:(b + 1) * TITLE_ROWS])
        out.append(f"{b:02d}:{hashlib.blake2b(chunk, digest_size=8).hexdigest()}")
    return out
