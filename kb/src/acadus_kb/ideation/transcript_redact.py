"""Suggested redactions of a meeting transcript, and applying the redactions a person chose.

The suggestions are deterministic and recomputed on every read. Each is `{id, turn, start, end, text, why, kind}`
with offsets in characters of the turn's text (turn 0 is the title). The kinds:

- `email`: an email address;
- `phone`: a number with a leading `+` (8 to 15 digits, or 9 to 15 with no separators), a leading `0` (9 to 15 digits
  with no separators, 7 to 15 with them), or a separator pattern typical of phones (`555 123 4567`, `(555) 123-4567`);
- `iban`: an IBAN (two capital letters, two check digits, groups of four, and a valid mod 97 check);
- `url`: a URL of any scheme that carries `user:password@`, or a query parameter whose name contains `token`, `key`,
  `secret`, `signature`, `sig`, `password`, `auth`, or `credential`;
- `external-name`: the label of a speaker mapped to `external`, and each word of it of two letters or more (a word that
  is capitalized in the label matches only capitalized, so "Will" does not match "will");
- `external-org`: the same for a name in parentheses in such a label, usually the organisation (`Jane Roe (Acme)`);
- `model`: a span the light model suggested.

Every pattern here is linear in the length of the text: bounded quantifiers and no nested or overlapping alternations,
and the email scan is a bounded walk around each `@`, so a turn of any shape is scanned in time proportional to its
length. A suggestion changes nothing; a person accepts it (it becomes a redaction) or ignores it. Nothing here writes
a file."""
from __future__ import annotations

import hashlib
import re
from urllib.parse import unquote_plus

MARK = "[redacted]"
LOCAL_CHARS = frozenset("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._%+-")
DOMAIN_CHARS = frozenset("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-")
URL_RE = re.compile(r"(?<![A-Za-z0-9+.\-])[A-Za-z][A-Za-z0-9+.\-]{1,19}://[^\s<>\"']{1,2000}")
PHONE_RE = re.compile(r"(?<![\w.])[+(]?\d[\d\s().\-]{5,24}\d(?!\w)")
IBAN_RE = re.compile(r"(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?: ?[A-Za-z0-9]{4}){2,7}(?: ?[A-Za-z0-9]{1,3})?(?![A-Za-z0-9])")
DATE_RE = re.compile(r"^\d{4}[-.]\d{2}[-.]\d{2}$|^\d{2}[-.]\d{2}[-.]\d{4}$")
SECRET_WORDS = ("token", "key", "secret", "signature", "sig", "password", "auth", "credential")
GENERIC = {"speaker", "guest", "user", "unknown", "participant", "host", "interviewer", "moderator", "attendee", "caller",
           "external", "someone", "member"}
TRAILING = ".,;:!?)]}"


def sid(turn: int, start: int, end: int) -> str:
    """A suggestion's id: `s-` and twelve hex digits (48 bits) of its place, so the same place has the same id each time."""
    return "s-" + hashlib.sha256(f"{turn}:{start}:{end}".encode()).hexdigest()[:12]


def _entry(turn: int, text: str, start: int, end: int, why: str, kind: str) -> dict:
    return {"id": sid(turn, start, end), "turn": turn, "start": start, "end": end, "text": text[start:end], "why": why,
            "kind": kind}


def unique_ids(items: list[dict]) -> list[dict]:
    """Two suggestions at one place are one suggestion (the first stays). Two places whose ids collide, which 48 bits
    make unlikely, get distinct ids (`-2`, `-3`) and none is dropped."""
    places: dict[str, tuple] = {}
    seen: set[tuple] = set()
    out = []
    for s in items:
        place = (s["turn"], s["start"], s["end"])
        if place in seen:
            continue
        seen.add(place)
        base, k, cand = s["id"], 1, s["id"]
        while places.get(cand, place) != place:
            k += 1
            cand = f"{base}-{k}"
        places[cand] = place
        out.append({**s, "id": cand})
    return out


# Email ----------------------------------------------------------------------------------------------

