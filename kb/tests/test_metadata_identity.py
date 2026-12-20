"""The identity guard: the primary source's title and authors are authoritative,
and an enrichment record joins only when it is the same paper. The fixtures are
recorded responses, including OpenAlex's corrupted work W3177813494, which
answers for the Codex paper's arXiv id with the DOI and title of another paper."""
import json
from pathlib import Path


from acadus_kb import metadata
from acadus_kb.acquire import acquire_paper, load_attempts
from acadus_kb.cli import main
from acadus_kb.dedupe import scan
from acadus_kb.ids import derive_paper_id
from acadus_kb.intake import intake
from acadus_kb.kb import Store
from acadus_kb.pipeline import sync
from acadus_kb.providers.scripted import ScriptedProvider
from acadus_kb.render import Labels
from acadus_kb.sources import Candidate

FIX = Path(__file__).parent / "fixtures" / "metadata"
CODEX = "Evaluating Large Language Models Trained on Code"
WRONG_TITLE = "A Direction-Aware Study of LLM-Based Code Translation Across Eight Programming Languages"
WRONG_DOI = "10.4230/lipics.esem.2026.34"


def fx(name: str):
    text = (FIX / name).read_text(encoding="utf-8")
    return text if name.endswith(".xml") else json.loads(text)


class FakeNet:
    """Serves recorded responses by URL; anything else is a miss."""
    offline = False
    email = ""

    def __init__(self, json_by_url=None, text_by_url=None):
        self.json_by_url = json_by_url or {}
        self.text_by_url = text_by_url or {}
        self.requested: list[str] = []

    def get_json(self, url, params=None, headers=None):
        self.requested.append(url)
        return self.json_by_url.get(url)

    def get_text(self, url, params=None, headers=None):
        self.requested.append(url)
        return self.text_by_url.get(url)

    def get_pdf(self, url, headers=None, max_bytes=0):
        return None


ARXIV_URL = "https://export.arxiv.org/api/query"
OA_URL = "https://api.openalex.org/works/doi:10.48550/arXiv.2107.03374"
S2_URL = "https://api.semanticscholar.org/graph/v1/paper/ARXIV:2107.03374"


def codex_net(arxiv=True, s2=True) -> FakeNet:
    return FakeNet(
        json_by_url={OA_URL: fx("openalex_W3177813494.json"), **({S2_URL: fx("s2_ARXIV_2107.03374.json")} if s2 else {})},
        text_by_url={ARXIV_URL: fx("arxiv_2107.03374.xml")} if arxiv else {})


def test_arxiv_title_and_ids_beat_the_corrupted_openalex_record():
    meta = metadata.lookup(codex_net(), {"arxiv": "2107.03374"})
    assert meta["title"] == CODEX
    assert meta["authors"][:2] == ["Mark Chen", "Jerry Tworek"]
    assert meta["source_ids"] == {"arxiv": "2107.03374"}   # neither the lipics DOI nor the OpenAlex id
    assert meta["year"] == 2021
    assert len(meta["warnings"]) == 1 and "openalex" in meta["warnings"][0] and WRONG_DOI in meta["warnings"][0]


def test_a_matching_enrichment_record_still_contributes_ids_and_fields():
    net = codex_net()
    net.json_by_url[OA_URL] = {**fx("openalex_W3177813494.json"), "display_name": CODEX, "doi": None,
                               "ids": {"openalex": "https://openalex.org/W3177813494"}}
    meta = metadata.lookup(net, {"arxiv": "2107.03374"})
    assert meta["source_ids"]["openalex"] == "W3177813494" and meta["cited_by_count"] == 9000
    assert meta["warnings"] == []


def test_a_year_more_than_one_apart_drops_the_enrichment_record():
    net = codex_net()
    net.json_by_url[OA_URL] = {**fx("openalex_W3177813494.json"), "display_name": CODEX, "publication_year": 2024,
                               "doi": None, "ids": {"openalex": "https://openalex.org/W3177813494"}}
    meta = metadata.lookup(net, {"arxiv": "2107.03374"})
    assert "openalex" not in meta["source_ids"] and "year 2024" in meta["warnings"][0]


