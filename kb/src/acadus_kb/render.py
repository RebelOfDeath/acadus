"""Deterministic renderers for every record body.

Paper bodies are split three ways. Card prose (Summary, Method, Limitations,
Conclusions) is written by the card stage and read back from the body.
Everything else above `## Notes` is a pure function of frontmatter and the
registry labels, so `validate` can re-render and compare. `## Notes` and
`## Discussion` are human-owned and carried verbatim."""
from __future__ import annotations

import re

from .markdown import begin_marker, end_marker, get_block, join_doc, render_sections, set_block, split_sections, table

LIMITATIONS = "Limitations (as stated by the authors)"
DELTA = "What's new here"
PAPER_SECTIONS = [
    "Paper details", "Summary", DELTA, "Method", LIMITATIONS, "Conclusions",
    "Claims", "Concepts", "Challenges", "Related work in this knowledge base", "Notes",
]
PAPER_PROSE = ["Summary", "Method", LIMITATIONS, "Conclusions"]
PAPER_DERIVED = ["Paper details", "Claims", "Concepts", "Challenges", "Related work in this knowledge base"]

LIMITATIONS_SENTINEL = "Not stated by the authors."
METHOD_SENTINEL = "Not enough text to determine."
NOT_EXTRACTED = "_Not yet extracted._"
NO_ABSTRACT = "No abstract available."

CONCEPT_SECTIONS = ["What it is", "State of the concept", "Challenges scoped to this concept", "Papers", "Discussion"]
CHALLENGE_SECTIONS = ["Statement", "Status narrative", "Timeline", "Discussion"]
CONCEPT_BLOCKS = ["synthesis", "challenges", "evidence"]
CHALLENGE_BLOCKS = ["synthesis", "timeline"]

STALE_BANNER_PREFIX = "> [!warning] Stale synthesis:"
NO_SYNTHESIS_CONCEPT = "_No synthesis yet. Run `acadus-kb synth concept {slug}`._"
NO_SYNTHESIS_CHALLENGE = "_No narrative yet. Run `acadus-kb synth challenge {slug}`._"


def _quote(text: str | None) -> str:
    return f'"{text.strip()}"' if text else ""


def _loc(location: str | None) -> str:
    return f" ({location.strip()})" if location and location.strip() else ""


class Labels:
    """Registry labels for wikilink text, so a relabel re-renders consistently."""

    def __init__(self, concepts: dict[str, str] | None = None, challenges: dict[str, str] | None = None):
        self.concepts = concepts or {}
        self.challenges = challenges or {}

    @classmethod
    def from_store(cls, store) -> "Labels":
        return cls({e["slug"]: e["label"] for e in store.registry("concept")},
                   {e["slug"]: e["label"] for e in store.registry("challenge")})


# Paper --------------------------------------------------------------------

def render_paper_details(fm: dict) -> str:
    lines = []
    if fm.get("authors"):
        lines.append("- **Authors:** " + ", ".join(dict.fromkeys(fm["authors"])))
    if fm.get("affiliations"):
        lines.append("- **Affiliations:** " + "; ".join(fm["affiliations"]))
    published = ", ".join(str(v) for v in (fm.get("venue"), fm.get("year")) if v)
    if published:
        lines.append(f"- **Published:** {published}")
    ids = fm.get("source_ids") or {}
    url = fm.get("url") or ""
    if url:
        lines.append(f"- **Read the paper:** [{re.sub(r'^https?://', '', url)}]({url})")
    doi = ids.get("doi")
    if doi and f"doi.org/{doi}".lower() not in url.lower():
        lines.append(f"- **DOI:** [{doi}](https://doi.org/{doi})")
    arxiv = ids.get("arxiv")
    if arxiv and f"arxiv.org/abs/{arxiv}" not in url:
        lines.append(f"- **arXiv:** [{arxiv}](https://arxiv.org/abs/{arxiv})")
    if ids.get("zotero"):
        lines.append(f"- **Zotero item:** `{ids['zotero']}`")
    ex = fm.get("extraction") or {}
    source = {"full": "full text", "abstract-only": "abstract only", "failed": "no text", "pending": "not acquired yet"}
    lines.append(f"- **Text:** {source.get(ex.get('status'), ex.get('status'))}"
                 + (f" ({ex['text_source']})" if ex.get("text_source") and ex.get("status") == "full" else ""))
    return "\n".join(lines)