def find_emails(text: str) -> list[tuple[int, int]]:
    """Spans of email addresses: for each `@`, a local part of at most 64 characters before it and a domain of at most 255
    after it, with a dot and an alphabetic last label of two letters or more."""
    out, i, n = [], text.find("@"), len(text)
    while i != -1:
        left = i
        while left > 0 and i - left < 64 and text[left - 1] in LOCAL_CHARS:
            left -= 1
        right = i + 1
        while right < n and right - i - 1 < 255 and text[right] in DOMAIN_CHARS:
            right += 1
        domain = text[i + 1:right].rstrip(".-")
        labels = domain.split(".")
        if left < i and len(labels) >= 2 and all(0 < len(x) <= 63 for x in labels) and labels[-1].isalpha() \
                and len(labels[-1]) >= 2:
            out.append((left, i + 1 + len(domain)))
        i = text.find("@", i + 1)
    return out


# Phone numbers and IBANs ---------------------------------------------------------------------------------

def phone_ok(raw: str) -> bool:
    digits = re.sub(r"\D", "", raw)
    n = len(digits)
    if DATE_RE.match(raw) or n < 7 or n > 15:
        return False
    plus = raw.startswith("+")
    body = raw[1:] if plus else raw
    if body.isdigit():                                   # no separators: it needs a `+` or a leading 0
        return 9 <= n <= 15 and (plus or raw.startswith("0"))
    if plus:
        return n >= 8
    if raw.startswith("0"):
        return True
    if raw.startswith("("):
        return 9 <= n <= 11
    groups = re.split(r"[\s().\-]+", raw.strip("()"))
    return len(groups) >= 3 and 9 <= n <= 11 and all(2 <= len(g) <= 4 for g in groups[:-1]) and 3 <= len(groups[-1]) <= 4


def iban_ok(raw: str) -> bool:
    compact = raw.replace(" ", "")
    if not 15 <= len(compact) <= 34:
        return False
    moved = compact[4:] + compact[:4]
    try:
        return int("".join(str(int(c, 36)) for c in moved)) % 97 == 1
    except ValueError:
        return False


# URLs ----------------------------------------------------------------------------------------------------

def _url_why(url: str) -> str | None:
    rest = url.split("://", 1)[1]
    authority = re.split(r"[/?#]", rest, maxsplit=1)[0]
    if "@" in authority and ":" in authority.rsplit("@", 1)[0]:
        return "URL with credentials"
    if "?" in rest:
        query = rest.split("?", 1)[1].split("#", 1)[0]
        for param in query.split("&")[:200]:
            name = unquote_plus(param.split("=", 1)[0]).lower()
            if any(w in name for w in SECRET_WORDS):
                return f"URL with {name[:40]!r} in its query"
    return None


# External names -------------------------------------------------------------------------------------------

def _words(text: str) -> list[str]:
    return [w for w in re.findall(r"[^\W\d_][\w'’\-]*", text) if sum(c.isalpha() for c in w) >= 2 and w.lower() not in GENERIC]


def external_names(labels: list[str]) -> list[dict]:
    """The strings that stand for external speakers in the text, each `{name, label, kind, exact}`: the label without its
    parenthesised part, each word of it, the parenthesised part (the organisation), and each word of that. `exact` is
    true when the first letter is a capital in the label, and the match is then case-sensitive. A generic label
    (`Speaker 2`, `Guest`) stands for nobody. Longest first."""
    out = []
    for label in labels:
        orgs = re.findall(r"\(([^()]{1,80})\)", label)
        base = re.sub(r"\([^()]*\)", " ", label).strip()
        groups = [("external-name", base, _words(base)), *[("external-org", o, _words(o)) for o in orgs]]
        for kind, phrase, words in groups:
            if not words:
                continue
            names = ([" ".join(phrase.split())] if len(words) >= 2 else []) + words
            for name in names:
                out.append({"name": name, "label": label, "kind": kind, "exact": name[:1].isupper()})
    seen, uniq = set(), []
    for x in sorted(out, key=lambda x: (-len(x["name"]), x["name"].lower(), x["kind"])):
        key = (x["name"], x["kind"], x["label"])
        if key not in seen:
            seen.add(key)
            uniq.append(x)
    return uniq


