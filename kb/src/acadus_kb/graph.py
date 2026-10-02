"""Graph traversal over the index's edge table: typed
neighbors with evidence on each hop, shortest paths, and whole-graph export
to GraphML and JSON for external tools."""
from __future__ import annotations

import json
from collections import deque
from pathlib import Path
from xml.sax.saxutils import escape

from . import index
from .kb import KBError

MAX_DEPTH = 6


def _node(con, nid: str) -> dict:
    row = con.execute("SELECT id, kind, label, status, year FROM nodes WHERE id = ?", (nid,)).fetchone()
    if row:
        return dict(row)
    c = con.execute("SELECT id, paper_id, text FROM claims WHERE id = ?", (nid,)).fetchone()
    if c:
        return {"id": c["id"], "kind": "claim", "label": c["text"], "status": None, "year": None}
    return {"id": nid, "kind": "unknown", "label": None, "status": None, "year": None}


def _hops(con, nid: str, relation: str | None, direction: str):
    rel_sql = " AND relation = ?" if relation else ""
    params = (nid, relation) if relation else (nid,)
    if direction in ("out", "both"):
        for r in con.execute(f"SELECT src, dst, relation, source_paper, evidence, location FROM edges WHERE src = ?{rel_sql}", params):
            yield dict(r), r["dst"], "out"
    if direction in ("in", "both"):
        for r in con.execute(f"SELECT src, dst, relation, source_paper, evidence, location FROM edges WHERE dst = ?{rel_sql}", params):
            yield dict(r), r["src"], "in"


def neighbors(kb, nid: str, relation: str | None = None, direction: str = "both", depth: int = 1) -> dict:
    from .query import normalize_id
    nid = normalize_id(nid)
    depth = max(1, min(int(depth or 1), MAX_DEPTH))
    con = index.open_read(kb)
    try:
        if _node(con, nid)["kind"] == "unknown":
            raise KBError(f"no node {nid!r} in the index")
        seen = {nid: 0}
        edges, frontier = [], [nid]
        for d in range(1, depth + 1):
            nxt = []
            for cur in frontier:
                for edge, other, way in _hops(con, cur, relation, direction):
                    edges.append({**edge, "depth": d, "direction": way})
                    if other not in seen:
                        seen[other] = d
                        nxt.append(other)
            frontier = nxt
        uniq, keys = [], set()
        for e in edges:
            k = (e["src"], e["dst"], e["relation"], e["source_paper"])
            if k not in keys:
                keys.add(k)
                uniq.append(e)
        nodes = [{**_node(con, n), "depth": d} for n, d in sorted(seen.items(), key=lambda x: (x[1], x[0]))]
        return {"root": nid, "nodes": nodes, "edges": uniq}
    finally:
        con.close()


def path(kb, a: str, b: str, max_depth: int = 4, relation: str | None = None) -> dict:
    """Shortest path between two nodes, treating edges as undirected, with
    the relation and direction of every hop."""
    con = index.open_read(kb)
    try:
        for n in (a, b):
            if _node(con, n)["kind"] == "unknown":
                raise KBError(f"no node {n!r} in the index")
        prev: dict[str, tuple[str, dict, str] | None] = {a: None}
        q = deque([(a, 0)])
        while q:
            cur, d = q.popleft()
            if cur == b:
                break
            if d >= max_depth:
                continue
            for edge, other, way in _hops(con, cur, relation, "both"):
                if other not in prev:
                    prev[other] = (cur, edge, way)
                    q.append((other, d + 1))
        if b not in prev:
            return {"from": a, "to": b, "found": False, "hops": []}
        hops, cur = [], b
        while prev[cur] is not None:
            parent, edge, way = prev[cur]
            hops.append({"from": parent, "to": cur, "relation": edge["relation"], "direction": way,
                         "evidence": edge.get("evidence"), "source_paper": edge.get("source_paper")})
            cur = parent
        hops.reverse()
        return {"from": a, "to": b, "found": True, "length": len(hops), "hops": hops,
                "nodes": [_node(con, n) for n in [a] + [h["to"] for h in hops]]}
    finally:
        con.close()


def whole_graph(kb) -> tuple[list[dict], list[dict]]:
    con = index.open_read(kb)
    try:
        nodes = [dict(r) for r in con.execute("SELECT id, kind, label, status, year FROM nodes WHERE status IS NOT 'stub' OR status IS NULL")]
        nodes += [{"id": r["id"], "kind": "claim", "label": r["text"], "status": "superseded" if r["superseded"] else None,
                   "year": None} for r in con.execute("SELECT id, text, superseded FROM claims")]
        edges = [dict(r) for r in con.execute("SELECT src, dst, relation, source_paper, evidence, location FROM edges")]
        return nodes, edges
    finally:
        con.close()


def to_graphml(nodes: list[dict], edges: list[dict]) -> str:
    keys = [("kind", "node"), ("label", "node"), ("status", "node"), ("year", "node"),
            ("relation", "edge"), ("source_paper", "edge"), ("evidence", "edge"), ("location", "edge")]
    out = ['<?xml version="1.0" encoding="UTF-8"?>',
           '<graphml xmlns="http://graphml.graphdrawing.org/xmlns">']
    for k, target in keys:
        out.append(f'  <key id="{k}" for="{target}" attr.name="{k}" attr.type="string"/>')
    out.append('  <graph id="acadus-kb" edgedefault="directed">')
    ids = set()
    for n in nodes:
        ids.add(n["id"])
        data = "".join(f'<data key="{k}">{escape(str(n[k]))}</data>' for k in ("kind", "label", "status", "year") if n.get(k) is not None)
        out.append(f'    <node id="{escape(n["id"], {chr(34): "&quot;"})}">{data}</node>')
    for i, e in enumerate(edges):
        for end in ("src", "dst"):
            if e[end] not in ids:
                ids.add(e[end])
                out.append(f'    <node id="{escape(e[end], {chr(34): "&quot;"})}"><data key="kind">external</data></node>')
        data = "".join(f'<data key="{k}">{escape(str(e[k]))}</data>' for k in ("relation", "source_paper", "evidence", "location") if e.get(k))
        out.append(f'    <edge id="e{i}" source="{escape(e["src"], {chr(34): "&quot;"})}" target="{escape(e["dst"], {chr(34): "&quot;"})}">{data}</edge>')
    out += ["  </graph>", "</graphml>"]
    return "\n".join(out) + "\n"


def export(kb, fmt: str = "graphml", out: str | None = None) -> dict:
    nodes, edges = whole_graph(kb)
    fmt = "graphml" if fmt not in ("graphml", "json") else fmt
    target = Path(out) if out else kb.state / "exports" / f"graph.{fmt}"
    target.parent.mkdir(parents=True, exist_ok=True)
    if fmt == "graphml":
        target.write_text(to_graphml(nodes, edges), encoding="utf-8")
    else:
        target.write_text(json.dumps({"nodes": nodes, "edges": edges}, indent=1, ensure_ascii=False), encoding="utf-8")
    return {"path": str(target), "format": fmt, "nodes": len(nodes), "edges": len(edges)}

