"""Completing candidates at the promotion threshold, the challenge rule and
its review proposals, healing papers without full text, duplicate checks
before and after adding, the agent installer, and the web endpoints these
features add."""
import json
from pathlib import Path

from helpers import LOREM, FakeModel, make_pdf

from acadus_kb import dedupe
from acadus_kb.heal import heal
from acadus_kb.kb import KB, Store
from acadus_kb.pipeline import sync
from acadus_kb.providers.scripted import ScriptedProvider

ROOT = Path(__file__).resolve().parents[1]


def paper(kb, key, title, author, sentence, folder=None, doi=None):
    return make_pdf((folder or kb.root / "inbox") / f"{key}.pdf", title, [author], {
        "Abstract": f"{title}. " + LOREM,
        "1 Introduction": "CodeBLEU scores generated code against a reference by syntax and data flow. " + LOREM,
        "5 Discussion": sentence + " " + LOREM,
    }, doi=doi)


def codebleu(stance=None, needle=None):
    spec = {"concepts": [{"label": "CodeBLEU", "needle": "CodeBLEU scores generated code", "relation": "evaluates"}]}
    if stance:
        spec["challenges"] = [{"label": "Measuring functional correctness of generated code", "stance": stance,
                               "needle": needle, "statement": "Similarity metrics miss whether generated code works.",
                               "about": ["CodeBLEU"]}]
    return spec


def completer(seen):
    def answer(pack):
        seen.append(pack)
        out = []
        for c in pack["candidates"]:
            if c["kind"] == "concept":
                out.append({"key": c["key"], "definition": "A metric that scores generated code against a reference.",
                            "parents": ["Code generation evaluation"], "about": [], "reason": "From the quotes."})
            else:
                out.append({"key": c["key"], "definition": None, "parents": [], "about": [], "reason": "unsure"})
        return {"completions": out}
    return answer


def test_completion_promotes_a_well_known_concept(kb):
    paper(kb, "a", "Alpha Metric Study", "Ada Lovelace", "We report results on two benchmarks for every model we tried.")
    paper(kb, "b", "Beta Metric Study", "Grace Hopper", "We report results on three benchmarks for every model we tried.")
    seen = []
    model = FakeModel({"Alpha": codebleu(), "Beta": codebleu()}, complete=completer(seen))
    res = sync(kb, offline=True, provider=ScriptedProvider(model))
    assert res["status"] == "success", res
    assert "codebleu" in res["resolve"]["promoted_concepts"]
    assert res["complete"]["completed"] == ["codebleu"]
    pack = seen[0]["candidates"][0]
    assert pack["label"] == "CodeBLEU" and len(pack["quotes"]) == 2
    reg = {e["slug"]: e for e in Store(kb).registry("concept")}
    assert reg["codebleu"]["parents"] == ["code-generation-evaluation"] and reg["code-generation-evaluation"]["root"]
    fm, _ = Store(kb).doc(Store(kb).paper_rel(res["new_papers"][0]))
    assert "codebleu" in {c["slug"] for c in fm["concepts"]}
    # Nothing new: no second completion call.
    model.calls.clear()
    sync(kb, offline=True, provider=ScriptedProvider(model))
    assert "complete" not in model.calls


def test_completion_waits_for_more_papers_after_declining(kb):
    paper(kb, "a", "Alpha Metric Study", "Ada Lovelace", "We report results on two benchmarks for every model we tried.")
    paper(kb, "b", "Beta Metric Study", "Grace Hopper", "We report results on three benchmarks for every model we tried.")
    model = FakeModel({"Alpha": codebleu(), "Beta": codebleu()})
    sync(kb, offline=True, provider=ScriptedProvider(model))
    entry = Store(kb).pending()["concepts"]["codebleu"]
    assert entry["completion"]["papers"] == 2 and not entry.get("definition")
    model.calls.clear()
    sync(kb, offline=True, provider=ScriptedProvider(model))
    assert "complete" not in model.calls
    # `promote` with the key asks again regardless.
    from acadus_kb.complete import promote_command
    seen = []
    res = promote_command(kb, keys={("concepts", "codebleu")}, provider=ScriptedProvider(FakeModel({}, complete=completer(seen))))
    assert res["status"] == "success", res
    assert "codebleu" in res["promoted"]["concept"] and res["complete"]["completed"] == ["codebleu"]