def render_claims(fm: dict) -> str:
    lines = []
    for c in fm.get("claims") or []:
        short = c["id"].split("#", 1)[1]
        head = f"`{short}` *{c['kind']}, {c['strength']}*"
        if c.get("superseded"):
            lines.append(f"- ~~{head}: {c['text']}~~ (superseded)")
            continue
        lines.append(f"- {head}: {c['text']} Evidence: {_quote(c.get('evidence'))}{_loc(c.get('location'))}")
    return "\n".join(lines) or "_No claims extracted yet._"


def render_concept_links(fm: dict, labels: Labels) -> str:
    lines = []
    for c in fm.get("concepts") or []:
        label = labels.concepts.get(c["slug"], c["slug"])
        line = f"- [[concepts/{c['slug']}|{label}]]: *{c['relation']}*"
        if c.get("evidence"):
            line += f". {_quote(c['evidence'])}{_loc(c.get('location'))}"
        lines.append(line)
    return "\n".join(lines) or "_No concepts linked yet._"


def render_challenge_links(fm: dict, labels: Labels) -> str:
    lines = []
    for c in fm.get("challenges") or []:
        label = labels.challenges.get(c["slug"], c["slug"])
        lines.append(f"- [[challenges/{c['slug']}|{label}]]: *{c['stance']}*. {_quote(c.get('evidence'))}{_loc(c.get('location'))}")
    return "\n".join(lines) or "_No challenges linked yet._"


def render_related(fm: dict) -> str:
    lines = []
    for r in fm.get("related_work") or []:
        lines.append(f"- *{r['relation']}* [[papers/{r['paper_id']}]]: {_quote(r.get('evidence'))}{_loc(r.get('location'))}")
    for link in fm.get("claim_links") or []:
        src = link["src"].split("#", 1)[1]
        dst_paper, dst_claim = link["dst"].split("#", 1)
        line = f"- Claim `{src}` *{link['relation']}* [[papers/{dst_paper}]] `{dst_claim}`"
        if link.get("rationale"):
            line += f": {link['rationale']}"
        lines.append(line)
    if fm.get("cites"):
        lines.append("- Cites: " + ", ".join(f"[[papers/{p}]]" for p in fm["cites"]))
    resolved = {(r["relation"], r.get("evidence")) for r in fm.get("related_work") or []}
    for m in fm.get("mentions") or []:
        if (m["relation"], m.get("evidence")) not in resolved:
            lines.append(f"- *{m['relation']}* {m['citation_text']} (not in this knowledge base)")
    return "\n".join(lines) or "_No links to other papers in this knowledge base yet._"


def derived_paper_sections(fm: dict, labels: Labels) -> dict[str, str]:
    return {
        "Paper details": render_paper_details(fm),
        "Claims": render_claims(fm),
        "Concepts": render_concept_links(fm, labels),
        "Challenges": render_challenge_links(fm, labels),
        "Related work in this knowledge base": render_related(fm),
    }


def initial_prose(abstract: str | None) -> dict[str, str]:
    return {
        "Summary": abstract.strip() if abstract and abstract.strip() else NO_ABSTRACT,
        "Method": NOT_EXTRACTED,
        LIMITATIONS: NOT_EXTRACTED,
        "Conclusions": NOT_EXTRACTED,
    }


def split_paper_body(body: str) -> dict[str, str]:
    return split_sections(body, PAPER_SECTIONS, tail="Notes")


