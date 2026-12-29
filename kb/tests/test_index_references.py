"""References in the index point at the papers of the knowledge base, by DOI and by arXiv id."""

import json

from acadus_kb import index


def resolve(papers: list[tuple[str, dict]], refs: list[tuple[str | None, str | None]]) -> list[str | None]:
    import sqlite3

    con = sqlite3.connect(":memory:")
    con.row_factory = sqlite3.Row
    con.executescript(index.SCHEMA)
    for pid, ids in papers:
        con.execute("INSERT INTO nodes VALUES (?, 'paper', '', '', 2020, ?)", (pid, json.dumps({"source_ids": ids})))
    for doi, arxiv in refs:
        con.execute("INSERT INTO external_refs VALUES ('from', ?, ?, '', 2020, 'cites', NULL, NULL)", (doi, arxiv))
    for _ in range(2):  # an update of an index that has been resolved before
        index._resolve_external_refs(con)
    return [r[0] for r in con.execute("SELECT resolved_paper_id FROM external_refs ORDER BY rowid")]


def test_a_reference_is_found_by_doi_in_any_case_and_by_arxiv_id():
    papers = [("a", {"doi": "10.1/ABC"}), ("b", {"arxiv": "2401.00001"}), ("c", {})]
    assert resolve(papers, [("10.1/abc", None), (None, "2401.00001"), ("10.1/none", "9"), (None, None)]) == ["a", "b", None, None]


def test_the_first_paper_wins_whichever_id_matches():
    papers = [("first", {"arxiv": "1"}), ("second", {"doi": "10.1/x"}), ("third", {"doi": "10.1/x", "arxiv": "1"})]
    assert resolve(papers, [("10.1/x", "1"), ("10.1/x", None), (None, "1")]) == ["first", "second", "first"]
