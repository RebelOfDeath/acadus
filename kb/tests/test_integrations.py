"""Hygiene and the proposals workflow, the Zotero adapter, and team mode."""
import shutil
import sqlite3
import subprocess
from pathlib import Path

from helpers import LOREM, FakeModel, make_pdf

from acadus_kb.kb import KB, Store
from acadus_kb.pipeline import sync
from acadus_kb.providers.scripted import ScriptedProvider


def _review_papers(kb):
    for key, title, author in (("a", "Review Study Alpha", "Ada Lovelace"), ("b", "Review Study Beta", "Grace Hopper"),
                               ("c", "Debugging Study Gamma", "Alan Turing")):
        make_pdf(kb.root / "inbox" / f"{key}.pdf", title, [author], {
            "Abstract": f"{title}. " + LOREM,
            "1 Introduction": "Code review is the inspection of a change by someone other than its author. " + LOREM,
            "2 Background": "Debugging support helps developers locate the cause of a failure quickly. " + LOREM,
        })
    review = {"label": "Code review", "needle": "Code review is the inspection", "definition": "Inspecting a change before it merges.",
              "parents": ["Software engineering"]}
    debugging = {"label": "Debugging support", "needle": "Debugging support helps", "definition": "Tools for locating faults.",
                 "parents": ["Software engineering"]}
    specs = {"Alpha": {"concepts": [review]}, "Beta": {"concepts": [review]}, "Gamma": {"concepts": [debugging]}}
    res = sync(kb, offline=True, provider=ScriptedProvider(FakeModel(specs)))
    assert res["status"] == "success", res
    assert "code-review" in res["resolve"]["promoted_concepts"]


def test_hygiene_files_merge_and_retire_proposals(kb, run):
    _review_papers(kb)
    from acadus_kb.kb import Lock
    from acadus_kb.resolve import Vocabulary, write_new_records
    from acadus_kb.records import refresh_vocabulary
    with Lock(kb, "test"):
        store = Store(kb)
        vocab = Vocabulary(store, kb.config)
        vocab._create("concept", "Code reviews", [], "Reviewing code changes.", {"parents": ["software-engineering"], "related": []})
        pending = vocab.pending
        pending["concepts"]["debugging support"]["first_seen"] = "2020-01-01"
        vocab.save()
        write_new_records(store, vocab)
        refresh_vocabulary(store)
        assert store.commit()["status"] == "success"

    def pairs(stage, pack):
        assert stage == "hygiene_pairs"
        return {"decisions": [{"a": p["a"]["slug"], "b": p["b"]["slug"], "verdict": "same", "parent": None, "rationale": "Plural."}
                              for p in pack["pairs"] if {p["a"]["slug"], p["b"]["slug"]} == {"code-review", "code-reviews"}]}
    from acadus_kb.hygiene import hygiene
    res = hygiene(kb, provider=ScriptedProvider(FakeModel({}, synth=pairs)))
    assert res["status"] == "success", res
    kinds = sorted(run("proposals", "show", p)["proposal"]["kind"] for p in res["proposals"])
    assert kinds == ["merge-concepts", "retire-pending"]
    merge = next(p for p in res["proposals"] if "merge-concepts" in p)
    assert run("proposals", "show", merge)["proposal"]["patch"] == {"from": "code-reviews", "into": "code-review"}
    assert run("proposals", "approve", merge)["status"] == "success"
    store = Store(kb)
    assert "code-reviews" not in {e["slug"] for e in store.registry("concept")}
    stub, _ = store.doc("concepts/code-reviews.md")
    assert stub["redirect_to"] == "code-review"
    assert "Code reviews" in next(e for e in store.registry("concept") if e["slug"] == "code-review")["aliases"]
    retire = next(p for p in res["proposals"] if "retire-pending" in p)
    assert run("proposals", "reject", retire)["status"] == "success"
    assert "debugging support" in Store(kb).pending()["concepts"]
    # A rejected proposal is not filed again from the same evidence.
    res2 = hygiene(kb, no_model=True)
    assert retire in res2["proposals"] and not Store(kb).list("proposals/open", ".json")
    assert run("validate")["status"] == "success"


