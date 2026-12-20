"""The web UI's side of federation: the JSON API with `layer`, the pull and
copy jobs, marking an upstream paper, and Ask across layers."""
import json

from fake_openai import FakeOpenAI
from starlette.testclient import TestClient

from acadus_kb.cli import main
from acadus_kb.kb import KB, Store
from acadus_kb.web import build_app

TOKEN = "fed-web-token"
ANNUAL = "Annual State of AI Report"


def ids_of(kb):
    return {fm["title"]: fm["paper_id"] for _, fm, _ in Store(kb).papers()}


def client(kb, user=None):
    return TestClient(build_app(kb, TOKEN, user=user), base_url="http://127.0.0.1", headers={"x-acadus-token": TOKEN})


def stream_events(c, stream_id):
    body = c.get(f"/api/stream/{stream_id}").text
    events, kind = [], None
    for line in body.splitlines():
        if line.startswith("event:"):
            kind = line[6:].strip()
        elif line.startswith("data:") and kind != "end":
            events.append(json.loads(line[5:]))
        elif not line.strip():
            kind = None
    return events


def test_the_papers_list_carries_layers_and_also_in(world):
    c = client(world["mine"])
    rows = c.get("/api/papers").json()
    assert {r["layer"] for r in rows} == {"local", "hall", "lab"} and len(rows) == 2 + 3 + 6 - 1     # the twin is one row
    twin = next(r for r in rows if r["title"] == "Trust Calibration in Code Assistants")
    assert twin["layer"] == "local" and twin["also_in"][0]["layer"] == "hall"
    assert {r["layer"] for r in c.get("/api/papers?layer=hall").json()} == {"hall"}
    assert {r["layer"] for r in c.get("/api/papers?layer=local").json()} == {"local"}
    assert all(r["reading"]["status"] == "unread" for r in c.get("/api/papers?layer=lab").json())
    assert c.get("/api/papers?layer=nope").status_code == 400


def test_the_layer_filter_composes_with_the_status_and_sort_filters(world):
    mine = world["mine"]
    c = client(mine)
    pid = ids_of(world["hall"])[ANNUAL]
    assert c.post("/api/mark", json={"paper_id": pid, "status": "reading", "layer": "hall"}).json()["layer"] == "hall"
    rows = c.get("/api/papers?layer=hall&status=reading").json()
    assert [r["id"] for r in rows] == [pid] and rows[0]["reading"]["status"] == "reading"
    assert [r["id"] for r in c.get("/api/papers?status=reading&sort=title").json()] == [pid]
    assert c.get("/api/papers?layer=hall&status=read").json() == []


def test_a_record_view_reads_one_layer(world):
    mine, hall = world["mine"], world["hall"]
    c = client(mine)
    pid = ids_of(hall)[ANNUAL]
    rec = c.get(f"/api/get/{pid}?layer=hall").json()
    assert rec["layer"] == "hall" and rec["frontmatter"]["title"] == ANNUAL and rec["frontmatter"]["reading"]["status"] == "unread"
    assert "markdown" not in rec
    nb = c.get(f"/api/neighbors/{pid}?layer=hall").json()
    assert {n["layer"] for n in nb["nodes"]} == {"hall"}
    assert c.get("/api/concepts?layer=hall").json()["concepts"][0]["slug"] in ("trust-calibration", "human-ai-interaction")
    assert {n["id"] for n in c.get("/api/nodes?layer=lab").json()} >= {"pull-request-triage"}
    assert c.get("/api/get/trust-calibration?layer=hall").json()["layer"] == "hall"
    assert c.get("/api/get/pull-request-triage?layer=hall").status_code == 400
    assert c.get("/api/timeline/trust-calibration?layer=hall").json()
    assert {x["layer"] for x in c.get("/api/challenges?layer=hall").json()} == {"hall"}
    assert c.get("/api/contradictions?layer=lab").json()[0]["layer"] == "lab"


def test_search_through_the_page_has_layers(world):
    c = client(world["mine"])
    rows = c.get("/api/search?q=calibration").json()["results"]
    assert {r["layer"] for r in rows} == {"local", "hall"}
    assert {r["layer"] for r in c.get("/api/search?q=calibration&layer=hall").json()["results"]} == {"hall"}


def test_the_overview_and_upstreams_endpoint_report_when_each_mirror_was_pulled(world):
    c = client(world["mine"])
    ups = c.get("/api/upstreams").json()["upstreams"]
    assert [u["name"] for u in ups] == ["hall", "lab"] and all(u["pulled"] and u["pulled_at"] for u in ups)
    assert ups[0]["papers"] == 3 and ups[1]["papers"] == 6 and ups[0]["stale"] is False
    assert [u["name"] for u in c.get("/api/overview").json()["upstreams"]] == ["hall", "lab"]


def test_a_kb_without_upstreams_has_no_upstream_keys_anywhere(tmp_path):
    from cachehelpers import make_kb
    kb = make_kb(tmp_path, "bare", None)
    c = client(kb)
    assert c.get("/api/upstreams").json() == {"upstreams": []}
    assert "upstreams" not in c.get("/api/overview").json()
    assert c.get("/api/papers").json() == [] and c.get("/api/search?q=x").json()["results"] == []
    assert "layers" not in c.get("/api/search?q=x").json()


