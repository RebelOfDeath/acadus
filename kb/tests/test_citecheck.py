"""`acadus-kb cite-check` and the `cite_check` MCP tool. Every request is answered from recorded JSON and XML in
tests/fixtures/citecheck (Crossref, OpenAlex, and arXiv answers, trimmed to the fields the check reads); no test
reaches the network. `test_two_real_dois_resolve` is the one live test and runs only with ACADUS_KB_LIVE=1."""
import asyncio
import json
import os
from pathlib import Path

import pytest

from acadus_kb import citecheck
from acadus_kb.citecheck import (BibEntry, CheckHTTP, compare, parse_entries, run, skip_reason, surname_match,
                                 title_similarity, venue_conflict)
from acadus_kb.cli import main
from acadus_kb.config import Config
from acadus_kb.kb import KBError
from acadus_kb.mcp_server import build_server
from acadus_kb.net import Net

FIX = Path(__file__).parent / "fixtures" / "citecheck"


def fx(name: str):
    text = (FIX / name).read_text(encoding="utf-8")
    return text if name.endswith(".xml") else json.loads(text)


OPTUNA_DOI = "10.1145/3292500.3330701"
NATURE_DOI = "10.1038/nature14539"
EMPTY_ATOM = '<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"></feed>'
DIJKSTRA = {"status": "ok", "message": {
    "DOI": "10.5555/r3", "title": ["Third Reader Study"], "author": [{"given": "Edsger", "family": "Dijkstra"}],
    "issued": {"date-parts": [[2022]]}, "container-title": ["Journal of Reading"]}}


class FakeResp:
    def __init__(self, status=200, body=None, text=None):
        self.status_code = status
        self.text = text if text is not None else json.dumps(body)
        self.headers = {}

    def json(self):
        return json.loads(self.text)


class FakeWeb:
    """Answers `Net.request` from the recorded fixtures. Anything it was not given is a 404 or an empty result,
    which is how the real services answer an unknown DOI or a search with no hits."""

    def __init__(self):
        self.crossref = {OPTUNA_DOI: fx("crossref_optuna.json"), NATURE_DOI: fx("crossref_nature_dl.json")}
        self.crossref_search = {"optuna": fx("crossref_search_optuna.json")}
        self.openalex_search = {"attention is all": fx("openalex_search_attention.json")}
        self.arxiv = {"1706.03762": fx("arxiv_attention.xml")}
        self.down: set[str] = set()          # hosts that give no answer
        self.calls: list[dict] = []

    def __call__(self, net, url, params=None, headers=None, stream=False):
        params = params or {}
        host = url.split("/")[2]
        self.calls.append({"url": url, "params": params, "headers": net.headers, "host": host})
        if host in self.down:
            return None
        if host == "api.crossref.org":
            if url.endswith("/works"):
                hit = next((v for k, v in self.crossref_search.items() if k in params["query.bibliographic"].lower()), None)
                return FakeResp(200, hit or {"status": "ok", "message": {"items": []}})
            doi = url.split("/works/", 1)[1]
            return FakeResp(200, self.crossref[doi]) if doi in self.crossref else FakeResp(404, text="Resource not found.")
        if host == "api.openalex.org":
            if url.endswith("/works"):
                hit = next((v for k, v in self.openalex_search.items() if k in params["search"].lower()), None)
                return FakeResp(200, hit or {"results": []})
            return FakeResp(404, {"error": "not found"})
        if host == "export.arxiv.org":
            return FakeResp(200, text=self.arxiv.get(params["id_list"], EMPTY_ATOM))
        raise AssertionError(f"unexpected request to {url}")

    def hosts(self) -> list[str]:
        return [c["host"] for c in self.calls]


@pytest.fixture
def web(monkeypatch, tmp_path):
    fake = FakeWeb()
    monkeypatch.setattr(Net, "request", lambda self, url, params=None, headers=None, stream=False: fake(self, url, params, headers, stream))
    monkeypatch.setattr(citecheck, "PACE_DEFAULT_S", 0)
    monkeypatch.setattr(citecheck, "PACE_HOSTS_S", {})
    monkeypatch.setenv(citecheck.CACHE_DIR_ENV, str(tmp_path / "cache"))
    monkeypatch.delenv(citecheck.MAILTO_ENV, raising=False)
    monkeypatch.delenv("ACADUS_KB_ROOT", raising=False)
    return fake


def by_key(report) -> dict:
    return {r["key"]: r for r in report["entries"]}


OPTUNA = """@inproceedings{optuna,
  author = {Akiba, Takuya and Sano, Shotaro and Yanase, Toshihiko and Ohta, Takeru and Koyama, Masanori},
  title = {{Optuna}: A Next-generation Hyperparameter Optimization Framework},
  booktitle = {Proceedings of the 25th ACM SIGKDD International Conference on Knowledge Discovery \\& Data Mining},
  year = {2019}, doi = {10.1145/3292500.3330701}}
"""
ATTENTION = """@article{attention,
  author = {Vaswani, Ashish and Shazeer, Noam and others},
  title = {Attention is all you need}, journal = {arXiv preprint arXiv:1706.03762}, year = 2017}
"""


