"""The paper cache: records, the folder backend, exact hits, publishing, and
the cases where the cache is missing, damaged, or not writable."""
import json
import os
import re
import subprocess
import sys
import threading
from pathlib import Path

import pytest
from helpers import LOREM, FakeModel, make_pdf
from cachehelpers import (DEF, TITLE, card_calls, card_record, intake_only, make_kb, only_paper, paper_pdf, provider,
                          run_sync)

from acadus_kb import fingerprint as fp
from acadus_kb import papercache as pc
from acadus_kb.acquire import load_text
from acadus_kb.kb import Store
from acadus_kb.llm import stage_version
from acadus_kb.plan import make_plan


def cache_files(cache: Path, sub: str = "records") -> list[Path]:
    return sorted(p for p in (cache / sub).rglob("*.json") if not p.name.startswith("."))


def carded_kb(tmp_path, cache, name="a", **kw):
    kb = make_kb(tmp_path, name, cache, **kw)
    paper_pdf(kb.root / "inbox", "p")
    res, p = run_sync(kb)
    assert res["card"]["written"] == 1 and card_calls(p) == 1
    return kb, res, p


# Fingerprints ----------------------------------------------------------------------------

def test_fingerprint_is_stable_and_pinned():
    text = "The quick brown fox jumps over the lazy dog while the cat watches from the old stone wall nearby."
    fp1 = fp.fingerprint(text)
    assert fp1 == fp.fingerprint(text)
    assert fp1["kind"] == "minhash-128-w5-v1"
    # Pinned: a change here means signatures no longer match those already in shared caches.
    assert fp.decode(fp1)[:4] == (3394703982, 2039791260, 43160209, 2449931632)
    assert len(fp.decode(fp1)) == 128


def test_fingerprint_does_not_depend_on_the_process(tmp_path):
    script = tmp_path / "fp.py"
    script.write_text("import sys\nfrom acadus_kb import fingerprint as fp\n"
                      "print(fp.fingerprint(sys.argv[1])['signature'])\n")
    text = "Reliance on a code assistant changes with experience and with the task at hand every week."
    sigs = set()
    for seed in ("0", "1", "random"):
        env = {**os.environ, "PYTHONHASHSEED": seed}
        sigs.add(subprocess.run([sys.executable, str(script), text], capture_output=True, text=True, env=env,
                                check=True).stdout.strip())
    assert sigs == {fp.fingerprint(text)["signature"]}


def test_fingerprint_similarity_tracks_text_overlap():
    from cachehelpers import filler
    base = filler(1, 900)
    near = base + " " + filler(9, 90)
    other = filler(2, 900)
    assert fp.jaccard(fp.fingerprint(base), fp.fingerprint(base)) == 1.0
    assert fp.jaccard(fp.fingerprint(base), fp.fingerprint(near)) > 0.8
    assert fp.jaccard(fp.fingerprint(base), fp.fingerprint(other)) < 0.2
    assert fp.fingerprint("") is None and fp.jaccard(None, fp.fingerprint(base)) is None
    assert fp.fingerprint("two words") is not None
    assert fp.decode({"kind": "other", "signature": "AA"}) is None and fp.decode({"kind": fp.KIND, "signature": "!!"}) is None


# Records ---------------------------------------------------------------------------------