def test_challenge_promotes_on_evidences_and_waits_for_review_on_addresses(kb, run):
    paper(kb, "a", "Alpha Metric Study", "Ada Lovelace", "Similarity scores rose while the share of passing tests fell in our data.")
    paper(kb, "b", "Beta Metric Study", "Grace Hopper", "Similarity and passing tests diverged sharply in our data on all tasks.")
    concept = {"label": "CodeBLEU", "needle": "CodeBLEU scores generated code", "relation": "evaluates",
               "definition": "A code similarity metric.", "parents": ["Code generation evaluation"]}
    ev = lambda needle: {"concepts": [concept], "challenges": codebleu("evidences", needle)["challenges"]}  # noqa: E731
    res = sync(kb, offline=True, provider=ScriptedProvider(FakeModel({
        "Alpha": ev("Similarity scores rose"), "Beta": ev("Similarity and passing tests diverged")})))
    assert "measuring-functional-correctness-of-generated-code" in res["resolve"]["promoted_challenges"]

    paper(kb, "c", "Gamma Repair Study", "Alan Turing", "We repair translated programs until their tests pass on every benchmark.")
    paper(kb, "d", "Delta Repair Study", "Edsger Dijkstra", "We repair translated functions until their tests pass on most benchmarks.")
    addr = lambda needle: {"concepts": [concept], "challenges": [{  # noqa: E731
        "label": "Repairing translated code automatically", "stance": "addresses", "needle": needle,
        "statement": "Translated code often fails its tests and needs repair.", "about": ["CodeBLEU"]}]}
    res = sync(kb, offline=True, provider=ScriptedProvider(FakeModel({
        "Gamma": addr("We repair translated programs"), "Delta": addr("We repair translated functions")})))
    assert res["status"] == "success", res
    assert "repairing-translated-code-automatically" not in res["resolve"]["promoted_challenges"]
    assert len(res["review_proposals"]) == 1
    proposal = run("proposals", "show", res["review_proposals"][0])["proposal"]
    assert proposal["kind"] == "promote-challenge" and proposal["patch"]["about"] == ["codebleu"]
    assert run("proposals", "approve", proposal["id"])["status"] == "success"
    store = Store(kb)
    assert "repairing-translated-code-automatically" in {e["slug"] for e in store.registry("challenge")}
    fm, _ = store.doc(store.paper_rel(res["new_papers"][0]))
    assert "repairing-translated-code-automatically" in {c["slug"] for c in fm["challenges"]}
    assert run("validate")["status"] == "success"


def test_heal_with_pasted_text_cards_the_paper(kb, run, tmp_path):
    res = run("add", "10.5555/heal.1", "--offline")
    pid = res["new_papers"][0]
    fm, _ = Store(kb).doc(Store(kb).paper_rel(pid))
    assert fm["extraction"]["status"] == "failed"
    listed = run("heal", "--list")
    assert [p["paper_id"] for p in listed["papers"]] == [pid]
    text = "# A Study of Healing\n\n## 1 Introduction\n\nCodeBLEU scores generated code against a reference by syntax and data flow. " + LOREM * 30
    model = FakeModel({"Untitled": {"claims": [{"text": "It heals.", "needle": "CodeBLEU scores generated"}]}})
    out = heal(kb, pid, text=text, offline=True, provider=ScriptedProvider(model))
    assert out["status"] == "success", out
    assert out["text"] == {"status": "full", "source": "pasted"} and out["carded"]
    assert any(a["source"] == "pasted" and a["outcome"] == "ok" for a in out["attempts"])
    # The pasted text survives a lost cache: the ladder finds it again.
    fm, _ = Store(kb).doc(Store(kb).paper_rel(pid))
    from acadus_kb.acquire import text_path
    text_path(kb, fm["extraction"]["text_hash"]).unlink()
    res = sync(kb, offline=True, provider=ScriptedProvider(model))
    fm, _ = Store(kb).doc(Store(kb).paper_rel(pid))
    assert fm["extraction"]["text_source"] == "pasted" and text_path(kb, fm["extraction"]["text_hash"]).exists()


def test_heal_refuses_a_pdf_that_belongs_to_another_paper(kb, run, tmp_path):
    pdf = paper(kb, "a", "Alpha Metric Study", "Ada Lovelace", "We report results on two benchmarks.", folder=tmp_path)
    run("add", str(pdf), "--offline")
    pid = run("add", "10.5555/heal.2", "--offline")["new_papers"][0]
    res = heal(kb, pid, pdf=str(pdf), offline=True, provider=ScriptedProvider(FakeModel({})))
    assert res["status"] == "duplicate" and res["reason"].startswith("same file")
    assert Store(kb).list("proposals/open", ".json")
    fm, _ = Store(kb).doc(Store(kb).paper_rel(pid))
    assert "file_sha256" not in fm["source_ids"]