# Parsing -------------------------------------------------------------------------------------

def parse(text: str) -> dict[str, BibEntry]:
    return {e.key: e for e in parse_entries(text)}


def test_braces_and_latex_accents_are_resolved():
    e = parse(r"""@article{k, author = {M{\"u}ller, Hans and Fran{\c c}ois {\'E}mile Zola and {S{\o}ren} Kierkegaard},
        title = {{BERT}: Pre-training of {D}eep $\alpha$-Nets for \textit{Language} \& Logic},
        journal = {J. of {C}omputing}, year = {2020}}""")["k"]
    assert e.authors == ["Hans Müller", "François Émile Zola", "Søren Kierkegaard"]
    assert e.surnames == ["Müller", "Zola", "Kierkegaard"]
    assert e.title == "BERT: Pre-training of Deep alpha-Nets for Language & Logic"
    assert e.venue == "J. of Computing"


def test_and_others_marks_a_truncated_author_list():
    e = parse("@article{k, author = {Smith, Jane and Doe, John and others}, title = {Some title here}, year = 2020}")["k"]
    assert e.authors == ["Jane Smith", "John Doe"] and e.truncated is True
    assert parse("@article{k, author = {Smith, Jane}, title = {T}, year = 2020}")["k"].truncated is False


def test_names_split_on_and_only_outside_braces_and_surnames_follow_bibtex():
    e = parse("""@book{k, author = {{Barnes and Noble} and Ludwig van Beethoven and van der Berg, Jan and J. R. R. Tolkien and {OpenAI}},
        title = {Names of all sorts}, year = 1999}""")["k"]
    assert e.surnames == ["Barnes and Noble", "van Beethoven", "van der Berg", "Tolkien", "OpenAI"]
    assert e.authors[2] == "Jan van der Berg"


def test_string_macros_and_concatenation_are_expanded():
    e = parse("""@string{acm = "ACM Computing Surveys"}
        @string{csur = "(CSUR)"}
        @article{k, author = {Smith, Jane}, title = {A survey of things}, journal = acm # " " # csur, year = 2020}""")["k"]
    assert e.venue == "ACM Computing Surveys (CSUR)"


def test_crossref_fields_come_from_the_parent_but_names_and_titles_do_not():
    entries = parse("""@proceedings{icse21, title = {Proceedings of ICSE 2021}, year = {2021}, editor = {Chair, Some}}
        @inproceedings{child, author = {Smith, Jane}, title = {A paper in it}, crossref = {icse21}}
        @article{ownyear, author = {Roe, Rick}, title = {Another one}, year = {2010}, crossref = {icse21}}""")
    child = entries["child"]
    assert (child.year, child.venue, child.authors, child.title) == (2021, "Proceedings of ICSE 2021", ["Jane Smith"], "A paper in it")
    assert entries["ownyear"].year == 2010


def test_months_in_any_spelling():
    texts = {"jan": 1, "{March}": 3, "5": 5, "sept": 9, "{Dec.}": 12, "13": None, "nonsense": None}
    for raw, expected in texts.items():
        e = parse(f"@article{{k, author = {{A, B}}, title = {{Title of the paper}}, year = 2020, month = {raw}}}")["k"]
        assert e.month == expected, raw
    assert parse("@article{k, author = {A, B}, title = {Title of the paper}, date = {2021-05-03}}")["k"].month == 5
    assert parse("@article{k, author = {A, B}, title = {Title of the paper}, date = {2021-05-03}}")["k"].year == 2021


def test_comments_and_preambles_are_not_entries():
    entries = parse_entries("@comment{@article{ghost, title = {no}}}\n@preamble{\"\\newcommand{\\x}{y}\"}\n"
                            "@article{real, author = {A, B}, title = {A real entry}, year = 2020}")
    assert [e.key for e in entries] == ["real"]


def test_identifiers_are_found_wherever_an_entry_keeps_them():
    ids = {
        "a": ("doi = {https://doi.org/10.1145/3292500.3330701}", ("10.1145/3292500.3330701", None)),
        "b": ("url = {https://doi.org/10.1038/NATURE14539}", ("10.1038/nature14539", None)),
        "c": ("eprint = {1706.03762v5}, archiveprefix = {arXiv}", (None, "1706.03762")),
        "d": ("journal = {arXiv preprint arXiv:1706.03762}", (None, "1706.03762")),
        "e": ("url = {https://arxiv.org/abs/1706.03762}", (None, "1706.03762")),
        "f": ("doi = {10.48550/arXiv.1706.03762}", (None, "1706.03762")),
        "g": ("note = {doi: 10.1145/3292500.3330701.}", ("10.1145/3292500.3330701", None)),
        "h": ("publisher = {Springer}", (None, None)),
    }
    entries = parse("\n".join(f"@article{{{k}, author = {{A, B}}, title = {{Title of the paper}}, year = 2020, {v[0]}}}" for k, v in ids.items()))
    for k, (_, expected) in ids.items():
        assert (entries[k].doi, entries[k].arxiv) == expected, k


