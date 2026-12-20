"""Init, add for PDF/DOI/arXiv/BibTeX, acquire, paper records, reindex, search."""
from pathlib import Path

from helpers import LOREM, make_pdf

from acadus_kb.ids import derive_paper_id, normalize_arxiv, normalize_doi
from acadus_kb.kb import Store
from acadus_kb.markdown import join_doc, split_doc, yaml_dump, yaml_load
from acadus_kb.render import Labels, render_paper, split_paper_body
from acadus_kb.sources.bibtex import parse_bibtex, split_authors


def test_ids():
    assert normalize_doi("https://doi.org/10.1007/S10664-025-10793-0.") == "10.1007/s10664-025-10793-0"
    assert normalize_arxiv("arXiv:2401.01234v3") == "2401.01234"
    assert normalize_arxiv("https://arxiv.org/abs/2401.01234v2") == "2401.01234"
    a = derive_paper_id(["Barbara Liskov"], 2026, "Human-AI experience in IDEs", {"doi": "10.1/x"})
    b = derive_paper_id(["Barbara Liskov"], 2026, "Human-AI experience in IDEs", {"doi": "10.1/X", "zotero": "K"})
    assert a == b and a.startswith("liskov2026humanai-")


def test_yaml_keeps_dates_as_strings():
    fm = {"added_at": "2026-08-14", "n": "2026", "t": "yes", "multi": "a\nb"}
    text = yaml_dump(fm)
    assert yaml_load(text) == fm
    assert yaml_load("d: 2026-08-14\n") == {"d": "2026-08-14"}


def test_notes_are_preserved_verbatim():
    fm = {"paper_id": "x2026a-aaaaaa", "title": "T", "authors": [], "extraction": {"status": "pending"}}
    text = render_paper(fm, {"Summary": "S", "Notes": "\n\nMy note\n## My own heading\nmore\n"}, Labels())
    _, body = split_doc(text)
    sections = split_paper_body(body)
    assert sections["Notes"] == "\n\nMy note\n## My own heading\nmore\n"
    again = render_paper(fm, body, Labels())
    assert again == text


def test_bibtex_parser():
    entries = parse_bibtex(r"""
    @string{ese = "Empirical Software Engineering"}
    @article{liskov2026,
      title = {Human-{AI} experience in {IDEs}},
      author = {Liskov, Barbara and Dijkstra, Edsger and M{\"u}ller, J{\"o}rg},
      journal = ese, year = 2026, doi = {10.1007/s10664-025-10793-0},
      readstatus = {read}
    }
    @misc{x, title="An arXiv paper", eprint={2401.01234}, archivePrefix={arXiv}, year={2024}}
    """)
    assert len(entries) == 2
    assert entries[0]["journal"] == "Empirical Software Engineering"
    assert split_authors(entries[0]["author"]) == ["Barbara Liskov", "Edsger Dijkstra", "Jörg Müller"]
    assert entries[1]["eprint"] == "2401.01234"


def _paper(tmp: Path, name: str, title: str, authors, extra: str = "", doi=None) -> Path:
    return make_pdf(tmp / f"{name}.pdf", title, authors, {
        "Abstract": f"We study {title.lower()}. " + LOREM,
        "1 Introduction": f"Motivation for {name}. {extra} " + LOREM * 3,
        "2 Results": f"The {name} measurements show clear effects in the field. " + LOREM * 2,
    }, doi=doi)


