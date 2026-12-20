"""Challenge registry and lifecycle, claim ids, rendered Claims and
Challenges sections, the `challenges` command."""
from helpers import LOREM, FakeModel, make_pdf

from acadus_kb.kb import Store
from acadus_kb.markdown import join_doc, split_doc
from acadus_kb.pipeline import sync
from acadus_kb.providers.scripted import ScriptedProvider
from acadus_kb.render import split_paper_body

CH = "Evaluating AI assistance beyond the implementation stage"
STATEMENT = "Most studies of AI assistance measure coding tasks and leave requirements, testing, and deployment unexamined."


def paper(kb, key, title, author, sentence):
    make_pdf(kb.root / "inbox" / f"{key}.pdf", title, [author], {
        "Abstract": f"{title}. " + LOREM,
        "1 Introduction": "Trust calibration describes how well reliance on an assistant matches its reliability. " + LOREM,
        "5 Discussion": sentence + " " + LOREM,
    })


def spec(stance, needle, statement=True):
    return {
        "concepts": [{"label": "Trust calibration", "needle": "Trust calibration describes", "definition": "Reliance matched to reliability.",
                      "parents": ["Human-AI interaction"]}],
        "challenges": [{"label": CH, "stance": stance, "needle": needle, "statement": STATEMENT if statement else None,
                        "about": ["Trust calibration"] if statement else []}],
        "claims": [{"text": "Studies focus on implementation.", "needle": needle, "kind": "finding"}],
    }


SPECS = {
    "Raiser One": spec("raises", "Future work should examine requirements"),
    "Raiser Two": spec("raises", "Testing and deployment remain unexamined"),
    "Addresser": spec("addresses", "We evaluate assistance during testing", statement=False),
    "Late Raiser": spec("raises", "Deployment support is still an open problem", statement=False),
}


def test_challenge_lifecycle(kb, run):
    paper(kb, "r1", "Raiser One Study", "Ada Lovelace", "Future work should examine requirements engineering with assistants in real teams.")
    paper(kb, "r2", "Raiser Two Study", "Grace Hopper", "Testing and deployment remain unexamined by the studies we reviewed so far.")
    provider = ScriptedProvider(FakeModel(SPECS))
    res = sync(kb, offline=True, provider=provider)
    assert res["status"] == "success", res
    slug = "evaluating-ai-assistance-beyond-the-implementation-stage"
    assert slug in res["resolve"]["promoted_challenges"]
    store = Store(kb)
    fm, body = store.doc(f"challenges/{slug}.md")
    assert fm["status"] == "open" and fm["status_set_by"] == "computed"
    assert fm["raised_by_count"] == 2 and fm["about"] == ["trust-calibration"]
    assert "## Timeline" in body and body.count("| raises |") == 2
    cfm, cbody = store.doc("concepts/trust-calibration.md")
    assert f"[[challenges/{slug}\\|{CH}]] | open | 2 | 0" in cbody  # Obsidian needs the escaped pipe in tables

    # Rendered Claims and Challenges sections on the paper.
    rel, pfm, pbody = next(store.papers())
    sections = split_paper_body(pbody)
    assert "`c1`" in sections["Claims"] and pfm["claims"][0]["id"].endswith("#c1")
    assert f"[[challenges/{slug}|{CH}]]: *raises*" in sections["Challenges"]

    # A third paper addresses it: the status flips to active.
    paper(kb, "ad", "Addresser Study", "Barbara Liskov", "We evaluate assistance during testing with forty professional testers in two companies.")
    res = sync(kb, offline=True, provider=provider)
    assert res["status"] == "success", res
    fm, _ = Store(kb).doc(f"challenges/{slug}.md")
    assert fm["status"] == "active" and fm["addressed_by_count"] == 1
    rows = run("challenges", "--status", "active")["challenges"]
    assert [r["slug"] for r in rows] == [slug]
    assert run("challenges", "--about", "human-ai-interaction")["challenges"][0]["slug"] == slug
    assert run("validate")["status"] == "success"


def test_human_status_and_reopen_flag(kb, run):
    paper(kb, "r1", "Raiser One Study", "Ada Lovelace", "Future work should examine requirements engineering with assistants in real teams.")
    paper(kb, "r2", "Raiser Two Study", "Grace Hopper", "Testing and deployment remain unexamined by the studies we reviewed so far.")
    provider = ScriptedProvider(FakeModel(SPECS))
    sync(kb, offline=True, provider=provider)
    slug = "evaluating-ai-assistance-beyond-the-implementation-stage"
    from acadus_kb.kb import Lock
    from acadus_kb.proposals import file_proposal
    with Lock(kb, "test"):
        store = Store(kb)
        p = file_proposal(store, "challenge-status", "Mark addressed", "Two papers address it.", [], {"slug": slug, "status": "addressed", "papers": []})
        store.commit()
    assert run("proposals", "approve", p["id"])["status"] == "success"
    rel = f"challenges/{slug}.md"
    fm, body = split_doc(kb.path(rel).read_text())
    assert fm["status"] == "addressed" and fm["status_set_by"] == "human" and fm["status_rationale"] == p["id"]
    # Backdate the approval, then a new raises edge arrives.
    fm["status_set_at"] = "2020-01-01T00:00:00Z"
    kb.path(rel).write_text(join_doc(fm, body))
    from acadus_kb.records import refresh_vocabulary
    store = Store(kb)
    refresh_vocabulary(store)  # as if the approval had happened in 2020
    assert store.commit()["status"] == "success"
    paper(kb, "late", "Late Raiser Study", "Edsger Dijkstra", "Deployment support is still an open problem for every assistant we studied.")
    res = sync(kb, offline=True, provider=provider)
    assert res["status"] == "success", res
    fm, _ = Store(kb).doc(rel)
    assert fm["status"] == "addressed" and fm["reopened_candidate"] is True and fm["raised_by_count"] == 3