def make_zotero_db(data_dir: Path, pdf: Path) -> None:
    storage = data_dir / "storage" / "ATT11111"
    storage.mkdir(parents=True)
    shutil.copy(pdf, storage / "paper.pdf")
    (storage / ".zotero-ft-cache").write_text("cached text " * 400)
    con = sqlite3.connect(data_dir / "zotero.sqlite")
    con.executescript("""
    CREATE TABLE libraries(libraryID INTEGER PRIMARY KEY, type TEXT);
    CREATE TABLE groups(groupID INT, libraryID INT);
    CREATE TABLE itemTypes(itemTypeID INTEGER PRIMARY KEY, typeName TEXT);
    CREATE TABLE items(itemID INTEGER PRIMARY KEY, itemTypeID INT, libraryID INT, key TEXT, dateModified TEXT);
    CREATE TABLE deletedItems(itemID INT);
    CREATE TABLE fields(fieldID INTEGER PRIMARY KEY, fieldName TEXT);
    CREATE TABLE itemDataValues(valueID INTEGER PRIMARY KEY, value TEXT);
    CREATE TABLE itemData(itemID INT, fieldID INT, valueID INT);
    CREATE TABLE creators(creatorID INTEGER PRIMARY KEY, firstName TEXT, lastName TEXT);
    CREATE TABLE itemCreators(itemID INT, creatorID INT, orderIndex INT);
    CREATE TABLE collections(collectionID INTEGER PRIMARY KEY, collectionName TEXT, key TEXT);
    CREATE TABLE collectionItems(collectionID INT, itemID INT);
    CREATE TABLE tags(tagID INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE itemTags(itemID INT, tagID INT);
    CREATE TABLE itemAttachments(itemID INT, parentItemID INT, contentType TEXT, path TEXT);
    INSERT INTO libraries VALUES (1, 'user');
    INSERT INTO itemTypes VALUES (1, 'journalArticle'), (2, 'attachment'), (3, 'note');
    INSERT INTO items VALUES (1, 1, 1, 'ZOTKEY01', '2026-09-01 10:00:00'), (2, 2, 1, 'ATT11111', '2026-09-01 10:00:00'),
                             (3, 3, 1, 'NOTE0001', '2026-09-01 10:00:00');
    INSERT INTO fields VALUES (1, 'title'), (2, 'date'), (3, 'DOI'), (4, 'abstractNote'), (5, 'publicationTitle');
    INSERT INTO itemDataValues VALUES (1, 'Zotero Sourced Paper on Pairing'), (2, '2024-05-01'), (3, '10.5555/zot.1'),
                                      (4, 'An abstract.'), (5, 'TOSEM');
    INSERT INTO itemData VALUES (1,1,1), (1,2,2), (1,3,3), (1,4,4), (1,5,5);
    INSERT INTO creators VALUES (1, 'Barbara', 'Liskov');
    INSERT INTO itemCreators VALUES (1, 1, 0);
    INSERT INTO collections VALUES (1, '9.26 (sep)', 'COLL0001');
    INSERT INTO collectionItems VALUES (1, 1);
    INSERT INTO tags VALUES (1, 'pair programming');
    INSERT INTO itemTags VALUES (1, 1);
    INSERT INTO itemAttachments VALUES (2, 1, 'application/pdf', 'storage:paper.pdf');
    """)
    con.commit()
    con.close()


def test_zotero_local_adapter(kb, run, tmp_path):
    pdf = make_pdf(tmp_path / "z.pdf", "Zotero Sourced Paper on Pairing", ["Barbara Liskov"], {"Abstract": LOREM})
    data_dir = tmp_path / "Zotero"
    make_zotero_db(data_dir, pdf)
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace('[sources.zotero]\nenabled = false',
                                           f'[sources.zotero]\nenabled = true\ndata_dir = "{data_dir}"'))
    kb = KB(kb.root)
    res = sync(kb, offline=True, provider=ScriptedProvider(FakeModel({})))
    assert res["status"] == "success", res
    assert len(res["new_papers"]) == 1
    fm = next(fm for _, fm, _ in Store(kb).papers())
    assert fm["source_ids"]["zotero"] == "ZOTKEY01" and fm["source_ids"]["doi"] == "10.5555/zot.1"
    assert set(fm["tags"]) == {"9.26 (sep)", "pair programming"} and fm["venue"] == "TOSEM"
    assert fm["extraction"]["text_source"] == "local-pdf"
    assert Store(kb).read_json("registry/sources.json")["zotero"]["local_watermark"] == "2026-09-01 10:00:00"
    res2 = sync(kb, offline=True, provider=ScriptedProvider(FakeModel({})))
    assert res2["new_papers"] == [] and res2["intake"]["merged"] == 0

    # Configuring another collection rescans from the start; an unchanged
    # configuration keeps the watermark.
    import acadus_kb.sources.zotero as zotero
    seen = []
    real = zotero.discover_local
    zotero.discover_local = lambda kb_, store_, state: (seen.append(dict(state)), real(kb_, store_, state))[1]
    try:
        zotero.discover(kb, Store(kb), None)
        cfg.write_text(cfg.read_text().replace("enabled = true", 'enabled = true\ncollections = ["Extra"]', 1))
        zotero.discover(KB(kb.root), Store(KB(kb.root)), None)
    finally:
        zotero.discover_local = real
    assert seen[0].get("local_watermark") == "2026-09-01 10:00:00" and "local_watermark" not in seen[1]


def test_team_mode_pushes_a_branch(kb, tmp_path, monkeypatch):
    remote = tmp_path / "remote.git"
    subprocess.run(["git", "init", "-q", "--bare", str(remote)], check=True)
    kb.git("remote", "add", "origin", str(remote))
    import acadus_kb.team as team
    real_which = shutil.which
    monkeypatch.setattr(team.shutil, "which", lambda name: None if name == "gh" else real_which(name))
    make_pdf(kb.root / "inbox" / "t.pdf", "Team Mode Paper", ["Ada Lovelace"], {"Abstract": LOREM})
    res = sync(kb, offline=True, pr=True, provider=ScriptedProvider(FakeModel({})))
    assert res["status"] == "success", res
    git = res["git"]
    assert git["status"] == "pushed" and git["branch"].startswith("acadus-kb/sync-")
    branches = subprocess.run(["git", "-C", str(remote), "branch"], capture_output=True, text=True).stdout
    assert git["branch"] in branches
