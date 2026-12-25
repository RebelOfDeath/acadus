"""Title, authors, and year of a PDF from a folder: the online record wins when the title is on the first
page, then the first card's reading of the text, and what the PDF says about itself comes last."""
import json

import pytest
from helpers import LOREM, FakeModel, make_pdf

from acadus_kb.card import apply_card_fields
from acadus_kb.intake import enrich, guessed_path
from acadus_kb.kb import Store
from acadus_kb.net import Net
from acadus_kb.pdf import guess_metadata
from acadus_kb.pipeline import sync
from acadus_kb.providers.scripted import ScriptedProvider
from acadus_kb.sources.folder import candidate_from_pdf

DOI = "10.1234/relevance"
TITLE = "The Probabilistic Relevance Framework for Search"


def pdf_with_info(path, info_title, info_author, title=TITLE, doi=DOI, body="Printed in 1998. " + LOREM):
    import pymupdf
    make_pdf(path, title, ["Stephen Robertson"], {"Abstract": body}, doi=doi)
    with pymupdf.open(str(path)) as doc:
        doc.set_metadata({"title": info_title, "author": info_author})
        data = doc.tobytes()
    path.write_bytes(data)
    return path


@pytest.fixture
def crossref(monkeypatch):
    record = {"DOI": DOI, "title": [TITLE], "author": [{"given": "Stephen", "family": "Robertson"}],
              "issued": {"date-parts": [[2009]]}, "abstract": "An abstract."}

    class Resp:
        def __init__(self, status, data):
            self.status_code, self.headers, self.text = status, {}, json.dumps(data)

        def json(self):
            return json.loads(self.text)

    def request(self, url, **kw):
        return Resp(200, {"message": record}) if "api.crossref.org" in url else Resp(404, {})
    monkeypatch.setattr(Net, "request", request)
    return record


def test_the_online_record_beats_what_the_pdf_says(kb, tmp_path, crossref):
    cand = candidate_from_pdf(pdf_with_info(tmp_path / "a.pdf", "scan output 019", "Yoshio Nitta"))
    assert (cand.title, cand.year) == ("scan output 019", 1998)
    cand = enrich(cand, Net(kb.config))
    assert (cand.title, cand.authors, cand.year) == (TITLE, ["Stephen Robertson"], 2009)
    assert not cand.title_from_pdf


def test_an_id_of_a_cited_paper_does_not_rename_the_pdf(kb, tmp_path, crossref):
    crossref["title"] = ["Some Other Paper That Is Only Cited Here"]
    cand = enrich(candidate_from_pdf(pdf_with_info(tmp_path / "a.pdf", TITLE, "Stephen Robertson")), Net(kb.config))
    assert cand.title == TITLE and cand.title_from_pdf


def test_the_first_card_replaces_a_guess(kb):
    pdf_with_info(kb.root / "inbox" / "a.pdf", "scan output 019", "Yoshio Nitta", doi=None)
    model = FakeModel({"scan output": {"metadata": {"title": TITLE, "authors": ["Stephen Robertson"], "year": 2009, "venue": None}},
                       "Probabilistic": {"metadata": {"title": TITLE, "authors": ["Stephen Robertson"], "year": 2009, "venue": None}}})
    res = sync(kb, offline=True, provider=ScriptedProvider(model))
    assert res["status"] == "success", res
    (_, fm, _), = Store(kb).papers()
    assert (fm["title"], fm["authors"], fm["year"]) == (TITLE, ["Stephen Robertson"], 2009)
    assert fm["paper_id"].startswith("robertson2009probabilistic")
    assert not list(kb.meta_cache.glob("*.metadata-guessed"))


def test_a_card_does_not_replace_a_confirmed_title(kb):
    fm = {"paper_id": "p", "title": TITLE, "authors": ["Stephen Robertson"], "year": 2009, "claims": [],
          "source_ids": {"doi": DOI}, "extraction": {"text_hash": "h"}}
    card = {"claims": [], "metadata": {"title": "Another", "authors": ["Someone"], "year": 1998, "venue": None}}
    out = apply_card_fields(kb, dict(fm), card)
    assert (out["title"], out["authors"], out["year"]) == (TITLE, ["Stephen Robertson"], 2009)
    # A guessed year that the card could not confirm goes.
    card["metadata"]["year"] = None
    out = apply_card_fields(kb, dict(fm), card, guessed=True)
    assert (out["title"], out["authors"], out["year"]) == ("Another", ["Someone"], None)


def test_guesses_skip_the_arxiv_stamp_and_file_names(tmp_path):
    import pymupdf
    path = tmp_path / "a.pdf"
    with pymupdf.open() as doc:
        page = doc.new_page()
        page.insert_text((72, 60), "arXiv:2306.03819v4  [cs.LG]  3 Apr 2025", fontsize=20)
        page.insert_text((72, 120), "Perfect Linear Concept Erasure", fontsize=16)
        doc.set_metadata({"title": "inr-019.dvi"})
        doc.save(str(path))
    assert guess_metadata(path)["title"] == "Perfect Linear Concept Erasure"


def test_the_marker_is_named_after_the_paper(kb):
    assert guessed_path(kb, "p").name == "p.metadata-guessed"