def test_a_record_holds_the_card_and_never_the_text(tmp_path):
    cache = tmp_path / "cache"
    kb = make_kb(tmp_path, "a", cache)
    paper_pdf(kb.root / "inbox", "p")
    run_sync(kb)
    pid, fm = only_paper(kb)
    [path] = cache_files(cache)
    rec = json.loads(path.read_text())
    assert rec["text_hash"] == fm["extraction"]["text_hash"] and rec["card_version"] == stage_version(kb, "card")
    assert rec["key"] == pc.key_digest(rec["text_hash"], rec["card_version"]) == path.stem
    assert rec["model"] == "claude-sonnet-5-5" and rec["effort"] == "high" and rec["cost_usd"] == 0.01
    assert rec["producer"] and rec["meta"]["title"] == TITLE and rec["meta"]["source_ids"] == {"arxiv": "2401.00001"}
    assert rec["meta"]["arxiv_version"] == "v1"
    assert rec["fingerprint"]["kind"] == fp.KIND and len(fp.decode(rec["fingerprint"])) == 128
    assert [c["text"] for c in rec["card"]["claims"]][0].startswith("Over-reliance")
    # The index entry is the record without the card.
    [idx] = cache_files(cache, "index")
    assert json.loads(idx.read_text()) == {k: v for k, v in rec.items() if k != "card"}

    # No run of 40 or more characters from the paper text appears anywhere but in the card's own quotes.
    text = re.sub(r"\s+", " ", load_text(kb, fm))
    quotes = {c["evidence"] for k in pc.QUOTE_FIELDS for c in rec["card"][k]}

    def strings(node, path=""):
        if isinstance(node, str):
            yield path, node
        elif isinstance(node, dict):
            for k, v in node.items():
                yield from strings(v, f"{path}/{k}")
        elif isinstance(node, list):
            for v in node:
                yield from strings(v, path)
    metadata = ("/meta/", "/card/affiliations", "/card/metadata/")  # names and titles are metadata, not text
    for where, s in strings(rec):
        if s in quotes or where.startswith(metadata):
            continue
        flat = re.sub(r"\s+", " ", s)
        for i in range(0, len(flat) - 40):
            assert flat[i:i + 41] not in text, f"{where} carries text from the paper: {flat[i:i + 41]!r}"
    assert "text" not in rec and rec["fingerprint"].keys() == {"kind", "signature"}


def test_the_abstract_in_a_record_is_the_metadata_services_abstract(tmp_path):
    cache = tmp_path / "cache"
    kb = make_kb(tmp_path, "a", cache)
    paper_pdf(kb.root / "inbox", "p")
    run_sync(kb)
    # The abstract a metadata service supplied is metadata; it is stored as the record has it.
    meta = pc.paper_meta({"source_ids": {"doi": "10.1/X", "zotero": "ABC", "file_sha256": "f"}, "title": "T",
                          "abstract": "From Crossref.", "extraction": {}}, None)
    assert meta["abstract"] == "From Crossref." and meta["source_ids"] == {"doi": "10.1/x"}


# No backend ------------------------------------------------------------------------------

def test_without_a_backend_the_card_stage_is_unchanged(tmp_path):
    kb = make_kb(tmp_path, "a", None)
    paper_pdf(kb.root / "inbox", "p")
    res, p = run_sync(kb)
    assert "cache" not in res["card"] and card_calls(p) == 1
    st = card_record(kb)
    assert set(st) == {"version", "model", "at", "input"}
    plan = make_plan(kb, offline=True)["plan"]
    assert plan["cards_reused"] == 0 and plan["near_hits"] == [] and plan["estimated_saving_usd"] == 0
    assert not (kb.root / "cache").exists() and not list(tmp_path.glob("cache*"))


def test_an_unknown_backend_warns_and_cards_normally(tmp_path):
    kb = make_kb(tmp_path, "a", None)
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + '\n[cache]\nbackend = "server"\nurl = "https://nowhere.invalid"\n')
    from acadus_kb.kb import KB
    kb = KB(kb.root)
    paper_pdf(kb.root / "inbox", "p")
    res, p = run_sync(kb)
    assert card_calls(p) == 1
    assert len(res["card"]["cache"]["warnings"]) == 1 and "unknown cache.backend" in res["card"]["cache"]["warnings"][0]


