"""Every MCP tool's output must stay byte-identical across the tool-registry
refactor (design/multi-tenancy.md, M2). tests/golden/mcp.json was captured
from the code before that refactor: the advertised tool list (names,
descriptions, input and output schemas) and, for each tool, the wire form of
the result (error flag, structured content, text content) on tests/golden/kb,
error cases included.

Regenerate only when a tool's behaviour is meant to change:
    ACADUS_REGEN_GOLDEN=1 .venv/bin/pytest tests/test_golden_mcp.py
"""
import asyncio
import json
import os
import re
from pathlib import Path

import mcp.client.stdio  # noqa: F401  (binds sys.stderr at import time; see test_golden_personal)

GOLDEN_FILE = Path(__file__).parent / "golden" / "mcp.json"
IDS = {
    "target": "lovelace2025targetreview-c5skct", "r1": "hopper2024firstreader-si3ykn", "r2": "liskov2023secondreader-za5r4b",
    "r3": "dijkstra2022thirdreader-7m7dee", "other": "knuth2021unrelatedunread-i43mcm", "sixth": "turing2025sixthfrozen-bxjstk",
}
SQL = "SELECT id, status FROM nodes WHERE kind = 'paper' ORDER BY id"

CALLS = [
    ("search", {"query": "private reading notes"}),
    ("search", {"query": "triage", "kind": "concept", "limit": 3}),
    ("search", {"query": ""}),
    ("get", {"id": IDS["target"]}),
    ("get", {"id": IDS["r2"]}),
    ("get", {"id": "pull-request-triage"}),
    ("get", {"id": IDS["target"] + "#c1"}),
    ("get", {"id": "no-such-record"}),
    ("neighbors", {"id": IDS["r1"]}),
    ("neighbors", {"id": "pull-request-triage", "direction": "in", "depth": 2}),
    ("neighbors", {"id": IDS["target"], "relation": "builds-on", "direction": "in"}),
    ("neighbors", {"id": "no-such-record"}),
    ("path", {"a": IDS["r1"], "b": IDS["target"]}),
    ("path", {"a": IDS["r1"], "b": IDS["other"], "max_depth": 2}),
    ("challenges", {}),
    ("challenges", {"status": "open", "about": "pull-request-triage"}),
    ("contradictions", {}),
    ("contradictions", {"about": "pull-request-triage"}),
    ("timeline", {"slug": "pull-request-triage"}),
    ("timeline", {"slug": "no-such-slug"}),
    ("queue", {}),
    ("queue", {"n": 2}),
    ("sql", {"query": SQL}),
    ("sql", {"query": "SELECT 1; DROP TABLE nodes"}),
    ("sql", {"query": "DELETE FROM nodes"}),
    ("propose", {"kind": "add-alias", "patch": {"kind": "concept", "pending_key": "x", "slug": "code-review", "aliases": ["cr"]},
                 "rationale": "golden"}),
    ("propose", {"kind": "reparent", "patch": {"slug": "pull-request-triage"}, "rationale": "missing key"}),
    ("propose", {"kind": "not-a-kind", "patch": {}, "rationale": "bad kind"}),
    ("propose", {"kind": "challenge-status", "patch": {"slug": "x", "status": "open"}, "rationale": "bad status"}),
    ("mark", {"paper_id": IDS["target"], "status": "read"}),
    ("mark", {"paper_id": IDS["other"], "status": "nonsense"}),
    ("mark", {"paper_id": "nobody2000nothing-aaaaaa", "status": "read"}),
    ("get", {}),
    ("search", {"query": "x", "limit": "many"}),
]


def wire(server, name, args) -> dict:
    """The result as the protocol carries it: nothing is parsed or tidied."""
    try:
        result = asyncio.run(server.call_tool(name, args))
    except Exception as e:  # the framework may raise for arguments it rejects
        return {"raised": type(e).__name__, "message": str(e)}
    return {"is_error": result.is_error, "structured": result.structured_content,
            "text": [getattr(c, "text", None) for c in result.content]}


def collect(kb) -> dict:
    from acadus_kb.mcp_server import build_server
    server = build_server(kb)
    out: dict = {}
    out["tools"] = sorted(({"name": t.name, "description": t.description, "input": t.input_schema,
                            "output": getattr(t, "output_schema", None)} for t in asyncio.run(server.list_tools())),
                          key=lambda t: t["name"])
    for i, (name, args) in enumerate(CALLS):
        out[f"{i:02d}.{name}"] = {"args": args, **wire(server, name, args)}
    out["resources"] = sorted(str(r.uri) for r in asyncio.run(server.list_resources()))
    out["resource.concept"] = list(asyncio.run(server.read_resource("kb://concepts/pull-request-triage.md")))[0].content
    out["files.after"] = {str(p.relative_to(kb.root)): re.sub(r'"created_at": "[^"]*"', '"created_at": "T"', p.read_text())
                          for d in ("papers", "proposals")
                          for p in sorted((kb.root / d).rglob("*")) if p.is_file()}
    return out


def _normalize(value):
    return json.loads(json.dumps(value, default=str, sort_keys=True))


def test_mcp_outputs_match_the_golden_capture(golden_kb):
    actual = _normalize(collect(golden_kb))
    if os.environ.get("ACADUS_REGEN_GOLDEN"):
        GOLDEN_FILE.write_text(json.dumps(actual, indent=1, sort_keys=True, ensure_ascii=False) + "\n")
        return
    golden = json.loads(GOLDEN_FILE.read_text())
    assert sorted(actual) == sorted(golden)
    for key in sorted(golden):
        assert actual[key] == golden[key], key
