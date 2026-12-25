"""The card stage: the one large model call per paper, and the
guards that run on its output before anything is stored."""
from __future__ import annotations

import difflib
import re

from . import evidence as ev
from .acquire import load_page_map, load_text
from .ids import claim_id, derive_paper_id, parse_claim_id
from .llm import record_model, stage_model, stage_version, version_is_current
from .render import LIMITATIONS, LIMITATIONS_SENTINEL, METHOD_SENTINEL
from .textsections import page_at, section_at, sections, select_for_budget
from .util import first_author_surname, normalize_for_match, now_utc
from .validate import NONE_STATED_RE, is_valid_limitations

MAX_CLAIMS = 8
MAX_CONTRIBUTIONS = 5


class CardRejected(Exception):
    def __init__(self, reason: str, rejected: list[dict]):
        super().__init__(reason)
        self.rejected = rejected


def card_status(kb, fm: dict, recard: bool = False) -> str | None:
    """'new', 'stale', or None when the card is current or cannot run.
    A card made with another model is current: only the prompt, the schema,
    the code version, or the text make it stale. `recard` marks a current
    card stale, which is how `acadus-kb recard` re-runs it on purpose."""
    ex = fm.get("extraction") or {}
    if ex.get("status") not in ("full", "abstract-only") or not ex.get("text_hash"):
        return None
    if fm.get("human_reviewed"):
        return None
    st = (ex.get("stages") or {}).get("card")
    if not st:
        return "new"
    if recard or st.get("input") != ex["text_hash"] or not version_is_current(kb, "card", st):
        return "stale"
    return None


def card_model(kb, fm: dict) -> str | None:
    """The model a paper's card was made with (recorded, or inferred from an
    old-style version), or None for a paper without a card or an unknown model."""
    st = ((fm.get("extraction") or {}).get("stages") or {}).get("card")
    return record_model(kb, "card", st) if st else None


def older_model_cards(kb, store) -> dict[str, str]:
    """paper id -> model, for every current card made with a model other
    than the configured `provider.model_card`. Cards whose model cannot be
    determined are left out."""
    current = stage_model(kb, "card")[0]
    out = {}
    for _rel, fm, _ in store.papers():
        if fm.get("human_reviewed") or card_status(kb, fm) is not None:
            continue
        model = card_model(kb, fm)
        if model and model != current:
            out[fm["paper_id"]] = model
    return out


def anchor(fm: dict) -> str:
    who = first_author_surname(fm.get("authors") or []) or "unknown author"
    return f"Extract the PaperCard for: {fm.get('title') or 'Untitled'} ({who}, {fm.get('year') or 'n.d.'}). The paper text follows."


def build_input(kb, fm: dict, text: str, rejected: list[dict] | None = None) -> tuple[str, bool]:
    max_chars = int(kb.config.get("card.max_input_tokens") or 60000) * 4
    body, truncated = select_for_budget(text, max_chars)
    if not rejected:
        return body, truncated
    lines = ["Your previous card for this paper was rejected because too many items had evidence that could not be",
             "found verbatim in the text. These were the rejected items; quote the text exactly this time, or leave",
             "an item out:"]
    for r in rejected[:40]:
        lines.append(f"- {r['item']} {r.get('key')!r}: evidence {r.get('evidence')!r} ({r['reason']})")
    return "\n".join(lines) + "\n\n=== PAPER TEXT ===\n\n" + body, truncated


def _fill_location(item: dict, text: str, secs: list[dict], page_map) -> None:
    if (item.get("location") or "").strip():
        return
    pos = ev.locate(item.get("evidence") or "", text)
    if pos is None:
        return
    heading = section_at(secs, pos)
    page = page_at(page_map, pos)
    item["location"] = heading if heading and heading != "Front matter" else (f"p. {page}" if page else "")


def check_card(kb, card: dict, text: str, page_map=None) -> tuple[dict, list[dict], int]:
    """Drops every item whose evidence is not in the text; enforces the
    sentinel and structure rules. Returns (clean card, rejected, total items)."""
    threshold = float(kb.config.get("card.evidence_ratio") or 0.90)
    secs = sections(text)
    rejected: list[dict] = []
    total = 0
    clean = dict(card)

    def keep(item_type: str, key: str, item: dict) -> bool:
        nonlocal total
        total += 1
        ok, ratio = ev.check(item.get("evidence"), text, threshold)
        if not ok:
            rejected.append({"item": item_type, "key": key, "evidence": item.get("evidence"), "ratio": ratio,
                             "reason": f"evidence not found in the cached text (best ratio {ratio} < {threshold})"})
            return False
        _fill_location(item, text, secs, page_map)
        return True

    clean["claims"] = [c for c in card.get("claims") or [] if keep("claim", c.get("text", "")[:60], c)][:MAX_CLAIMS]
    concepts = []
    for c in card.get("concept_candidates") or []:
        if not (c.get("label") or "").strip():
            continue
        if keep("concept", c["label"], c):
            if c.get("definition") and not c.get("parents"):
                rejected.append({"item": "concept-definition", "key": c["label"], "evidence": None, "ratio": None,
                                 "reason": "definition without parents; the definition was dropped"})
                c = {**c, "definition": None}
            concepts.append(c)
    clean["concept_candidates"] = concepts
    challenges = []
    for c in card.get("challenge_candidates") or []:
        if not (c.get("label") or "").strip():
            continue
        if keep("challenge", c["label"], c):
            if c.get("statement") and not c.get("about"):
                rejected.append({"item": "challenge-statement", "key": c["label"], "evidence": None, "ratio": None,
                                 "reason": "statement without scope concepts; the statement was dropped"})
                c = {**c, "statement": None}
            challenges.append(c)
    clean["challenge_candidates"] = challenges
    clean["related_work_mentions"] = [m for m in card.get("related_work_mentions") or []
                                      if keep("mention", m.get("citation_text", "")[:60], m)]
    clean["contributions"] = [c.strip() for c in card.get("contributions") or [] if c.strip()][:MAX_CONTRIBUTIONS]

    lim = (card.get("limitations") or "").strip()
    if lim != LIMITATIONS_SENTINEL and NONE_STATED_RE.search(lim) and len(lim) < 120:
        lim = LIMITATIONS_SENTINEL
    if not is_valid_limitations(lim):
        raise CardRejected("limitations is neither the sentinel nor a sourced statement", rejected + [
            {"item": "limitations", "key": "limitations", "evidence": lim, "ratio": None,
             "reason": "neither the exact sentinel nor a statement with a location"}])
    clean["limitations"] = lim
    method = (card.get("method") or "").strip()
    if not method or re.match(r"^(not enough|insufficient|cannot be determined|unclear)", method, re.IGNORECASE):
        method = METHOD_SENTINEL
    clean["method"] = method
    clean["affiliations"] = list(dict.fromkeys(a.strip() for a in card.get("affiliations") or [] if a and a.strip()))
    return clean, rejected, total