# Matching ------------------------------------------------------------------------------------

def test_titles_compare_without_case_accents_braces_or_a_missing_subtitle():
    assert title_similarity("{BERT}: Pre-Training of Deep Bidirectional Transformers", "BERT: pre-training of deep bidirectional transformers") == 1.0
    assert title_similarity("Naïve Bayes for Müller", "Naive Bayes for Muller") == 1.0
    assert title_similarity("Optuna: A Next-generation Hyperparameter Optimization Framework", "Optuna") >= 0.97
    assert title_similarity("Attention Is All You Need In Speech Separation", "Attention Is All You Need") < citecheck.TITLE_MATCH
    assert title_similarity("Deep learning", "Deep learning for code search") < 0.7
    assert title_similarity("Attention is all we need", "Attention Is All You Need") < citecheck.TITLE_MATCH
    assert title_similarity("", "x") == 0.0


def test_surnames_match_through_accents_particles_and_small_misspellings():
    assert surname_match("Müller", "Muller")
    assert surname_match("van der Berg", "Berg")
    assert surname_match("Kierkegaard", "Kierkegard")
    assert not surname_match("Smith", "Smyth") and not surname_match("Lee", "Li")


@pytest.mark.parametrize("bib,found,conflict", [
    ("Proceedings of the 25th ACM SIGKDD", "Proceedings of the 25th ACM SIGKDD International Conference on Knowledge Discovery & Data Mining", False),
    ("IEEE Trans. Softw. Eng.", "IEEE Transactions on Software Engineering", False),
    ("ICSE", "2021 IEEE/ACM 43rd International Conference on Software Engineering (ICSE)", False),
    ("NeurIPS", "Advances in Neural Information Processing Systems", False),
    ("arXiv preprint arXiv:1706.03762", "Journal of Machine Learning Research", False),
    ("Nature", "Nature", False),
    ("Journal of Machine Learning Research", "Neural Computation Letters", True),
    ("ICSE", "Proceedings of the Foundations of Software Engineering (FSE)", True),
    (None, "Nature", False),
])
def test_a_venue_conflicts_only_when_clearly_a_different_one(bib, found, conflict):
    assert venue_conflict(bib, found) is conflict


def entry(**kw) -> BibEntry:
    base = {"key": "k", "type": "article", "title": "A title about things", "authors": ["Jane Smith", "John Doe"],
            "surnames": ["Smith", "Doe"], "year": 2020, "venue": "Journal of Things"}
    return BibEntry(**{**base, **kw})


def rec(**kw) -> dict:
    base = {"title": "A title about things", "authors": ["Jane Smith", "John Doe"], "year": 2020, "venue": "Journal of Things"}
    return {**base, **kw}


def test_compare_reports_each_differing_field_with_both_values():
    diffs, notes = compare(entry(), rec(title="Something else entirely", year=2012, authors=["A. Nobody"], venue="Studies in Rocks"), True)
    assert {d["field"]: (d["bib"], d["found"]) for d in diffs if d["field"] in ("title", "year", "venue")} == {
        "title": ("A title about things", "Something else entirely"), "year": (2020, 2012),
        "venue": ("Journal of Things", "Studies in Rocks")}
    authors = next(d for d in diffs if d["field"] == "authors")
    assert authors["bib"] == ["Jane Smith", "John Doe"] and authors["found"] == ["A. Nobody"] and authors["unmatched"]
    assert compare(entry(), rec(), True) == ([], [])


def test_a_year_one_apart_is_a_note_and_a_stray_author_in_a_long_list_is_a_note():
    diffs, notes = compare(entry(year=2019), rec(), True)
    assert diffs == [] and "within one year" in notes[0]
    five = entry(authors=list("ABCDE"), surnames=["Aa", "Bb", "Cc", "Dd", "Ee"])
    diffs, notes = compare(five, rec(authors=["X Aa", "Y Bb", "Z Cc", "W Dd", "V Ff"]))
    assert diffs == [] and "author not in the record" in notes[0]
    diffs, _ = compare(five, rec(authors=["X Zz", "Y Bb", "Z Cc", "W Dd", "V Ee"]))
    assert [d["field"] for d in diffs] == ["authors"]       # the first author is wrong


def test_venue_is_compared_only_for_records_whose_venue_can_be_trusted():
    assert compare(entry(), rec(venue="Studies in Rocks"), venue_reliable=False)[0] == []
    assert compare(entry(type="book", venue="Springer"), rec(venue="Studies in Rocks"), venue_reliable=True)[0] == []


def test_skip_reasons():
    assert "web page" in skip_reason(entry(type="misc", url="https://example.com"))
    assert skip_reason(entry(type="software")).startswith("@software")
    assert "no title" in skip_reason(entry(title=None))
    assert "too short" in skip_reason(entry(title="BERT"))
    assert "no author" in skip_reason(entry(authors=[], surnames=[]))
    assert skip_reason(entry()) is None