def test_a_folder_backend_without_a_path_warns(tmp_path):
    kb = make_kb(tmp_path, "a", None)
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + '\n[cache]\nbackend = "folder"\n')
    from acadus_kb.kb import KB
    kb = KB(kb.root)
    paper_pdf(kb.root / "inbox", "p")
    res, p = run_sync(kb)
    assert card_calls(p) == 1 and "needs cache.path" in res["card"]["cache"]["warnings"][0]


# Exact hits ------------------------------------------------------------------------------

def test_an_exact_hit_costs_zero_model_calls_and_is_recorded(tmp_path):
    cache = tmp_path / "cache"
    a, res_a, _ = carded_kb(tmp_path, cache)
    assert res_a["card"]["cache"]["published"] == 1
    b = make_kb(tmp_path, "b", cache)
    paper_pdf(b.root / "inbox", "p")
    res, p = run_sync(b)
    assert card_calls(p) == 0
    assert res["cost_usd"] < 0.01 and res["card"]["written"] == 1
    info = res["card"]["cache"]
    assert len(info["reused"]) == 1 and info["reused"][0]["kind"] == "exact" and info["saved_usd"] == 0.01
    st = card_record(b)
    assert st["model"] == "claude-sonnet-5-5" and st["input"] == only_paper(b)[1]["extraction"]["text_hash"]
    assert st["reused"]["kind"] == "exact" and st["reused"]["saving_usd"] == 0.01 and st["reused"]["from"]
    assert st["version"] == stage_version(b, "card")
    # The same claims, the same quotes, validated against B's own copy of the text.
    fa, fb = only_paper(a)[1], only_paper(b)[1]
    assert [c["text"] for c in fa["claims"]] == [c["text"] for c in fb["claims"]]
    from acadus_kb.cli import main
    assert main(["-q", "--kb", str(b.root), "validate"]) == 0


def test_the_plan_shows_an_exact_hit_before_anything_is_paid(tmp_path):
    cache = tmp_path / "cache"
    carded_kb(tmp_path, cache)
    c = make_kb(tmp_path, "c", cache)
    paper_pdf(c.root / "inbox", "p")
    intake_only(c)
    plan = make_plan(c, offline=True)["plan"]
    assert plan["cards_new"] == 1 and plan["cards_reused"] == 1 and plan["estimated_saving_usd"] == 0.01
    assert plan["near_hits"] == []
    bare = make_kb(tmp_path, "bare", None)
    paper_pdf(bare.root / "inbox", "p")
    intake_only(bare)
    assert plan["estimated_cost_usd"] < make_plan(bare, offline=True)["plan"]["estimated_cost_usd"]


def test_a_model_change_keeps_every_record_usable(tmp_path):
    cache = tmp_path / "cache"
    carded_kb(tmp_path, cache)
    b = make_kb(tmp_path, "b", cache)
    cfg = b.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace('model_card = "claude-sonnet-5-5"', 'model_card = "claude-opus-5-5"'))
    from acadus_kb.kb import KB
    b = KB(b.root)
    paper_pdf(b.root / "inbox", "p")
    res, p = run_sync(b)
    assert card_calls(p) == 0
    assert card_record(b)["model"] == "claude-sonnet-5-5"  # the model that made it, not the configured one
    assert make_plan(b, offline=True)["plan"]["cards_older_model"] == {"count": 1, "models": {"claude-sonnet-5-5": 1}}


def test_a_card_from_an_older_prompt_is_neither_an_exact_nor_a_near_hit(tmp_path):
    """Records are keyed on the card version. A card made by an older prompt
    would be stale in the knowledge base the moment it landed, so lookups
    ignore it, exact and near alike."""
    cache = tmp_path / "cache"
    carded_kb(tmp_path, cache)
    b = make_kb(tmp_path, "b", cache, near_hit="verify")
    prompt = b.root / "prompts" / "card.md"
    prompt.write_text(prompt.read_text() + "\nQuote the shortest sufficient passage.\n")
    paper_pdf(b.root / "inbox", "p")
    res, p = run_sync(b)
    assert card_calls(p) == 1 and not res["card"]["cache"]["reused"] and not res["card"]["cache"]["deferred"]
    assert len(cache_files(cache)) == 2  # B's card is published under its own version
    assert make_plan(b, offline=True)["plan"]["near_hits"] == []


