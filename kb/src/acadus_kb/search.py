"""Lexical search: FTS5 over nodes and full-text chunks, with
registry alias expansion so 'calibrated trust' also finds 'trust calibration'."""
from __future__ import annotations

import re

from . import index
from .util import normalize_label

KINDS = ("paper", "concept", "challenge", "claim")
# Left out of the literal terms, which are ANDed, so a question typed in
# plain words still matches; quoted phrases keep them.
STOPWORDS = frozenset("a an and are as at be by do does for from how in into is it of on or my our so that the "
                      "their this to was what when where which who why with about".split())


def _phrase(term: str) -> str:
    words = re.findall(r"\w+", term, flags=re.UNICODE)
    return '"' + " ".join(words) + '"' if words else ""


def expand_query(query: str, groups: list[list[str]]) -> str:
    """Turns free text into an FTS5 expression. Quoted phrases stay phrases;
    any span matching a registry label or alias becomes an OR over all of
    that entry's terms; remaining words are ANDed as literal tokens."""
    parts: list[str] = []
    for phrase in re.findall(r'"([^"]+)"', query):
        parts.append(_expand_span(phrase, groups) or _phrase(phrase))
    rest = re.sub(r'"[^"]*"', " ", query)
    norm = f" {normalize_label(rest)} "
    by_term: list[tuple[str, list[str]]] = []
    for g in groups:
        for t in g:
            nt = normalize_label(t)
            if nt:
                by_term.append((nt, g))
    by_term.sort(key=lambda x: -len(x[0]))
    for nt, g in by_term:
        if f" {nt} " in norm:
            parts.append("(" + " OR ".join(p for p in (_phrase(t) for t in g) if p) + ")")
            norm = norm.replace(f" {nt} ", " ", 1)
    for word in norm.split():
        if word not in STOPWORDS:
            parts.append(_phrase(word))
    # FTS5 rejects an implicit AND next to a parenthesised group.
    return " AND ".join(p for p in parts if p)


def _expand_span(span: str, groups: list[list[str]]) -> str | None:
    n = normalize_label(span)
    for g in groups:
        if any(normalize_label(t) == n for t in g):
            return "(" + " OR ".join(p for p in (_phrase(t) for t in g) if p) + ")"
    return None


def search(kb, query: str, kind: str | None = None, limit: int = 20, raw: bool = False,
           groups: list[list[str]] | None = None) -> dict:
    """`groups` replaces the registry's alias groups for this call; `layered`
    passes it to widen a search of an upstream with the terms of the entries
    that map to its own."""
    con = index.open_read(kb)
    try:
        fts = query if raw else expand_query(query, groups if groups is not None else index.registry_terms(kb))
        if not fts.strip():
            return {"query": query, "fts": fts, "results": []}
        results = []
        params: list = [fts]
        kind_sql = ""
        if kind:
            kind_sql = " AND kind = ?"
            params.append(kind)
        rows = con.execute(
            "SELECT id, kind, label, snippet(nodes_fts, -1, '[', ']', ' ... ', 14) AS snip, "
            "bm25(nodes_fts, 0, 0, 10.0, 6.0, 3.0, 3.0, 1.5, 1.5) AS score "
            f"FROM nodes_fts WHERE nodes_fts MATCH ?{kind_sql} ORDER BY score LIMIT ?", (*params, limit)).fetchall()
        for r in rows:
            results.append({"id": r["id"], "kind": r["kind"], "label": r["label"], "snippet": r["snip"],
                            "score": round(-r["score"], 6), "section": None, "match": "record"})
        if kind in (None, "paper") and kb.config.get("index.fulltext"):
            crow = con.execute(
                "SELECT c.paper_id AS pid, c.section AS section, snippet(chunks_fts, 0, '[', ']', ' ... ', 18) AS snip, "
                "bm25(chunks_fts) AS score, n.label AS label FROM chunks_fts "
                "JOIN chunks c ON c.id = chunks_fts.rowid LEFT JOIN nodes n ON n.id = c.paper_id "
                "WHERE chunks_fts MATCH ? ORDER BY score LIMIT ?", (fts, limit * 3)).fetchall()
            best: dict[str, dict] = {}
            for r in crow:
                if r["pid"] not in best:
                    best[r["pid"]] = {"id": r["pid"], "kind": "paper", "label": r["label"], "snippet": r["snip"],
                                      "score": round(-r["score"] * 0.8, 6), "section": r["section"], "match": "fulltext"}
            have = {(x["id"], x["kind"]) for x in results}
            for pid, hit in best.items():
                if (pid, "paper") in have:
                    for x in results:
                        if x["id"] == pid and x["kind"] == "paper" and not x["section"]:
                            x["section"], x["fulltext_snippet"] = hit["section"], hit["snippet"]
                else:
                    results.append(hit)
        results.sort(key=lambda x: -x["score"])
        return {"query": query, "fts": fts, "results": results[:limit]}
    finally:
        con.close()