# Classification ------------------------------------------------------------------------------

def check(text: str, web, **kw) -> dict:
    return by_key(run(text, **kw))


def test_a_doi_that_resolves_and_agrees_is_verified(web):
    r = check(OPTUNA, web)["optuna"]
    assert (r["status"], r["matched_by"], r["source"]) == ("verified", "doi", "crossref")
    assert r["differences"] == [] and r["found"]["doi"] == OPTUNA_DOI and r["kb"] is None
    assert web.hosts() == ["api.crossref.org"]


def test_an_arxiv_id_is_checked_against_arxiv(web):
    r = check(ATTENTION, web)["attention"]
    assert (r["status"], r["matched_by"], r["source"]) == ("verified", "arxiv", "arxiv")
    assert r["bib"]["authors"] == ["Ashish Vaswani", "Noam Shazeer"]
    assert r["found"]["year"] == 2017 and web.hosts() == ["export.arxiv.org"]


def test_a_title_author_and_year_match_verifies_without_an_identifier(web):
    text = "@article{k, author = {Vaswani, Ashish and Shazeer, Noam}, title = {{Attention} Is All You Need}, year = {2017}}"
    r = check(text, web)["k"]
    assert (r["status"], r["matched_by"], r["source"]) == ("verified", "title", "openalex")
    assert web.hosts() == ["api.openalex.org"]          # a hit there makes the Crossref search unnecessary


def test_the_crossref_title_search_runs_when_openalex_finds_nothing(web):
    text = "@article{k, author = {Akiba, Takuya}, title = {Optuna: A Next-generation Hyperparameter Optimization Framework}, year = 2019}"
    r = check(text, web)["k"]
    assert (r["status"], r["source"], r["found"]["doi"]) == ("verified", "crossref", OPTUNA_DOI)
    assert web.hosts() == ["api.openalex.org", "api.crossref.org"]


def test_a_doi_with_the_wrong_title_year_and_authors_is_a_mismatch(web):
    text = """@article{k, author = {Nobody, Nemo}, title = {Cooking with cheese}, year = {2001}, doi = {10.1038/nature14539}}"""
    r = check(text, web)["k"]
    assert r["status"] == "mismatch" and r["matched_by"] == "doi"
    fields = {d["field"]: d for d in r["differences"]}
    assert set(fields) == {"title", "year", "authors"}
    assert fields["title"] == {"field": "title", "bib": "Cooking with cheese", "found": "Deep learning"}
    assert (fields["year"]["bib"], fields["year"]["found"]) == (2001, 2015)
    assert "differ" in r["reason"]


def test_a_wrong_venue_is_a_mismatch_for_a_crossref_record(web):
    text = OPTUNA.replace("Proceedings of the 25th ACM SIGKDD International Conference on Knowledge Discovery \\& Data Mining",
                          "Neural Computation Letters")
    r = check(text, web)["optuna"]
    assert r["status"] == "mismatch" and [d["field"] for d in r["differences"]] == ["venue"]
    assert r["differences"][0]["found"].endswith("Knowledge Discovery & Data Mining")   # decoded, not &amp;


def test_a_doi_that_goes_nowhere_but_a_title_that_exists_is_a_mismatch_on_the_doi(web):
    text = OPTUNA.replace(OPTUNA_DOI, "10.1145/0000000.0000000")
    r = check(text, web)["optuna"]
    assert r["status"] == "mismatch" and r["matched_by"] == "title"
    assert r["differences"][0] == {"field": "doi", "bib": "10.1145/0000000.0000000", "found": OPTUNA_DOI}
    assert "does not resolve" in r["reason"]


def test_a_doi_that_goes_nowhere_and_a_title_nobody_has_is_not_found(web):
    text = "@article{k, author = {Nobody, Nemo}, title = {Purple elephants in quantum chromodynamics}, year = {2020}, doi = {10.9999/nothing}}"
    r = check(text, web)["k"]
    assert r["status"] == "not_found" and "10.9999/nothing does not resolve" in r["reason"]


def test_an_unknown_paper_is_not_found(web):
    r = check("@article{k, author = {Nobody, Nemo}, title = {Purple elephants in quantum chromodynamics}, year = {2020}}", web)["k"]
    assert r["status"] == "not_found" and "title, an author, and the year" in r["reason"]
    assert r["found"] is None and web.hosts() == ["api.openalex.org", "api.crossref.org"]


def test_the_right_title_with_the_wrong_year_and_authors_is_a_mismatch(web):
    text = "@article{k, author = {Nobody, Nemo}, title = {Attention is all you need}, year = {2009}}"
    r = check(text, web)["k"]
    assert r["status"] == "mismatch" and r["matched_by"] == "title"
    assert {d["field"] for d in r["differences"]} == {"year", "authors"}