def test_without_the_primary_record_a_source_that_names_the_id_is_the_authority():
    meta = metadata.lookup(codex_net(arxiv=False), {"arxiv": "2107.03374"})
    assert meta["title"] == CODEX and meta["source_ids"].get("s2")
    assert "openalex" not in meta["source_ids"] and "doi" not in meta["source_ids"]
    assert any("openalex" in w for w in meta["warnings"])


def test_without_any_record_that_names_the_id_nothing_is_taken():
    meta = metadata.lookup(codex_net(arxiv=False, s2=False), {"arxiv": "2107.03374"})
    assert meta["title"] is None and meta["source_ids"] == {"arxiv": "2107.03374"}
    assert "does not name" in meta["warnings"][0]


def test_the_title_the_caller_already_has_is_authoritative():
    meta = metadata.lookup(codex_net(arxiv=False, s2=False), {"arxiv": "2107.03374"},
                           title=CODEX, year=2021, authors=["Mark Chen"])
    assert meta["title"] == CODEX and meta["authors"] == ["Mark Chen"] and "doi" not in meta["source_ids"]
    assert meta["warnings"]


def test_intake_keeps_the_arxiv_identity_and_reports_the_mismatch(kb):
    store = Store(kb)
    cand = Candidate(source="arxiv", origin="2107.03374", source_ids={"arxiv": "2107.03374"})
    res = intake(kb, store, [cand], codex_net())
    (pid,) = res["new"]
    fm, _ = store.doc(store.paper_rel(pid))
    assert fm["title"] == CODEX and fm["year"] == 2021
    assert fm["source_ids"] == {"arxiv": "2107.03374"}
    assert pid == derive_paper_id(fm["authors"], 2021, CODEX, {"arxiv": "2107.03374"})
    assert pid.startswith("chen2021evaluating")
    (w,) = res["metadata_warnings"]
    assert w["paper_id"] == pid and "openalex" in w["warning"]


def test_the_warning_reaches_the_attempt_log_and_the_run_summary(kb, monkeypatch):
    monkeypatch.setattr("acadus_kb.pipeline.Net", lambda config, offline=False: codex_net())

    def boom(*a):
        raise RuntimeError("no model in this test")
    res = sync(kb, include_sources=False, provider=ScriptedProvider(boom),
               extra_candidates=[Candidate(source="arxiv", origin="2107.03374", source_ids={"arxiv": "2107.03374"})])
    (pid,) = res["new_papers"]
    assert len(res["metadata_warnings"]) == 1 and res["metadata_warnings"][0]["paper_id"] == pid
    log = load_attempts(kb, pid)
    assert len(log["warnings"]) == 1 and "openalex" in log["warnings"][0]
    assert any(a["source"] == "metadata" and a["outcome"] == "warning" for a in log["attempts"])
    # A later acquire keeps reporting it.
    store = Store(kb)
    acquire_paper(kb, store, pid, codex_net(), Labels.from_store(store))
    assert load_attempts(kb, pid)["warnings"]


def test_a_record_that_already_has_the_mismatch_does_not_crash_dedupe_or_validate(kb, run):
    store = Store(kb)
    cand = Candidate(source="arxiv", origin="x", title=WRONG_TITLE, authors=["Mark Chen"], year=2021,
                     source_ids={"arxiv": "2107.03374", "doi": WRONG_DOI, "openalex": "W3177813494"})
    other = Candidate(source="doi", origin="y", title="A Direction-Aware Study of LLM-Based Code Translation Across 8 Programming Languages",
                      authors=["Someone Else"], year=2026, source_ids={"doi": WRONG_DOI})
    intake(kb, store, [cand, other], None)
    store = Store(kb)
    assert isinstance(scan(store), list)
    assert main(["-q", "dedupe"]) in (0, 1)
    assert main(["-q", "validate"]) in (0, 1)
