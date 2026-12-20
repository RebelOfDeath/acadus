"""The evidence presence check: a quote must be
found in the cached source text after whitespace and case normalization, at
a fuzzy ratio of 0.90 or above."""
from __future__ import annotations

import difflib
import re
from collections import Counter
from functools import lru_cache

from .util import normalize_for_match


@lru_cache(maxsize=64)
def _normalized(text: str) -> str:
    return normalize_for_match(text)


def best_ratio(quote: str, text: str) -> float:
    """The best SequenceMatcher ratio between the normalized quote and any
    window of the normalized text. Candidate windows are anchored by the
    quote's word trigrams, so a full scan is never needed."""
    q = normalize_for_match(quote)
    t = _normalized(text)
    if not q:
        return 0.0
    if q in t:
        return 1.0
    words = q.split(" ")
    n = 3 if len(words) >= 6 else max(1, min(2, len(words)))
    offsets, pos = [], 0
    for w in words:
        offsets.append(pos)
        pos += len(w) + 1
    votes: Counter = Counter()
    for i in range(0, len(words) - n + 1):
        gram = " ".join(words[i:i + n])
        start, hits = t.find(gram), 0
        while start != -1 and hits < 25:
            votes[max(0, start - offsets[i])] += 1
            start, hits = t.find(gram, start + 1), hits + 1
    best = 0.0
    seen = set()
    for start, _ in votes.most_common(8):
        for shift in (0, -len(q) // 10, len(q) // 10):
            s = max(0, start + shift)
            if s in seen:
                continue
            seen.add(s)
            for length in (len(q), int(len(q) * 1.1), int(len(q) * 0.9)):
                window = t[s:s + length]
                if not window:
                    continue
                r = difflib.SequenceMatcher(None, q, window, autojunk=False).ratio()
                best = max(best, r)
                if best >= 0.999:
                    return best
    return best


def check(quote: str | None, text: str, threshold: float = 0.90) -> tuple[bool, float]:
    """Quotes with an ellipsis are checked piece by piece; every piece must pass."""
    if not quote or not quote.strip():
        return False, 0.0
    pieces = [p.strip() for p in re.split(r"\s*(?:\.\.\.|…|\[\.\.\.\])\s*", quote) if len(p.strip()) >= 12]
    if not pieces:
        pieces = [quote]
    ratios = [best_ratio(p, text) for p in pieces]
    worst = min(ratios)
    return worst >= threshold, round(worst, 4)


def locate(quote: str, text: str) -> int | None:
    """Character offset of an exact normalized match in the raw text, used
    to fill a location from the page map when the model gave none."""
    q = normalize_for_match(quote)[:60]
    if not q:
        return None
    words = q.split(" ")[:6]
    pattern = r"\W+".join(re.escape(w) for w in words if w)
    m = re.search(pattern, text, re.IGNORECASE)
    return m.start() if m else None