def test_the_pull_button_runs_a_pull_job_and_the_page_sees_the_result(world):
    mine, hall = world["mine"], world["hall"]
    from cachehelpers import paper_pdf, run_sync
    from fedhelpers import git, head, provider
    from fedscenario import SPECS
    before = head(hall.root)
    paper_pdf(hall.root / "inbox", "n", title="Newly Added Study of Trust", authors=["Ada Lovelace"], arxiv=None, doi="10.1000/hall.9")
    run_sync(hall, provider(SPECS))
    c = client(mine)
    try:
        sid = c.post("/api/pull", json={"name": "hall"}).json()["id"]
        events = stream_events(c, sid)
        done = events[-1]
        assert done["type"] == "done" and done["run"]["status"] == "success"
        [r] = done["run"]["summary"]["upstreams"]
        assert r["name"] == "hall" and r["status"] == "pulled" and r["papers"] == 4
        assert next(u for u in c.get("/api/upstreams").json()["upstreams"] if u["name"] == "hall")["papers"] == 4
    finally:
        git(hall.root, "reset", "-q", "--hard", before)      # hall is shared by the tests of this module
    assert c.post("/api/pull", json={"name": "nope"}).status_code == 400


def test_the_copy_button_asks_for_a_plan_and_then_runs_the_job(world):
    mine = world["mine"]
    c = client(mine)
    ref = f"hall:{ids_of(world['hall'])[ANNUAL]}"
    plan = c.post("/api/copy", json={"ref": ref, "plan": True}).json()
    assert plan["status"] == "success" and plan["card_from_upstream"] is True and plan["upstream"] == "hall"
    twin = c.post("/api/copy", json={"ref": f"hall:{ids_of(world['hall'])['Trust Calibration in Code Assistants']}", "plan": True}).json()
    assert twin["status"] == "no-op" and twin["paper_id"] == ids_of(mine)["Trust Calibration in Code Assistants"]
    assert c.post("/api/copy", json={"ref": "hall:nobody2000nothing-aaaaaa", "plan": True}).status_code == 400
    sid = c.post("/api/copy", json={"ref": ref}).json()["id"]
    done = stream_events(c, sid)[-1]
    assert done["type"] == "done" and done["run"]["summary"].get("upstream") == "hall"
    assert ANNUAL in ids_of(mine)


def test_ask_across_layers_through_the_page(world, monkeypatch):
    mine = world["mine"]
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-secret-1234567890")
    fake = FakeOpenAI().start()
    try:
        cfg = mine.root / "acadus-kb.toml"
        text = cfg.read_text().replace('kind = "claude-cli"', f'kind = "openai-compatible"\nbase_url = "{fake.url}"\nretry_backoff_s = 0')
        cfg.write_text(text)
        kb = KB(mine.root)
        fake.chat_turns = [
            {"text": "Looking. ", "tool_calls": [{"name": "search", "arguments": {"query": "calibration"}}]},
            {"text": "Both agree."}]
        c = client(kb)
        sid = c.post("/api/ask", json={"question": "What is known about trust?"}).json()["id"]
        events = stream_events(c, sid)
        assert events[-1]["type"] == "result"
        tool_msg = next(m for m in fake.requests[1]["body"]["messages"] if m["role"] == "tool")
        rows = json.loads(tool_msg["content"])["results"]
        assert {r["layer"] for r in rows} == {"local", "hall"}
        # The tool list the model saw offers `layer`.
        search = next(t for t in fake.requests[0]["body"]["tools"] if t["function"]["name"] == "search")
        assert "layer" in search["function"]["parameters"]["properties"]
        # A selection made on the page is the default for every call in the question.
        fake.chat_turns = [{"text": "", "tool_calls": [{"name": "search", "arguments": {"query": "calibration"}}]}, {"text": "Only hall."}]
        fake.requests.clear()
        sid = c.post("/api/ask", json={"question": "Only the hall view?", "layer": "hall"}).json()["id"]
        stream_events(c, sid)
        tool_msg = next(m for m in fake.requests[1]["body"]["messages"] if m["role"] == "tool")
        assert {r["layer"] for r in json.loads(tool_msg["content"])["results"]} == {"hall"}
        assert c.post("/api/ask", json={"question": "x", "layer": "nope"}).status_code == 400
    finally:
        fake.stop()


def test_the_claude_cli_engine_is_told_the_layers(world):
    from acadus_kb.ask import ask_args
    args = ask_args(world["mine"], "q", str(world["mine"].root / ".acadus-kb"), layers=("hall", "lab"))
    cfg = json.loads((world["mine"].root / ".acadus-kb" / "mcp.json").read_text())
    assert cfg["mcpServers"]["acadus-kb"]["args"][-2:] == ["--layer", "hall,lab"] and args


def test_the_ask_command_takes_a_layer(world, monkeypatch, capsys):
    mine = world["mine"]
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-secret-1234567890")
    fake = FakeOpenAI().start()
    try:
        cfg = mine.root / "acadus-kb.toml"
        cfg.write_text(cfg.read_text().replace('kind = "claude-cli"', f'kind = "openai-compatible"\nbase_url = "{fake.url}"\nretry_backoff_s = 0'))
        fake.chat_turns = [{"text": "", "tool_calls": [{"name": "queue", "arguments": {"n": 3}}]}, {"text": "Done."}]
        assert main(["-q", "--kb", str(mine.root), "ask", "What next?", "--layer", "lab", "--json"]) == 0
        out = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
        assert out["status"] == "success"
        tool_msg = next(m for m in fake.requests[1]["body"]["messages"] if m["role"] == "tool")
        assert {r["layer"] for r in json.loads(tool_msg["content"])["queue"]} == {"lab"}
        assert main(["-q", "--kb", str(mine.root), "ask", "x", "--layer", "nope"]) == 1
    finally:
        fake.stop()