def test_dropped_pdf_replaces_the_source_of_a_failed_paper(kb, run):
    pid = run("add", "10.5555/heal.3", "--offline")["new_papers"][0]
    paper(kb, "late", "Late Arriving PDF", "Ada Lovelace", "We report results on two benchmarks.", doi="10.5555/heal.3")
    res = sync(kb, offline=True, provider=ScriptedProvider(FakeModel({})))
    assert res["status"] == "success", res
    assert res["new_papers"] == [] and res["intake"]["merged"] == 1
    fm, _ = Store(kb).doc(Store(kb).paper_rel(pid))
    assert fm["extraction"]["status"] == "full" and fm["extraction"]["text_source"] == "local-pdf"
    assert not list((kb.root / "inbox").glob("*.pdf"))


def test_reviewed_paper_keeps_its_inbox_file(kb, run):
    pid = run("add", "10.5555/heal.4", "--offline")["new_papers"][0]
    rel = Store(kb).paper_rel(pid)
    text = (kb.root / rel).read_text().replace("human_reviewed: false", "human_reviewed: true")
    (kb.root / rel).write_text(text)
    kb.git("commit", "-qam", "review")
    paper(kb, "rev", "Reviewed Paper PDF", "Ada Lovelace", "We report results.", doi="10.5555/heal.4")
    res = sync(kb, offline=True, provider=ScriptedProvider(FakeModel({})))
    assert res["intake"]["skipped"] == 1
    assert (kb.root / "inbox" / "rev.pdf").exists()


def test_add_stops_on_a_likely_duplicate_until_told(kb, run, tmp_path):
    first = paper(kb, "a", "Trust and Calibration in Code Review Bots", "Ada Lovelace", "We report results.", folder=tmp_path)
    run("add", str(first), "--offline")
    second = make_pdf(tmp_path / "b.pdf", "Trust and Calibration of Code Review Bots", ["Ada Lovelace"],
                      {"Abstract": "A different file with a near-identical title. " + LOREM})
    res = run("add", str(second), "--offline")
    assert res["status"] == "duplicates" and res["_exit"] == 1
    assert res["duplicates"][0]["matches"][0]["level"] == "likely"
    assert len(Store(kb).paper_ids()) == 1
    res = run("add", str(second), "--offline", "--on-duplicate", "attach")
    assert res["new_papers"] == [] and res["intake"]["merged"] == 1  # partial: no model in tests
    assert len(Store(kb).paper_ids()) == 1


def test_dedupe_scan_files_proposals(kb, run, tmp_path):
    a = paper(kb, "a", "Trust and Calibration in Code Review Bots", "Ada Lovelace", "We report results.", folder=tmp_path)
    b = make_pdf(tmp_path / "b.pdf", "Trust and Calibration of Code Review Bots", ["Ada Lovelace"],
                 {"Abstract": "A different file with a near-identical title. " + LOREM})
    run("add", str(a), "--offline")
    run("add", str(b), "--offline", "--on-duplicate", "add")
    pairs = dedupe.scan(Store(kb))
    assert len(pairs) == 1 and pairs[0]["level"] == "likely"
    res = run("dedupe")
    assert len(res["proposals"]) == 1
    assert run("proposals", "show", res["proposals"][0])["proposal"]["kind"] == "dedupe-papers"
    assert run("dedupe")["proposals"] == res["proposals"]  # filed once


def test_library_levels():
    lib = dedupe.Library()
    lib.add({"paper_id": "p1", "title": "Evaluating Large Language Models Trained on Code", "authors": ["Mark Chen"],
             "year": 2021, "source_ids": {"arxiv": "2107.03374"}, "extraction": {}})
    assert lib.matches(ids={"arxiv": "arXiv:2107.03374v2"})[0].level == "same"
    assert lib.matches(title="Evaluating large language models trained on code.", authors=["M. Chen"])[0].level == "likely"
    hit = lib.matches(title="Evaluating Large Language Models Trained on Code", authors=["Someone Else"], year=2022)
    assert hit[0].level == "possible"
    assert lib.matches(title="A completely different paper about compilers") == []