def test_a_changed_title_with_the_right_authors_and_year_is_a_mismatch_on_the_title(web):
    text = "@article{k, author = {Vaswani, Ashish}, title = {Attention is all we need}, year = {2017}}"
    r = check(text, web)["k"]
    assert r["status"] == "mismatch" and [d["field"] for d in r["differences"]] == ["title"]
    assert r["differences"][0]["found"] == "Attention Is All You Need"


def test_a_title_match_needs_an_author_in_common_and_the_year_within_one(web):
    verified = check("@article{k, author = {Vaswani, Ashish}, title = {Attention is all you need}, year = {2018}}", web)["k"]
    assert verified["status"] == "verified" and "within one year" in verified["notes"][0]
    far = check("@article{k, author = {Vaswani, Ashish}, title = {Attention is all you need}, year = {2012}}", web)["k"]
    assert far["status"] == "mismatch" and [d["field"] for d in far["differences"]] == ["year"]


def test_entries_with_too_little_to_look_up_are_skipped_with_a_reason(web):
    text = """@misc{site, title = {Some site worth visiting}, url = {https://example.com}}
        @software{tool, author = {Roe, Rick}, title = {A useful tool}, year = 2020}
        @article{noauthor, title = {A paper with no author at all}, year = 2020}
        @article{short, author = {Roe, Rick}, title = {BERT}, year = 2019}
        @unpublished{draft, author = {Roe, Rick}, title = {A draft of something big}, year = 2024}"""
    out = check(text, web)
    assert {k: r["status"] for k, r in out.items()} == dict.fromkeys(out, "skipped")
    assert all(r["reason"] for r in out.values()) and web.calls == []


def test_a_longer_title_with_the_same_start_is_a_different_paper(web):
    # OpenAlex returns "Attention Is All You Need" and "... In Speech Separation" for both; each must be told apart.
    speech = "@article{k, author = {Subakan, Cem and Ravanelli, Mirco}, title = {Attention is all you need in speech separation}, year = {2021}}"
    r = check(speech, web)["k"]
    assert r["status"] == "verified" and r["found"]["title"] == "Attention Is All You Need In Speech Separation"
    wrong = "@article{k, author = {Vaswani, Ashish}, title = {Attention is all you need in speech separation}, year = {2017}}"
    r = check(wrong, web)["k"]
    assert r["status"] == "mismatch" and {d["field"] for d in r["differences"]} == {"year", "authors"}
    assert r["found"]["year"] == 2021


# Services that fail, caching, offline ---------------------------------------------------------

def test_an_unreachable_service_is_not_found_with_the_reason_and_counted(web):
    web.down.add("api.crossref.org")
    report = run(OPTUNA, None)
    r = by_key(report)["optuna"]
    assert r["status"] == "not_found" and "lookup failed" in r["reason"] and "api.crossref.org" in r["reason"]
    assert report["summary"]["lookup_errors"] > 0


def test_a_host_that_keeps_failing_is_not_asked_again(web):
    web.down.add("api.crossref.org")
    many = "\n".join(OPTUNA.replace("optuna", f"opt{i}").replace(OPTUNA_DOI, f"10.1145/{i}") for i in range(8))
    run(many, None)
    assert web.hosts().count("api.crossref.org") == citecheck.BREAKER_FAILURES


def test_a_second_run_is_answered_from_the_cache(web):
    first = run(OPTUNA + ATTENTION, None)
    n = len(web.calls)
    second = run(OPTUNA + ATTENTION, None)
    assert len(web.calls) == n and by_key(second) == by_key(first)


def test_a_404_is_cached_too(web):
    text = "@article{k, author = {Nobody, Nemo}, title = {Purple elephants in quantum chromodynamics}, year = {2020}, doi = {10.9999/nothing}}"
    run(text, None)
    n = len(web.calls)
    run(text, None)
    assert len(web.calls) == n


def test_offline_reads_only_the_cache(web):
    run(OPTUNA, None)
    n = len(web.calls)
    report = run(OPTUNA + ATTENTION, None, offline=True)
    out = by_key(report)
    assert len(web.calls) == n and report["offline"] is True
    assert out["optuna"]["status"] == "verified"
    assert out["attention"]["status"] == "not_found" and "offline" in out["attention"]["reason"]
    assert report["summary"]["offline_misses"] >= 1


def test_the_contact_email_comes_from_the_environment_and_is_never_invented(web, monkeypatch, tmp_path):
    run(OPTUNA.replace(OPTUNA_DOI, "10.1145/1"), None)
    assert all("mailto" not in c["params"] and "mailto" not in c["headers"]["User-Agent"] for c in web.calls)
    web.calls.clear()
    monkeypatch.setenv(citecheck.CACHE_DIR_ENV, str(tmp_path / "second-cache"))
    monkeypatch.setenv(citecheck.MAILTO_ENV, "someone@example.org")
    run(OPTUNA.replace(OPTUNA_DOI, "10.1145/2"), None)
    searches = [c for c in web.calls if c["url"].endswith("/works")]
    assert searches and all(c["params"]["mailto"] == "someone@example.org" for c in searches)
    assert all("someone@example.org" in c["headers"]["User-Agent"] for c in web.calls)