def test_add_pdfs_bib_and_search(kb, run, tmp_path):
    p1 = _paper(tmp_path, "alpha", "Alpha Study of Code Review Bots", ["Ada Lovelace"], "Reviewers ignored bots entirely.")
    p2 = _paper(tmp_path, "beta", "Beta Study of Pair Programming", ["Grace Hopper"], "Pairs measured flow states.")
    bib = tmp_path / "refs.bib"
    bib.write_text("@article{g, title={Gamma Paper on Test Flakiness}, author={Knuth, Donald}, year={2021}, "
                   "abstract={Flaky tests waste developer time.}, readstatus={read}}\n")
    res = run("add", str(p1), str(p2), str(bib), "--offline")
    # No model is reachable in tests: intake, acquire, and index still land.
    assert res["status"] == "partial" and "provider unavailable" in res["reason"], res
    assert len(res["new_papers"]) == 3
    store = Store(kb)
    gamma = next(fm for _, fm, _ in store.papers() if fm["title"].startswith("Gamma"))
    assert gamma["reading"]["status"] == "read"
    assert gamma["extraction"]["status"] == "abstract-only"
    alpha = next(fm for _, fm, _ in store.papers() if fm["title"].startswith("Alpha"))
    assert alpha["extraction"]["status"] == "full" and alpha["extraction"]["text_source"] == "local-pdf"

    # Adding the same PDF again merges instead of creating a record.
    res = run("add", str(p1), "--offline")
    assert res["new_papers"] == [] and res["intake"]["merged"] == 1

    hit = run("search", "reviewers ignored bots")
    assert hit["results"][0]["id"] == alpha["paper_id"]
    assert hit["results"][0]["section"]
    assert run("validate")["status"] == "success"
    assert run("reindex")["nodes"] == 3


def test_inbox_is_emptied_and_duplicate_doi_merges(kb, run, tmp_path):
    _paper(kb.root / "inbox", "delta", "Delta Paper on Onboarding", ["Barbara Liskov"], doi="10.5555/delta.1")
    (kb.root / "inbox" / "delta.bib").write_text(
        "@inproceedings{d, title={Delta Paper on Onboarding}, author={Liskov, Barbara}, year={2023}, doi={10.5555/DELTA.1}}\n")
    res = run("sync", "--offline")
    assert res["status"] == "partial", res
    assert len(res["new_papers"]) == 1
    assert res["intake"]["merged"] == 1
    assert not [p for p in (kb.root / "inbox").iterdir() if p.name != ".gitkeep"]
    fm = next(fm for _, fm, _ in Store(kb).papers())
    assert fm["source_ids"]["doi"] == "10.5555/delta.1" and fm["year"] == 2023


def test_mark_and_human_notes_survive_rerender(kb, run, tmp_path):
    run("add", str(_paper(tmp_path, "eps", "Epsilon Paper", ["Edsger Dijkstra"])), "--offline")
    store = Store(kb)
    rel, fm, body = next(store.papers())
    text = kb.path(rel).read_text()
    kb.path(rel).write_text(text + "\nThis is my note.\n")
    res = run("mark", fm["paper_id"], "reading", "--priority", "3")
    assert res["reading"]["status"] == "reading" and res["reading"]["priority"] == 3
    assert kb.path(rel).read_text().endswith("\nThis is my note.\n")
    assert run("validate")["status"] == "success"


def test_validation_blocks_bad_writes(kb, tmp_path):
    from acadus_kb.pipeline import Context, ValidationFailed
    from acadus_kb.kb import RunLog
    ctx = Context(kb, RunLog(kb, "test"), offline=True)
    ctx.store.write("papers/bad2026paper-aaaaaa.md", join_doc({"schema_version": 2, "paper_id": "bad2026paper-aaaaaa"}, "## Notes\n"))
    try:
        ctx.commit("test")
        raise AssertionError("expected a validation failure")
    except ValidationFailed as e:
        assert any("bad2026paper" in err for err in e.errors)
    assert not kb.path("papers/bad2026paper-aaaaaa.md").exists()
    assert (kb.staging / "files" / "papers" / "bad2026paper-aaaaaa.md").exists()


def test_papers_sharded_by_year(kb, run, tmp_path):
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace("shard_papers_by_year = false", "shard_papers_by_year = true"))
    bib = tmp_path / "s.bib"
    bib.write_text("@article{s, title={Sharded Paper About Flaky Tests}, author={Knuth, Donald}, year={2021}, "
                   "abstract={Flaky tests waste developer time.}}\n")
    res = run("add", str(bib), "--offline")
    pid = res["new_papers"][0]
    assert (kb.root / "papers" / "2021" / f"{pid}.md").exists()
    assert run("validate")["status"] == "success"
    assert run("get", pid)["path"] == f"papers/2021/{pid}.md"
    assert run("search", "flaky tests")["results"][0]["id"] == pid
    from acadus_kb.kb import load_run_logs
    assert "claude_version" in load_run_logs(kb)[-1]