def test_agent_install_copies_the_skill(kb, monkeypatch, tmp_path):
    import acadus_kb.agents as agents
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    monkeypatch.setattr(agents.shutil, "which", lambda name: None)
    res = agents.install("codex", kb=kb)
    assert res["status"] == "partial"  # codex is not on PATH here
    skill = tmp_path / "home" / ".agents" / "skills" / "acadus-kb" / "SKILL.md"
    assert skill.exists() and skill.read_text().startswith("---\nname: acadus-kb\n")
    assert res["command"][-4:] == ["--kb", str(kb.root), "serve", "mcp"]
    dry = agents.install("claude", scope="project", docker="my-kb", dry_run=True)
    assert dry["steps"][-1].startswith("claude mcp add --scope project acadus-kb -- docker exec -i my-kb acadus-kb")
    agents.uninstall("codex")
    assert not skill.exists()


def test_skill_sql_reference_matches_the_docs():
    page = (ROOT.parent / "docs/agents/kb/queries.md").read_text()
    body = page.split("\n---\n\n", 1)[1]        # the page without its front matter
    assert (ROOT.parent / "claude/acadus-kb/skills/acadus-kb/references/sql.md").read_text() == "# Querying the index\n\n" + body


def test_web_pending_source_and_heal_endpoints(kb, run):
    from starlette.testclient import TestClient
    from acadus_kb import index
    from acadus_kb.web import build_app
    pid = run("add", "10.5555/web.1", "--offline")["new_papers"][0]
    index.update(kb, full=True)
    client = TestClient(build_app(KB(kb.root), "tok"), base_url="http://127.0.0.1")
    assert client.get("/api/overview").status_code == 401
    client.cookies.set("acadus_token", "tok")
    ov = client.get("/api/overview").json()
    assert ov["counts"]["attention"] == 1 and "card_usd" in ov["kb"]
    rows = client.get("/api/papers", params={"text": "attention"}).json()
    assert [r["id"] for r in rows] == [pid] and rows[0]["extraction"]["status"] == "failed"
    src = client.get(f"/api/source/{pid}").json()
    assert src["status"] == "failed" and src["log"]["attempts"][-1]["source"] == "abstract-only"
    assert client.post("/api/heal", json={"paper_id": pid, "action": "doi"}).json()["error"] == "no doi given"
    assert client.get("/api/concepts").json()["pending"] == []
    assert client.get("/fonts.css").status_code == 200 and client.get("/archivo.woff2").status_code == 200
    assert "api.js" in client.get("/").text
    assert json.loads(client.get("/api/papers").text)[0]["id"] == pid


def test_agent_install_local_scope(kb):
    import acadus_kb.agents as agents
    dry = agents.install("claude", scope="local", kb=kb, dry_run=True)
    assert dry["skill"] == str(Path.cwd() / ".claude" / "skills" / "acadus-kb")
    assert dry["steps"][-1].startswith("claude mcp add --scope local acadus-kb -- ")
    assert dry["command"][-4:] == ["--kb", str(kb.root), "serve", "mcp"]


def test_add_plan_adds_nothing(kb, run):
    res = run("add", "10.5555/plan.1", "--offline", "--plan")
    assert res["status"] == "success" and res["plan"]["intake"] == 1 and res["plan"]["candidates"] == 1
    assert res["plan"]["estimated_cost_usd"] > 0
    assert list(Store(KB(kb.root)).papers()) == []


def test_web_cookie_is_named_per_port(kb):
    from starlette.testclient import TestClient
    from acadus_kb import index
    from acadus_kb.web import build_app
    index.update(kb, full=True)
    app = build_app(KB(kb.root), "tok")
    client = TestClient(app, base_url="http://127.0.0.1:8500")
    login = client.get("/", params={"token": "tok"}, follow_redirects=False)
    assert login.status_code == 303 and "acadus_token_8500=tok" in login.headers["set-cookie"]
    assert client.get("/api/overview").status_code == 200
    # A cookie left by a knowledge base on another port must not hide a valid header.
    other = TestClient(app, base_url="http://127.0.0.1:8501")
    other.cookies.set("acadus_token", "someone-elses")
    other.cookies.set("acadus_token_8501", "someone-elses")
    assert other.get("/api/overview").status_code == 401
    assert other.get("/api/overview", headers={"X-Acadus-Token": "tok"}).status_code == 200
