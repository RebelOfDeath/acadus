"""A personal KB must produce byte-identical output on every path that reads
or writes personal state. tests/golden/personal.json holds what the code
before multi-tenancy produced for tests/golden/kb (six papers in every
reading state, citation edges, an unresolved mention, a human_reviewed record,
hand-written notes); these tests make the same calls and compare.

Regenerate only when the behaviour is meant to change:
    ACADUS_REGEN_GOLDEN=1 .venv/bin/pytest tests/test_golden_personal.py
"""
import asyncio
import json
import os
import re
import shutil
import sys
from pathlib import Path

import mcp.client.stdio  # noqa: F401  (binds sys.stderr at import time; import it outside capsys so test_query_mcp keeps working)
import pytest

from acadus_kb import util
from acadus_kb.cli import main
from acadus_kb.kb import KB

GOLDEN_DIR = Path(__file__).parent / "golden"
GOLDEN_FILE = GOLDEN_DIR / "personal.json"
TODAY = "2026-10-16"
TOKEN = "golden-token"
IDS = {
    "target": "lovelace2025targetreview-c5skct", "r1": "hopper2024firstreader-si3ykn", "r2": "liskov2023secondreader-za5r4b",
    "r3": "dijkstra2022thirdreader-7m7dee", "other": "knuth2021unrelatedunread-i43mcm", "sixth": "turing2025sixthfrozen-bxjstk",
}


@pytest.fixture
def golden_kb(tmp_path, monkeypatch):
    root = tmp_path / "kb"
    shutil.copytree(GOLDEN_DIR / "kb", root)
    for name, mod in list(sys.modules.items()):
        if name.startswith("acadus_kb") and getattr(mod, "today", None) is util.today:
            monkeypatch.setattr(mod, "today", lambda: TODAY)
    monkeypatch.setattr(util, "today", lambda: TODAY)
    monkeypatch.setenv("ACADUS_KB_ROOT", str(root))
    monkeypatch.setenv("ACADUS_DISPLAY_ROOT", "/golden/kb")
    monkeypatch.delenv("ACADUS_USER", raising=False)
    monkeypatch.chdir(root)
    return KB(root)


def cli(capsys, *argv):
    code = main(["-q", *argv])
    out = capsys.readouterr().out.strip().splitlines()
    result = json.loads(out[-1])
    result["_exit"] = code
    return result


def cli_text(capsys, *argv):
    main([*argv])
    return capsys.readouterr().out


def web_client(kb):
    from starlette.testclient import TestClient
    from acadus_kb.web import build_app
    return TestClient(build_app(kb, TOKEN), base_url="http://127.0.0.1", headers={"x-acadus-token": TOKEN})


def mcp_call(server, name, args):
    result = asyncio.run(server.call_tool(name, args))
    assert not result.is_error, result
    if result.structured_content is not None:
        return result.structured_content.get("result", result.structured_content)
    return json.loads(result.content[0].text)


def papers_bytes(kb):
    return {p.name: p.read_text() for p in sorted((kb.root / "papers").glob("*.md"))}


def collect_reads(kb, capsys) -> dict:
    from acadus_kb.mcp_server import build_server
    out: dict = {}
    for key, pid in IDS.items():
        res = cli(capsys, "get", pid)
        out[f"cli.get.{key}"] = res
        out[f"cli.get-md.{key}"] = cli_text(capsys, "get", pid, "--format", "md")
    out["cli.get.concept"] = cli(capsys, "get", "pull-request-triage")
    out["cli.queue"] = cli(capsys, "queue")
    out["cli.queue.n2"] = cli(capsys, "queue", "--n", "2")
    out["cli.queue.table"] = cli_text(capsys, "queue")
    out["cli.graph"] = cli(capsys, "graph", IDS["target"], "--format", "json", "--depth", "2")
    out["cli.challenges"] = cli(capsys, "challenges")
    out["cli.sql.status"] = cli(capsys, "sql", "SELECT id, status FROM nodes WHERE kind = 'paper' ORDER BY id")
    out["cli.sql.json"] = cli(capsys, "sql", "SELECT id, json FROM nodes WHERE kind = 'paper' ORDER BY id")
    out["cli.search.notes"] = cli(capsys, "search", "private reading notes")

    c = web_client(kb)
    for name, url in {
        "overview": "/api/overview", "papers": "/api/papers", "papers.read": "/api/papers?status=read",
        "papers.unread": "/api/papers?status=unread", "papers.skimmed": "/api/papers?status=skimmed",
        "papers.reading": "/api/papers?status=reading", "papers.year": "/api/papers?sort=year",
        "papers.title": "/api/papers?sort=title", "papers.text": "/api/papers?text=full",
        "queue": "/api/queue", "queue.n1": "/api/queue?n=1", "nodes": "/api/nodes",
        "challenges": "/api/challenges", "timeline": "/api/timeline/pull-request-triage",
        "neighbors": f"/api/neighbors/{IDS['target']}?direction=in",
    }.items():
        r = c.get(url)
        assert r.status_code == 200, (url, r.text)
        out[f"web.{name}"] = r.json()
    for key, pid in IDS.items():
        r = c.get(f"/api/get/{pid}")
        assert r.status_code == 200
        out[f"web.get.{key}"] = r.json()

    server = build_server(kb)
    for key, pid in IDS.items():
        out[f"mcp.get.{key}"] = mcp_call(server, "get", {"id": pid})
    out["mcp.queue"] = mcp_call(server, "queue", {})
    out["mcp.queue.n3"] = mcp_call(server, "queue", {"n": 3})
    out["mcp.sql"] = mcp_call(server, "sql", {"query": "SELECT id, status FROM nodes WHERE kind = 'paper' ORDER BY id"})
    out["mcp.neighbors"] = mcp_call(server, "neighbors", {"id": IDS["r1"]})
    out["mcp.search"] = mcp_call(server, "search", {"query": "private reading notes"})
    out["mcp.challenges"] = mcp_call(server, "challenges", {})
    out["mcp.timeline"] = mcp_call(server, "timeline", {"slug": "pull-request-triage"})
    res = list(asyncio.run(server.read_resource(f"kb://papers/{IDS['r1']}.md")))
    out["mcp.resource.r1"] = res[0].content
    return out