def test_recard_does_not_hand_back_the_cached_card(tmp_path):
    cache = tmp_path / "cache"
    a, _, p = carded_kb(tmp_path, cache)
    from acadus_kb.recard import recard
    res = recard(a, everything=True, offline=True, provider=p)
    assert res["status"] == "success" and card_calls(p) == 2
    assert not res["card"]["cache"]["reused"]
    assert len(cache_files(cache)) == 1  # the key exists; first write wins


def test_policy_off_still_reuses_exact_hits_but_ignores_near_ones(tmp_path):
    cache = tmp_path / "cache"
    carded_kb(tmp_path, cache)
    b = make_kb(tmp_path, "b", cache, near_hit="off")
    paper_pdf(b.root / "inbox", "p")
    res, p = run_sync(b)
    assert card_calls(p) == 0 and len(res["card"]["cache"]["reused"]) == 1


# Publishing ------------------------------------------------------------------------------

def test_publish_off_keeps_the_cache_read_only(tmp_path):
    cache = tmp_path / "cache"
    kb = make_kb(tmp_path, "a", cache, publish=False)
    paper_pdf(kb.root / "inbox", "p")
    res, p = run_sync(kb)
    assert card_calls(p) == 1 and res["card"]["cache"]["published"] == 0 and not cache.exists()


def test_a_reused_card_is_not_published_again(tmp_path):
    cache = tmp_path / "cache"
    carded_kb(tmp_path, cache)
    before = {p: p.stat().st_mtime_ns for p in cache_files(cache)}
    b = make_kb(tmp_path, "b", cache)
    paper_pdf(b.root / "inbox", "p")
    res, _ = run_sync(b)
    assert res["card"]["cache"]["published"] == 0
    assert {p: p.stat().st_mtime_ns for p in cache_files(cache)} == before


def test_a_card_a_knowledge_base_rejects_is_not_published(tmp_path, monkeypatch):
    from acadus_kb import pipeline
    cache = tmp_path / "cache"
    kb = make_kb(tmp_path, "a", cache)
    paper_pdf(kb.root / "inbox", "p")
    monkeypatch.setattr(pipeline.Validator, "run", lambda self, store, paths=None: ["forced failure"], raising=False)
    monkeypatch.setattr(pipeline.Validator, "__call__", lambda self, store, changed: ["forced failure"])
    res = pipeline.sync(kb, offline=True, provider=provider())
    assert res["status"] == "failure" and not cache.exists()


# The folder backend ----------------------------------------------------------------------

def record(text_hash="sha256:aa", producer="alice", version="card-1", title="T"):
    return {"format": 1, "key": pc.key_digest(text_hash, version), "text_hash": text_hash, "card_version": version,
            "model": "m", "effort": "high", "producer": producer, "cost_usd": 0.1, "created_at": "2026-01-01T00:00:00Z",
            "meta": {"source_ids": {"arxiv": "2401.00001"}, "title": title, "authors": ["A B"], "year": 2024},
            "fingerprint": None, "card": {"claims": []}}