def find_in_turn(turn: dict, names: list[dict]) -> list[dict]:
    text, n, found = turn["text"], turn["n"], []
    for a, b in find_emails(text):
        found.append(_entry(n, text, a, b, "email address", "email"))
    for m in URL_RE.finditer(text):
        end = m.end()
        while end > m.start() and text[end - 1] in TRAILING:
            end -= 1
        why = _url_why(text[m.start():end])
        if why:
            found.append(_entry(n, text, m.start(), end, why, "url"))
    for m in IBAN_RE.finditer(text):
        if iban_ok(m.group(0)):
            found.append(_entry(n, text, m.start(), m.end(), "IBAN", "iban"))
    for m in PHONE_RE.finditer(text):
        if phone_ok(m.group(0)):
            found.append(_entry(n, text, m.start(), m.end(), "phone number", "phone"))
    for x in names:
        pattern = r"(?<!\w)" + r"\s+".join(re.escape(w) for w in x["name"].split()) + r"(?!\w)"
        for m in re.finditer(pattern, text, 0 if x["exact"] else re.IGNORECASE):
            what = "name" if x["kind"] == "external-name" else "organisation"
            found.append(_entry(n, text, m.start(), m.end(), f"{what} of an external speaker ({x['label']})", x["kind"]))
    return found


def _dedupe(found: list[dict]) -> list[dict]:
    """In turn order, with a suggestion that lies inside an earlier or longer one of the same turn left out (a name
    inside an email address, a number inside an IBAN or a URL)."""
    out: list[dict] = []
    reach: dict[int, int] = {}          # the furthest end kept so far in a turn; sorted by start, a suggestion is inside one iff it ends by then
    for s in sorted(found, key=lambda s: (s["turn"], s["start"], -(s["end"] - s["start"]))):
        if s["end"] <= reach.get(s["turn"], -1):
            continue
        reach[s["turn"]] = s["end"]
        out.append(s)
    return unique_ids(out)


def suggest(turns: list[dict], external_labels: list[str]) -> list[dict]:
    """The deterministic suggestions for `turns` (turn 0 is the title), given the labels mapped to `external`."""
    names = external_names(external_labels)
    found: list[dict] = []
    for t in turns:
        found += find_in_turn(t, names)
    return _dedupe(found)


def locate(turn: dict, text: str, why: str, limit: int = 20) -> list[dict]:
    """Suggestions for every occurrence of `text` (as a model named it) in a turn, none when it does not occur."""
    if not text or not text.strip():
        return []
    out, hay, pos = [], turn["text"], 0
    while len(out) < limit:
        at = hay.find(text, pos)
        if at < 0:
            break
        out.append(_entry(turn["n"], hay, at, at + len(text), why, "model"))
        pos = at + len(text)
    return out


# Applying redactions ---------------------------------------------------------------------------------

def merged_spans(spans: list[tuple[int, int]]) -> list[tuple[int, int]]:
    out: list[list[int]] = []
    for s, e in sorted(spans):
        if out and s <= out[-1][1]:
            out[-1][1] = max(out[-1][1], e)
        else:
            out.append([s, e])
    return [(s, e) for s, e in out]


def covered(spans: list[tuple[int, int]], start: int, end: int) -> bool:
    """Whether the union of `spans` covers `start` to `end` (two adjoining or overlapping spans cover what neither does)."""
    return any(a <= start and end <= b for a, b in merged_spans(spans))


def apply_spans(text: str, spans: list[tuple[int, int]]) -> str:
    """`text` with each span (overlaps joined) replaced by `[redacted]`."""
    out, pos = [], 0
    for s, e in merged_spans(spans):
        out.append(text[pos:s])
        out.append(MARK)
        pos = e
    out.append(text[pos:])
    return "".join(out)


def apply(turns: list[dict], redactions: list[dict]) -> list[dict]:
    """The reviewed turns: dropped turns are gone, spans replaced by `[redacted]`, the rest renumbered from 1 (the
    raw number stays as `was`). A turn keeps its label, and `start` and `end` when it had them."""
    dropped = {r["turn"] for r in redactions if r["kind"] == "drop-turn"}
    spans: dict[int, list[tuple[int, int]]] = {}
    for r in redactions:
        if r["kind"] == "span":
            spans.setdefault(r["turn"], []).append((r["start"], r["end"]))
    out = []
    for t in turns:
        if t["n"] in dropped:
            continue
        row = {**t, "text": apply_spans(t["text"], spans.get(t["n"], [])), "was": t["n"], "n": len(out) + 1}
        out.append(row)
    return out
