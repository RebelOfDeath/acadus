"""Citation resolution with offline fallback, typed paper-to-paper edges,
claim-to-claim edges, graph, queue."""
from helpers import LOREM, FakeModel, make_pdf

from acadus_kb import metadata
from acadus_kb.kb import Store
from acadus_kb.net import Net, Offline
from acadus_kb.pipeline import sync
from acadus_kb.providers.scripted import ScriptedProvider

X_DOI = "10.5555/target.1"
PAPERS = {
    "target": ("Target Study of Review Latency", "Ada Lovelace", "10.5555/target.1",
               "Review latency dropped by half when bots triaged pull requests in our field deployment."),
    "r1": ("First Reader Study", "Grace Hopper", "10.5555/r1", "Building on the triage deployment of Lovelace we add ranking of reviewers."),
    "r2": ("Second Reader Study", "Barbara Liskov", "10.5555/r2", "Contrary to Lovelace we found review latency unchanged after bot triage."),
    "r3": ("Third Reader Study", "Edsger Dijkstra", "10.5555/r3", "We compare our reviewer ranking against several triage baselines today."),
    "other": ("Unrelated Unread Paper", "Donald Knuth", None, "Typesetting quality improved with our new line breaking rules."),
}


def spec(key):
    title, _, _, sentence = PAPERS[key]
    needle = " ".join(sentence.split()[:4])
    s = {"claims": [{"text": sentence, "needle": needle}]}
    if key == "r1":
        s["mentions"] = [{"citation_text": "Lovelace (2025) Target Study", "doi": X_DOI, "relation": "builds-on", "needle": needle}]
    if key == "r2":
        s["mentions"] = [{"citation_text": "Lovelace (2025)", "title": "Target Study of Review Latency", "relation": "contradicts",
                          "needle": needle}]
    return s


SPECS = {PAPERS[k][0].split()[0]: spec(k) for k in PAPERS}


def claim_links(pack):
    return {"links": [{"src": pack["first_paper"]["claims"][0]["id"], "dst": pack["second_paper"]["claims"][0]["id"],
                       "relation": "contradicts", "rationale": "Latency halved versus unchanged."},
                      {"src": "made-up#c9", "dst": pack["second_paper"]["claims"][0]["id"], "relation": "supports", "rationale": "x"}]}


def test_queue_ranks_paper_cited_by_three_read_papers(kb, run, monkeypatch):
    for key, (title, author, doi, sentence) in PAPERS.items():
        make_pdf(kb.root / "inbox" / f"{key}.pdf", title, [author], {
            "Abstract": f"{title}. " + LOREM, "1 Introduction": sentence + " " + LOREM}, doi=doi)

    # No real network: every request is refused, except the reference lists below.
    def refuse(self, url, **kw):
        raise Offline(url)
    monkeypatch.setattr(Net, "request", refuse)
    refs = {"10.5555/r1": [{"doi": X_DOI, "title": "Target Study of Review Latency", "year": 2025},
                           {"doi": "10.9999/elsewhere", "title": "A Paper Outside The KB", "year": 2024}],
            "10.5555/r2": [{"doi": X_DOI.upper()}, {"doi": "10.9999/elsewhere"}],
            "10.5555/r3": [{"title": "Target study of review latency"}]}
    monkeypatch.setattr(metadata, "openalex_references",
                        lambda net, ids: ([{"arxiv": None, "openalex": None, "s2": None, "year": None, "title": None, **r}
                                           for r in refs.get(ids.get("doi"), [])], 7) if ids.get("doi") else (None, None))
    provider = ScriptedProvider(FakeModel(SPECS, claim_links=claim_links))
    res = sync(kb, offline=False, provider=provider)
    assert res["status"] == "success", res
    assert res["link"]["fetched"] == 4

    store = Store(kb)
    by_title = {fm["title"].split()[0]: fm for _, fm, _ in store.papers()}
    x = by_title["Target"]["paper_id"]
    for k in ("First", "Second", "Third"):
        assert x in by_title[k]["cites"], k
        run("mark", by_title[k]["paper_id"], "read")
    assert [r["relation"] for r in by_title["First"]["related_work"]] == ["builds-on"]
    assert [r["relation"] for r in by_title["Second"]["related_work"]] == ["contradicts"]
    # Claim pairing ran once, for the contradicts edge, and the made-up id was dropped.
    assert res["link"]["claim_pairs_called"] == 1
    links = by_title["Second"]["claim_links"]
    assert links == [{"src": by_title["Second"]["claims"][0]["id"], "dst": by_title["Target"]["claims"][0]["id"],
                      "relation": "contradicts", "rationale": "Latency halved versus unchanged."}]
    assert by_title["First"]["cited_by_count_external"] == 7

    q = run("queue")["queue"]
    assert q[0]["id"] == x
    assert q[0]["breakdown"]["cited_by_read"] == 3
    assert "cited by 3 read papers" in q[0]["why"] and "builds-on, contradicts from 2 read papers" in q[0]["why"]
    external = [r for r in q if not r["in_kb"]]
    assert external and external[0]["id"] == "doi:10.9999/elsewhere" and external[0]["breakdown"]["cited_by_read"] == 2

    g = run("graph", x, "--relation", "cites", "--direction", "in", "--format", "json")
    assert g["edges"] == 3
    contra = run("contradictions")["contradictions"]
    assert len(contra) == 1 and contra[0]["src_text"] and contra[0]["dst_text"]
    out = run("graph", "export", "--format", "graphml")
    assert out["edges"] >= 6

    # Idempotent: a second sync neither refetches nor re-pairs.
    res2 = sync(kb, offline=False, provider=provider)
    assert res2["link"]["fetched"] == 0 and res2["link"]["claim_pairs_called"] == 0
    assert run("validate")["status"] == "success"


def test_offline_citations_fall_back_to_mentions(kb, run):
    for key in ("target", "r1"):
        title, author, doi, sentence = PAPERS[key]
        make_pdf(kb.root / "inbox" / f"{key}.pdf", title, [author], {"Abstract": title + ". " + LOREM, "1 Intro": sentence + " " + LOREM}, doi=doi)
    res = sync(kb, offline=True, provider=ScriptedProvider(FakeModel(SPECS)))
    assert res["status"] == "success", res
    store = Store(kb)
    r1 = next(fm for _, fm, _ in store.papers() if fm["title"].startswith("First"))
    x = next(fm for _, fm, _ in store.papers() if fm["title"].startswith("Target"))
    assert r1["cites"] == [x["paper_id"]]
    assert r1["extraction"]["stages"]["links"]["citations"] == "partial"