def collect_writes(kb, capsys) -> dict:
    """mark through the CLI, the web API, and MCP, each with the paper's
    file bytes afterwards; then the brief, which reads the queue."""
    from acadus_kb.mcp_server import build_server
    out: dict = {}
    out["cli.mark.target"] = cli(capsys, "mark", IDS["target"], "read", "--priority", "2")
    out["cli.mark.other"] = cli(capsys, "mark", IDS["other"], "unread")
    out["cli.mark.unknown"] = cli(capsys, "mark", "nobody2000nothing-aaaaaa", "read")
    out["files.after-cli"] = papers_bytes(kb)
    out["cli.queue.after"] = cli(capsys, "queue")
    c = web_client(kb)
    r = c.post("/api/mark", json={"paper_id": IDS["sixth"], "status": "skimmed"})
    out["web.mark"] = [r.status_code, r.json()]
    r = c.post("/api/mark", json={"paper_id": IDS["sixth"], "status": "nonsense"})
    out["web.mark.bad"] = [r.status_code, r.json()]
    r = c.post("/api/mark", json={"paper_id": "nobody2000nothing-aaaaaa", "status": "read"})
    out["web.mark.unknown"] = [r.status_code, r.json()]
    out["web.overview.after"] = c.get("/api/overview").json()
    out["web.papers.after"] = c.get("/api/papers").json()
    server = build_server(kb)
    out["mcp.mark"] = mcp_call(server, "mark", {"paper_id": IDS["r3"], "status": "read"})
    out["mcp.queue.after"] = mcp_call(server, "queue", {})
    out["mcp.get.after"] = mcp_call(server, "get", {"id": IDS["r3"]})
    out["files.after-all"] = papers_bytes(kb)
    res = cli(capsys, "brief", "--offline", "--since", "2026-01-01")
    out["cli.brief"] = res
    brief = kb.root / res["path"]
    out["brief.file"] = re.sub(r"generated_at: \S+", "generated_at: X", brief.read_text())
    out["validate"] = cli(capsys, "validate")
    return out


def _normalize(value):
    return json.loads(json.dumps(value, default=str, sort_keys=True))


def _scrub(out: dict) -> dict:
    out = _normalize(out)
    for key in ("web.overview", "web.overview.after"):
        if key in out:
            out[key]["kb"]["version"] = "VERSION"
    return out


def _check(actual: dict, section: str):
    actual = _scrub(actual)
    if os.environ.get("ACADUS_REGEN_GOLDEN"):
        golden = json.loads(GOLDEN_FILE.read_text()) if GOLDEN_FILE.exists() else {}
        golden[section] = actual
        GOLDEN_FILE.write_text(json.dumps(golden, indent=1, sort_keys=True, ensure_ascii=False) + "\n")
        return
    golden = json.loads(GOLDEN_FILE.read_text())[section]
    assert sorted(actual) == sorted(golden)
    for key in sorted(golden):
        assert actual[key] == golden[key], key


def test_personal_reads_match_golden(golden_kb, capsys):
    _check(collect_reads(golden_kb, capsys), "reads")


def test_personal_writes_match_golden(golden_kb, capsys):
    _check(collect_writes(golden_kb, capsys), "writes")