def render_paper(fm: dict, body_or_sections, labels: Labels) -> str:
    """The one place a paper file's text is assembled. Prose and Notes come
    from the given body (or section dict); everything else is re-derived."""
    sections = split_paper_body(body_or_sections) if isinstance(body_or_sections, str) else dict(body_or_sections)
    out = {name: sections.get(name, "") for name in PAPER_PROSE}
    out["Notes"] = sections.get("Notes", "")
    out.update(derived_paper_sections(fm, labels))
    order = PAPER_SECTIONS
    if fm.get("delta"):
        from .delta import render_delta
        out[DELTA] = render_delta(fm["delta"])
    else:
        # Only papers added after the knowledge base had others carry the
        # section, so every earlier file renders byte for byte as before.
        order = [s for s in PAPER_SECTIONS if s != DELTA]
    return join_doc(fm, render_sections(out, order, tail="Notes"))


# Concept and challenge ------------------------------------------------------

def new_concept_body(slug: str, definition: str) -> str:
    return (
        f"## What it is\n{definition.strip() or '_No definition yet._'}\n\n"
        f"## State of the concept\n{begin_marker('synthesis')}\n{NO_SYNTHESIS_CONCEPT.format(slug=slug)}\n{end_marker('synthesis')}\n\n"
        f"## Challenges scoped to this concept\n{begin_marker('challenges')}\n{end_marker('challenges')}\n\n"
        f"## Papers\n{begin_marker('evidence')}\n{end_marker('evidence')}\n\n"
        f"## Discussion\n"
    )


def new_challenge_body(slug: str, statement: str) -> str:
    return (
        f"## Statement\n{statement.strip() or '_No statement yet._'}\n\n"
        f"## Status narrative\n{begin_marker('synthesis')}\n{NO_SYNTHESIS_CHALLENGE.format(slug=slug)}\n{end_marker('synthesis')}\n\n"
        f"## Timeline\n{begin_marker('timeline')}\n{end_marker('timeline')}\n\n"
        f"## Discussion\n"
    )


def stub_body(kind: str, into: str, label: str) -> str:
    folder = "concepts" if kind == "concept" else "challenges"
    return f"Merged into [[{folder}/{into}|{label}]].\n"


def concept_evidence_table(rows: list[dict]) -> str:
    rows = sorted(rows, key=lambda r: (-(r.get("year") or 0), r["paper_id"], r["relation"]))
    return table(["Paper", "Year", "Relation", "Evidence"], [
        [f"[[papers/{r['paper_id']}]]", r.get("year") or "", r["relation"],
         (r.get("evidence") or "") + _loc(r.get("location"))]
        for r in rows
    ])


def concept_challenges_table(rows: list[dict]) -> str:
    rows = sorted(rows, key=lambda r: r["slug"])
    return table(["Challenge", "Status", "Raised by", "Addressed by"], [
        [f"[[challenges/{r['slug']}|{r['label']}]]", r["status"], r["raised_by_count"], r["addressed_by_count"]]
        for r in rows
    ])


def challenge_timeline_table(rows: list[dict]) -> str:
    rows = sorted(rows, key=lambda r: (r.get("date") or "", r["paper_id"], r["stance"]))
    return table(["Date", "Paper", "Stance", "Evidence"], [
        [r.get("date") or "", f"[[papers/{r['paper_id']}]]", r["stance"], (r.get("evidence") or "") + _loc(r.get("location"))]
        for r in rows
    ])


def strip_banner(block: str) -> str:
    lines = block.split("\n")
    while lines and lines[0].startswith(STALE_BANNER_PREFIX):
        lines.pop(0)
        while lines and not lines[0].strip():
            lines.pop(0)
    return "\n".join(lines)


def with_banner(block: str, synthesis: dict | None, current_hash: str, current_count: int) -> str:
    block = strip_banner(block)
    if synthesis and synthesis.get("input_hash") and synthesis["input_hash"] != current_hash:
        banner = (f"{STALE_BANNER_PREFIX} written from {synthesis.get('paper_count', '?')} papers; "
                  f"{current_count} now linked. Run `acadus-kb synth --stale` to regenerate.")
        return f"{banner}\n\n{block}" if block.strip() else banner
    return block


def refresh_blocks(text: str, blocks: dict[str, str]) -> str:
    for name, content in blocks.items():
        text = set_block(text, name, content)
    return text


def synthesis_block(text: str) -> str:
    return strip_banner(get_block(text, "synthesis") or "")