def test_a_429_is_retried_after_the_wait_the_service_names(monkeypatch):
    import requests
    sleeps, answers = [], [FakeResp(429), FakeResp(200, {"ok": True})]
    answers[0].headers = {"Retry-After": "3"}
    net = Net(Config({}))
    monkeypatch.setattr(net.session, "get", lambda *a, **k: answers.pop(0))
    monkeypatch.setattr("acadus_kb.net.time.sleep", sleeps.append)
    http = CheckHTTP(net, cache_dir=None, pace={})
    assert http.get_json("https://api.crossref.org/works/10.1/x") == {"ok": True}
    assert sleeps == [3.0] and isinstance(net.session, requests.Session)


def test_the_check_paces_requests_to_one_host(web, monkeypatch):
    waits = []
    monkeypatch.setattr(citecheck, "PACE_DEFAULT_S", 0.5)
    http = citecheck.build_http(None)
    http.sleep = waits.append
    for i in range(3):
        http.get_json(f"https://api.crossref.org/works/10.1145/{i}")
    assert len(waits) == 2 and all(0 < w <= 0.5 for w in waits)


def test_a_cache_in_a_read_only_place_costs_the_cache_not_the_check(web, tmp_path):
    blocked = tmp_path / "blocked"
    blocked.write_text("a file where the cache folder should be")
    http = citecheck.build_http(None, cache_dir=blocked / "sub")
    assert by_key(run(OPTUNA, None, http=http))["optuna"]["status"] == "verified"


# Entry selection and errors -------------------------------------------------------------------

def test_only_limits_the_check_to_the_named_keys(web):
    out = run(OPTUNA + ATTENTION, None, only=["attention"])
    assert [r["key"] for r in out["entries"]] == ["attention"] and out["summary"]["total"] == 1
    assert web.hosts() == ["export.arxiv.org"]


def test_an_unknown_key_and_a_text_without_entries_are_refused(web):
    with pytest.raises(KBError, match="no entry with the key nope"):
        run(OPTUNA, None, only=["nope"])
    with pytest.raises(KBError, match="no BibTeX entries"):
        run("just some words, not a bibliography", None)


# The knowledge base -----------------------------------------------------------------------

DIJKSTRA_BIB = """@article{dijkstra,
  author = {Dijkstra, Edsger}, title = {Third Reader Study}, journal = {Journal of Reading}, year = {2022}, doi = {10.5555/r3}}
@article{elsewhere, author = {Roe, Rick}, title = {A study the knowledge base does not have}, year = {2020}, doi = {10.5555/zzz}}
"""


@pytest.fixture
def web_kb(web, golden_kb):
    web.crossref["10.5555/r3"] = DIJKSTRA
    web.crossref["10.5555/zzz"] = {"status": "ok", "message": {
        "DOI": "10.5555/zzz", "title": ["A study the knowledge base does not have"], "author": [{"given": "Rick", "family": "Roe"}],
        "issued": {"date-parts": [[2020]]}, "container-title": ["Journal of Absence"]}}
    return golden_kb


def test_each_entry_says_whether_its_paper_is_in_the_knowledge_base(web_kb):
    report = run(DIJKSTRA_BIB, web_kb)
    out = by_key(report)
    assert out["dijkstra"]["kb"]["in_kb"] is True and out["dijkstra"]["kb"]["paper_id"] == "dijkstra2022thirdreader-7m7dee"
    assert out["dijkstra"]["kb"]["match"].startswith("same doi")
    assert out["elsewhere"]["kb"] == {"in_kb": False, "paper_id": None, "match": None}
    assert report["summary"]["in_kb"] == 1 and report["knowledge_base"] == str(web_kb.root)
    assert (web_kb.state / "cache" / "citecheck").is_dir()          # lookups are cached beside the other caches


def test_an_entry_found_by_title_is_matched_to_the_knowledge_base_by_title(web_kb):
    text = "@article{k, author = {Dijkstra, Edsger}, title = {Third reader study}, year = {2022}}"
    out = by_key(run(text, web_kb))
    assert out["k"]["kb"]["in_kb"] is True and "title" in out["k"]["kb"]["match"]


def test_offline_the_knowledge_base_stands_in_for_the_lookup(web_kb, web):
    report = run(DIJKSTRA_BIB, web_kb, offline=True)
    out = by_key(report)
    assert web.calls == []
    assert out["dijkstra"]["status"] == "verified" and out["dijkstra"]["matched_by"] == "kb"
    assert out["dijkstra"]["found"]["paper_id"] == "dijkstra2022thirdreader-7m7dee"
    assert out["elsewhere"]["status"] == "not_found" and "offline" in out["elsewhere"]["reason"]
    wrong = DIJKSTRA_BIB.replace("year = {2022}", "year = {2001}")
    assert by_key(run(wrong, web_kb, offline=True))["dijkstra"]["status"] == "mismatch"


# The command ---------------------------------------------------------------------------------