def merge_claims(paper_id: str, old: list[dict], new: list[dict]) -> list[dict]:
    """Stable claim ids: a re-extraction reuses the id of a matching old
    claim, appends new ids after the highest one, and marks vanished claims
    superseded instead of renumbering."""
    out = [dict(c) for c in old]
    used: set[str] = set()
    next_n = max([parse_claim_id(c["id"])[1] for c in old if parse_claim_id(c["id"])] or [0]) + 1
    for c in new:
        nt, ne = normalize_for_match(c["text"]), normalize_for_match(c.get("evidence") or "")
        match = None
        for o in out:
            if o["id"] in used:
                continue
            if normalize_for_match(o.get("evidence") or "") == ne or \
                    difflib.SequenceMatcher(None, normalize_for_match(o["text"]), nt).ratio() >= 0.9:
                match = o
                break
        fields = {"kind": c["kind"], "text": c["text"], "strength": c["strength"], "evidence": c["evidence"],
                  "location": c.get("location") or ""}
        if match:
            match.update(fields)
            match.pop("superseded", None)
            used.add(match["id"])
        else:
            cid = claim_id(paper_id, next_n)
            next_n += 1
            out.append({"id": cid, **fields})
            used.add(cid)
    for o in out:
        if o["id"] not in used:
            o["superseded"] = True
    return out


def prose_sections(card: dict) -> dict[str, str]:
    summary = card["summary"].strip()
    if card.get("contributions"):
        summary += "\n\n**Contributions**\n" + "\n".join(f"- {c}" for c in card["contributions"])
    return {"Summary": summary, "Method": card["method"], LIMITATIONS: card["limitations"],
            "Conclusions": card["conclusions"].strip()}


def apply_card_fields(kb, fm: dict, card: dict, reuse: dict | None = None,
                      guessed: bool = False) -> dict:
    """The card writer's fields: affiliations, missing metadata, claims, and
    the stage record. Links are written by resolve and link. A reused card
    (`reuse`, from the paper cache) records the model that made it, and
    under `reused` where it came from and what it saved. `guessed` says that
    the title, authors, and year were only read off the PDF, so the card's
    replace them; a year the card could not find is dropped."""
    ex = fm["extraction"]
    if card.get("affiliations"):
        fm["affiliations"] = card["affiliations"]
    meta = card.get("metadata") or {}
    ids = fm.get("source_ids") or {}
    if guessed and meta.get("title"):
        fm["title"], fm["authors"], fm["year"] = None, [], None
    guessed = not ids.get("doi") and not ids.get("arxiv") and not fm.get("authors")
    if meta.get("title") and (fm.get("title") in (None, "", "Untitled") or guessed):
        fm["title"] = meta["title"].strip()
    if meta.get("authors") and not fm.get("authors"):
        fm["authors"] = [a.strip() for a in meta["authors"] if a.strip()]
    if meta.get("year") and not fm.get("year"):
        fm["year"] = int(meta["year"])
    if meta.get("venue") and not fm.get("venue"):
        fm["venue"] = meta["venue"].strip()
    fm["claims"] = merge_claims(fm["paper_id"], fm.get("claims") or [], card["claims"])
    record = {"version": stage_version(kb, "card"), "model": (reuse or {}).get("model") or stage_model(kb, "card")[0],
              "at": now_utc(), "input": ex["text_hash"]}
    if reuse:
        record["reused"] = {k: v for k, v in reuse.items() if k != "model" and v is not None}
    ex.setdefault("stages", {})["card"] = record
    return fm


def rederived_id(fm: dict) -> str | None:
    """A first card can firm up a PDF's guessed metadata; the id follows it
    once, before anything links to the paper."""
    new = derive_paper_id(fm.get("authors") or [], fm.get("year"), fm.get("title") or "", fm.get("source_ids") or {})
    return new if new != fm["paper_id"] else None


def paper_text(kb, fm: dict) -> tuple[str | None, list | None]:
    return load_text(kb, fm), load_page_map(kb, fm)