def test_two_writers_of_one_key_leave_the_first_record(tmp_path):
    backend = pc.FolderBackend(tmp_path / "cache")
    results, errors = [], []

    def go(name):
        try:
            results.append(backend.publish(record(producer=name)))
        except Exception as e:  # pragma: no cover
            errors.append(e)
    threads = [threading.Thread(target=go, args=(f"user{i}",)) for i in range(12)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert not errors and results.count(True) == 1 and results.count(False) == 11
    stored = backend.lookup_exact("sha256:aa", "card-1")
    assert stored["producer"] in {f"user{i}" for i in range(12)}
    assert len(list((tmp_path / "cache").rglob(".tmp-*"))) == 0
    assert backend.publish(record(producer="late")) is False
    assert backend.lookup_exact("sha256:aa", "card-1")["producer"] == stored["producer"]


def test_several_processes_publishing_one_key(tmp_path):
    cache = tmp_path / "cache"
    script = tmp_path / "pub.py"
    script.write_text("import sys\nfrom acadus_kb import papercache as pc\n"
                      "r = {'format':1,'key':pc.key_digest('sha256:aa','card-1'),'text_hash':'sha256:aa','card_version':'card-1',"
                      "'meta':{},'card':{},'producer':sys.argv[2],'fingerprint':None}\n"
                      "print(pc.FolderBackend(sys.argv[1]).publish(r))\n")
    procs = [subprocess.Popen([sys.executable, str(script), str(cache), f"p{i}"], stdout=subprocess.PIPE, text=True)
             for i in range(6)]
    outs = [p.communicate()[0].strip() for p in procs]
    assert outs.count("True") == 1 and outs.count("False") == 5


def test_a_cache_folder_is_readable_by_several_knowledge_bases(tmp_path):
    cache = tmp_path / "cache"
    pc.FolderBackend(cache).publish(record())
    for _ in range(3):
        other = pc.FolderBackend(cache)
        assert other.lookup_exact("sha256:aa", "card-1")["producer"] == "alice"
        assert other.stats()["records"] == 1
    assert pc.FolderBackend(cache).lookup_exact("sha256:bb", "card-1") is None
    assert pc.FolderBackend(tmp_path / "missing").lookup_exact("sha256:aa", "card-1") is None
    assert pc.FolderBackend(tmp_path / "missing").candidates("card-1", {"arxiv": "x"}, None) == []


def test_candidates_filter_by_card_version_identity_title_and_fingerprint(tmp_path):
    b = pc.FolderBackend(tmp_path / "cache")
    b.publish(record("sha256:1", title="Trust Calibration in Code Assistants"))
    b.publish(record("sha256:2", version="card-old"))
    other = record("sha256:3", title="Something Else Entirely About Compilers")
    other["meta"]["source_ids"] = {"doi": "10.1/zz"}
    b.publish(other)
    got = b.candidates("card-1", {"arxiv": "2401.00001"}, None)
    assert [e["text_hash"] for e in got] == ["sha256:1"] and "card" not in got[0]
    assert [e["text_hash"] for e in b.candidates("card-1", {}, None, "Trust Calibration in Code Assistants",
                                                 ["Ada B"], 2024)] == ["sha256:1"]
    assert b.candidates("card-1", {"arxiv": "9999.99999"}, None, "Unrelated title about databases") == []
    assert b.candidates("card-old", {"arxiv": "2401.00001"}, None)[0]["text_hash"] == "sha256:2"


# Damaged and unwritable caches -----------------------------------------------------------

def test_a_corrupt_cache_file_is_skipped_with_a_warning_and_never_crashes_a_sync(tmp_path):
    cache = tmp_path / "cache"
    a, _, _ = carded_kb(tmp_path, cache)
    [rec] = cache_files(cache)
    [idx] = cache_files(cache, "index")
    rec.write_text('{"truncated": ')
    idx.write_text("not json")
    (cache / "index" / "zz").mkdir()
    (cache / "index" / "zz" / "junk.json").write_text("[1, 2, 3]")
    b = make_kb(tmp_path, "b", cache, near_hit="verify")
    paper_pdf(b.root / "inbox", "p")
    res, p = run_sync(b)
    assert card_calls(p) == 1
    warnings = res["card"]["cache"]["warnings"]
    assert any("damaged" in w for w in warnings), warnings
    # Publishing replaced the damaged record, so the next knowledge base gets a hit.
    assert json.loads(rec.read_text())["card"]
    c = make_kb(tmp_path, "c", cache)
    paper_pdf(c.root / "inbox", "p")
    res_c, p_c = run_sync(c)
    assert card_calls(p_c) == 0 and len(res_c["card"]["cache"]["reused"]) == 1


def test_a_record_with_the_wrong_shape_is_a_miss(tmp_path):
    cache = tmp_path / "cache"
    backend = pc.FolderBackend(cache)
    key = pc.key_digest("sha256:aa", "card-1")
    path = cache / "records" / key[:2] / f"{key}.json"
    path.parent.mkdir(parents=True)
    path.write_text(json.dumps({"key": key, "card": "nope"}))
    assert backend.lookup_exact("sha256:aa", "card-1") is None and backend.warnings


@pytest.mark.skipif(os.geteuid() == 0, reason="root ignores file modes")
def test_an_unwritable_cache_directory_warns_and_the_sync_succeeds(tmp_path):
    cache = tmp_path / "cache"
    cache.mkdir()
    cache.chmod(0o555)
    try:
        kb = make_kb(tmp_path, "a", cache)
        paper_pdf(kb.root / "inbox", "p")
        res, p = run_sync(kb)
    finally:
        cache.chmod(0o755)
    assert res["status"] == "success" and card_calls(p) == 1 and res["card"]["written"] == 1
    info = res["card"]["cache"]
    assert info["published"] == 0 and len(info["warnings"]) == 1 and "could not publish" in info["warnings"][0]
    assert only_paper(kb)[1]["extraction"]["stages"]["card"]


def test_a_cache_path_that_is_a_file_warns_and_the_sync_succeeds(tmp_path):
    cache = tmp_path / "cache"
    cache.write_text("not a directory")
    kb = make_kb(tmp_path, "a", cache)
    paper_pdf(kb.root / "inbox", "p")
    res, p = run_sync(kb)
    assert card_calls(p) == 1 and res["card"]["cache"]["warnings"]


# Two knowledge bases, two vocabularies ---------------------------------------------------

def test_each_knowledge_base_resolves_a_reused_card_against_its_own_registry(tmp_path):
    from acadus_kb.kb import KB
    from acadus_kb.resolve import Vocabulary, write_new_records
    from acadus_kb.validate import Validator
    cache = tmp_path / "cache"
    a, _, _ = carded_kb(tmp_path, cache)
    b = make_kb(tmp_path, "b", cache)
    store = Store(b)
    vocab = Vocabulary(store, b.config)
    vocab._create("concept", "Reliance calibration", ["Trust calibration"], DEF, {"parents": [], "related": []}, root=True)
    vocab.save()
    write_new_records(store, vocab)
    assert store.commit(Validator(b))["status"] == "success"
    b = KB(b.root)
    paper_pdf(b.root / "inbox", "p")
    res, p = run_sync(b)
    assert card_calls(p) == 0
    assert [c["slug"] for c in only_paper(b)[1]["concepts"]] == ["reliance-calibration"]
    # A has no such concept: its single paper's candidate waits in pending.
    assert only_paper(a)[1]["concepts"] == [] and "trust calibration" in Store(a).pending()["concepts"]


# The ledger ------------------------------------------------------------------------------

def test_the_ledger_sums_paid_and_reused_cards(tmp_path):
    from acadus_kb.ledger import ledger
    cache = tmp_path / "cache"
    a, _, _ = carded_kb(tmp_path, cache)
    b = make_kb(tmp_path, "b", cache)
    paper_pdf(b.root / "inbox", "p")
    run_sync(b)
    la, lb = ledger(a), ledger(b)
    assert la["total"]["cards_paid"] == 1 and la["total"]["card_usd"] == 0.01 and la["total"]["cards_reused"] == 0
    assert lb["total"]["cards_paid"] == 0 and lb["total"]["cards_reused"] == 1 and lb["total"]["saved_usd"] == 0.01
    assert lb["rows"][0]["key"] == "b" and la["cache"]["records"] == 1
    by_model = ledger(b, by="model")
    assert [r["key"] for r in by_model["rows"] if r["cards_reused"]] == ["claude-sonnet-5-5"]
    by_day = ledger(a, by="day")
    assert re.fullmatch(r"\d{4}-\d{2}-\d{2}", by_day["rows"][0]["key"])
    from acadus_kb.kb import KBError
    with pytest.raises(KBError):
        ledger(a, by="user")


def test_the_ledger_counts_a_reuse_whose_run_log_is_gone(tmp_path):
    import shutil
    from acadus_kb.ledger import ledger
    cache = tmp_path / "cache"
    carded_kb(tmp_path, cache)
    b = make_kb(tmp_path, "b", cache)
    paper_pdf(b.root / "inbox", "p")
    run_sync(b)
    shutil.rmtree(b.runs)
    t = ledger(b)["total"]
    assert t["cards_reused"] == 1 and t["saved_usd"] == 0.01 and t["cards_paid"] == 0


def test_the_ledger_command(tmp_path, capsys):
    from acadus_kb.cli import main
    cache = tmp_path / "cache"
    a, _, _ = carded_kb(tmp_path, cache)
    assert main(["--kb", str(a.root), "ledger", "--by", "model"]) == 0
    out = capsys.readouterr().out
    assert "claude-sonnet-5-5" in out and "1 cards paid" in out
    assert json.loads(out.strip().splitlines()[-1])["by"] == "model"


# Other paths through the card stage ------------------------------------------------------

def test_reused_cards_and_batched_cards_share_a_run(tmp_path):
    from test_optional import BatchScripted
    cache = tmp_path / "cache"
    carded_kb(tmp_path, cache)
    b = make_kb(tmp_path, "b", cache)
    cfg = b.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace('isolation = "auto"', 'isolation = "auto"\nbatch = true\nbatch_min = 2'))
    from acadus_kb.kb import KB
    b = KB(b.root)
    paper_pdf(b.root / "inbox", "p")
    for i, title in enumerate(("Onboarding Newcomers With Chat Assistants", "Measuring Reliance on Generated Code")):
        make_pdf(b.root / "inbox" / f"x{i}.pdf", title, [f"Author {i}"], {"Abstract": f"Study {i}. " + LOREM,
                                                                           "1 Introduction": f"Findings {i} are discussed. " + LOREM * 3})
    res, p = run_sync(b, BatchScripted(FakeModel({})))
    assert res["card"]["written"] == 3 and len(res["card"]["cache"]["reused"]) == 1
    assert len(p.batches) == 1 and len(p.batches[0]) == 2  # the reused paper was not sent


def test_a_proposal_filed_before_this_schema_existed_still_validates(tmp_path):
    from cachehelpers import proposals as open_proposals
    from acadus_kb.cli import main
    cache = tmp_path / "cache"
    carded_kb(tmp_path, cache)
    b = make_kb(tmp_path, "b", cache)
    paper_pdf(b.root / "inbox", "p", arxiv="2401.00001v2", extra="Appendix material about replication of the study.")
    schema = b.root / "schema" / "proposal.schema.json"
    data = json.loads(schema.read_text())
    data["properties"]["kind"]["enum"].remove("reuse-card")
    schema.write_text(json.dumps(data))
    run_sync(b)
    assert len(open_proposals(b)) == 1
    assert main(["-q", "--kb", str(b.root), "validate"]) == 0


def test_a_recard_plan_does_not_count_the_cached_card_as_a_saving(tmp_path):
    from acadus_kb.recard import recard
    cache = tmp_path / "cache"
    a, _, p = carded_kb(tmp_path, cache)
    res = recard(a, everything=True, plan=True, offline=True, provider=p)
    assert res["plan"]["cards_reused"] == 0 and res["plan"]["estimated_saving_usd"] == 0
    assert res["plan"]["estimated_cost_usd"] > 0