@pytest.fixture
def bib_file(tmp_path):
    def make(text, name="refs.bib"):
        p = tmp_path / name
        p.write_text(text, encoding="utf-8")
        return str(p)
    return make


def cli(capsys, *argv):
    code = main(list(argv))
    out = capsys.readouterr()
    return code, out.out, out.err


def test_exit_zero_when_everything_is_verified_or_skipped(web, bib_file, capsys):
    path = bib_file(OPTUNA + ATTENTION + "@misc{site, title = {Some site worth visiting}, url = {https://example.com}}")
    code, out, _ = cli(capsys, "cite-check", path)
    assert code == 0
    assert out.strip().splitlines() == ["3 entries: 2 verified, 0 mismatch, 0 not found, 1 skipped"]


def test_exit_one_with_a_line_per_problem_entry_and_a_summary(web, bib_file, capsys):
    bad = "@article{ghost, author = {Nobody, Nemo}, title = {Purple elephants in quantum chromodynamics}, year = {2020}}"
    wrong = OPTUNA.replace("year = {2019}", "year = {2012}").replace("optuna", "wrongyear")
    code, out, _ = cli(capsys, "cite-check", bib_file(OPTUNA + wrong + bad))
    lines = out.strip().splitlines()
    assert code == 1 and len(lines) == 3
    assert lines[0].startswith("mismatch   wrongyear: year: bib 2012, found 2019")
    assert lines[1].startswith("not_found  ghost: ")
    assert lines[2] == "3 entries: 1 verified, 1 mismatch, 1 not found, 0 skipped"


def test_json_prints_the_full_report_on_one_line(web, bib_file, capsys):
    code, out, _ = cli(capsys, "cite-check", bib_file(OPTUNA), "--json")
    report = json.loads(out)
    assert code == 0 and len(out.strip().splitlines()) == 1
    assert report["status"] == "success" and report["summary"]["verified"] == 1
    assert report["entries"][0]["found"]["doi"] == OPTUNA_DOI and report["knowledge_base"] is None


def test_quiet_prints_only_the_json(web, bib_file, capsys):
    code, out, _ = cli(capsys, "-q", "cite-check", bib_file(OPTUNA))
    assert code == 0 and json.loads(out)["summary"]["total"] == 1


def test_only_and_timeout_reach_the_check(web, bib_file, capsys):
    code, out, _ = cli(capsys, "cite-check", bib_file(OPTUNA + ATTENTION), "--only", "attention", "--timeout", "5", "--json")
    assert [e["key"] for e in json.loads(out)["entries"]] == ["attention"] and code == 0


@pytest.mark.parametrize("argv", [
    ["cite-check"], ["cite-check", "a.bib", "--timeout", "soon"], ["cite-check", "a.bib", "--nope"]])
def test_a_malformed_command_line_exits_two(argv, capsys):
    with pytest.raises(SystemExit) as e:
        main(argv)
    assert e.value.code == 2


def test_usage_errors_exit_two_and_say_why_on_stderr(web, bib_file, capsys, tmp_path):
    code, out, err = cli(capsys, "cite-check", str(tmp_path / "missing.bib"))
    assert (code, out) == (2, "") and "no such file" in err
    code, _, err = cli(capsys, "cite-check", bib_file(OPTUNA), "--only", "nope")
    assert code == 2 and "no entry with the key nope" in err
    code, _, err = cli(capsys, "cite-check", bib_file("not a bibliography at all"))
    assert code == 2 and "no BibTeX entries" in err
    code, _, err = cli(capsys, "--kb", str(tmp_path / "nowhere"), "cite-check", bib_file(OPTUNA))
    assert code == 2 and "acadus-kb.toml" in err
    assert web.calls == []


def test_inside_a_knowledge_base_the_command_reports_membership(web_kb, bib_file, capsys):
    code, out, _ = cli(capsys, "cite-check", bib_file(DIJKSTRA_BIB))
    assert code == 0 and out.strip().splitlines()[-1] == "2 entries: 2 verified, 0 mismatch, 0 not found, 0 skipped; 1 in the knowledge base"
    code, out, _ = cli(capsys, "cite-check", bib_file(DIJKSTRA_BIB), "--json")
    assert json.loads(out)["entries"][0]["kb"]["paper_id"] == "dijkstra2022thirdreader-7m7dee"


def test_a_knowledge_base_is_found_from_the_folder_of_the_bib_file(web, golden_kb, tmp_path, monkeypatch, capsys):
    web.crossref["10.5555/r3"] = DIJKSTRA
    elsewhere = tmp_path / "paper"
    elsewhere.mkdir()
    (elsewhere / "refs.bib").write_text(DIJKSTRA_BIB.split("@article{elsewhere")[0])
    monkeypatch.delenv("ACADUS_KB_ROOT", raising=False)
    monkeypatch.chdir(elsewhere)
    code, out, _ = cli(capsys, "cite-check", "refs.bib", "--json")
    assert code == 0 and json.loads(out)["knowledge_base"] is None          # no knowledge base above `paper/`
    inside = golden_kb.root / "notes"
    inside.mkdir()
    (inside / "refs.bib").write_text(DIJKSTRA_BIB.split("@article{elsewhere")[0])
    monkeypatch.chdir(tmp_path)
    code, out, _ = cli(capsys, "cite-check", str(inside / "refs.bib"), "--json")
    assert json.loads(out)["knowledge_base"] == str(golden_kb.root)


# The MCP tool --------------------------------------------------------------------------------

def call(server, args) -> dict:
    result = asyncio.run(server.call_tool("cite_check", args))
    assert not result.is_error, result
    if isinstance(result.structured_content, dict) and "status" in result.structured_content:
        return result.structured_content
    return json.loads(result.content[0].text)


def test_the_tool_advertises_its_schema(golden_kb):
    tool = {t.name: t for t in asyncio.run(build_server(golden_kb).list_tools())}["cite_check"]
    props = tool.input_schema["properties"]
    assert tool.input_schema["required"] == ["bib"] and set(props) == {"bib", "offline", "only", "timeout"}
    assert props["offline"]["default"] is False and props["timeout"]["default"] == 20.0


def test_the_tool_returns_the_report_of_bibtex_text(web_kb):
    report = call(build_server(web_kb), {"bib": DIJKSTRA_BIB})
    assert report["status"] == "success" and report["summary"]["verified"] == 2 and report["summary"]["in_kb"] == 1
    assert report["entries"][0]["kb"]["paper_id"] == "dijkstra2022thirdreader-7m7dee"
    cli_report = run(DIJKSTRA_BIB, web_kb)
    assert report == json.loads(json.dumps(cli_report))


def test_the_tool_reads_a_bib_path_relative_to_the_project_or_absolute(web_kb):
    project = web_kb.root.parent
    (project / "refs.bib").write_text(DIJKSTRA_BIB)
    server = build_server(web_kb)
    relative = call(server, {"bib": "refs.bib"})
    absolute = call(server, {"bib": str(project / "refs.bib")})
    assert relative["summary"]["total"] == absolute["summary"]["total"] == 2
    assert relative["file"] == str(project / "refs.bib")
    missing = call(server, {"bib": "missing.bib"})
    assert missing["status"] == "failure" and "no .bib file 'missing.bib'" in missing["reason"]


def test_the_tool_reads_only_bib_files(web_kb):
    (web_kb.root.parent / "notes.txt").write_text(DIJKSTRA_BIB)
    refused = call(build_server(web_kb), {"bib": "notes.txt"})
    assert refused["status"] == "failure" and "not a .bib file" in refused["reason"]
    assert call(build_server(web_kb), {"bib": DIJKSTRA_BIB, "only": ["nope"]})["reason"].startswith("no entry with the key nope")


def test_a_server_with_roles_takes_text_but_never_a_path(web_kb):
    (web_kb.root.parent / "refs.bib").write_text(DIJKSTRA_BIB)
    server = build_server(web_kb, role="reader")
    refused = call(server, {"bib": "refs.bib"})
    assert refused["status"] == "failure" and "not a path" in refused["reason"]
    assert call(server, {"bib": DIJKSTRA_BIB})["summary"]["total"] == 2


def test_the_tool_works_in_read_only_mode_and_changes_no_record(web_kb):
    before = sorted(str(p.relative_to(web_kb.root)) for d in ("papers", "concepts", "challenges", "proposals")
                    for p in (web_kb.root / d).rglob("*") if p.is_file())
    server = build_server(web_kb, read_only=True)
    assert "cite_check" in {t.name for t in asyncio.run(server.list_tools())}
    assert call(server, {"bib": DIJKSTRA_BIB, "only": ["dijkstra"]})["summary"]["total"] == 1
    after = sorted(str(p.relative_to(web_kb.root)) for d in ("papers", "concepts", "challenges", "proposals")
                   for p in (web_kb.root / d).rglob("*") if p.is_file())
    assert before == after


def test_the_tool_offline_makes_no_request(web_kb, web):
    report = call(build_server(web_kb), {"bib": DIJKSTRA_BIB, "offline": True})
    assert web.calls == [] and report["summary"]["verified"] == 1 and report["offline"] is True


# Live --------------------------------------------------------------------------------------

@pytest.mark.live
@pytest.mark.skipif(os.environ.get("ACADUS_KB_LIVE") != "1", reason="set ACADUS_KB_LIVE=1 to ask the real services")
def test_two_real_dois_resolve(tmp_path, monkeypatch):
    monkeypatch.setenv(citecheck.CACHE_DIR_ENV, str(tmp_path / "cache"))
    report = run(OPTUNA + """@article{lecun,
      author = {LeCun, Yann and Bengio, Yoshua and Hinton, Geoffrey}, title = {Deep learning}, journal = {Nature}, year = {2015},
      doi = {10.1038/nature14539}}""", None, timeout=30)
    assert [r["status"] for r in report["entries"]] == ["verified", "verified"], report
    assert citecheck.exit_code(report) == 0
