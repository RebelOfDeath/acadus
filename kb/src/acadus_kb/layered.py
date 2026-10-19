"""Reading across layers: this KB (`local`) and the mirrors of its upstreams.

Every function here has the signature of its namesake in query.py,
search.py, graph.py, and queue.py plus `layer` (a layer selection, see
`upstreams.select_layers`) and `ctx_layers` (the layers a tool context
carries, which apply when no `layer` is given). With no `[[upstreams]]` each
one returns exactly what the plain function returns, so nothing changes for a
KB that does not subscribe to anything. With upstreams, every row carries
`layer`, and the result says which layers it drew on.

The same paper in two layers is recognized by normalized work ids (DOI, arXiv
id without version, OpenAlex, Semantic Scholar), not by paper id, since a
preprint and its journal version have different ids. Search and the queue
show it once, from the first layer in order (`local`, then the upstreams as
configured), with `also_in` naming the others.

Personal state on a record of an upstream (reading status, notes) lives in
this KB's overlay: `UpstreamState` keys it `<layer>/<paper id>`."""
from __future__ import annotations

import json
import os

from . import fileoverlay, graph, index, personal, query
from . import search as search_mod
from .ids import normalize_arxiv
from .kb import KBError, Store
from .papercache import work_ids
from .upstreams import LOCAL, Selection, layer_infos, layer_kb, select_layers

ARXIV_DOI = "10.48550/arxiv."


# Extension node kinds -----------------------------------------------------------------

def hidden_kinds(kb) -> frozenset:
    """The node kinds of installed extensions this KB does not enable. An upstream may enable an extension that
    the reading KB does not (and a mirror pulled earlier may hold its folders), so a layered read leaves those
    kinds out and `search --kind`, the links, and the results agree. `sql` reads the layer's index as it is."""
    from . import extensions
    on = {k for e in extensions.enabled(kb) for k in e.node_kinds}
    return frozenset(k for e in extensions.installed().values() for k in e.node_kinds) - on


# Identity ---------------------------------------------------------------------------

def identity_keys(source_ids: dict | None) -> frozenset[tuple[str, str]]:
    """The ids that mark two records as one work, normalized so that an arXiv
    paper's DataCite DOI and its arXiv id agree."""
    keys = set()
    for k, v in work_ids(source_ids).items():
        if k == "doi" and v.startswith(ARXIV_DOI):
            a = normalize_arxiv(v[len(ARXIV_DOI):])
            if a:
                keys.add(("arxiv", a))
                continue
        keys.add((k, v))
    return frozenset(keys)


_IDENTITY_CACHE: dict[tuple, dict] = {}


def _stamp(k) -> tuple:
    out = [str(k.index_path)]
    for suffix in ("", "-wal"):
        try:
            out.append(os.stat(str(k.index_path) + suffix).st_mtime_ns)
        except OSError:
            out.append(0)
    return tuple(out)


def identities(k) -> tuple[dict, dict]:
    """(identity key -> paper id, paper id -> identity keys) for a layer's
    papers, cached until its index changes."""
    con = index.open_read(k)
    try:
        stamp = _stamp(k)
        hit = _IDENTITY_CACHE.get(stamp)
        if hit is not None:
            return hit["by_key"], hit["by_id"]
        by_key: dict = {}
        by_id: dict = {}
        for r in con.execute("SELECT id, json FROM nodes WHERE kind = 'paper'"):
            keys = identity_keys((json.loads(r["json"]).get("source_ids") or {}))
            by_id[r["id"]] = keys
            for key in keys:
                by_key.setdefault(key, r["id"])
    finally:
        con.close()
    if len(_IDENTITY_CACHE) > 64:
        _IDENTITY_CACHE.clear()
    _IDENTITY_CACHE[stamp] = {"by_key": by_key, "by_id": by_id}
    return by_key, by_id


def available(kb) -> list[str]:
    """Every layer that can be read now: `local` and the pulled upstreams."""
    return select_layers(kb, "all").names


class Idents:
    """The identity maps of the available layers, loaded once per call."""

    def __init__(self, kb):
        self.kb = kb
        self.names = available(kb)
        self._maps: dict[str, tuple[dict, dict]] = {}

    def layer(self, name: str) -> tuple[dict, dict]:
        if name not in self._maps:
            self._maps[name] = identities(layer_kb(self.kb, name))
        return self._maps[name]

    def keys(self, name: str, paper_id: str) -> frozenset:
        return self.layer(name)[1].get(paper_id, frozenset())

    def also_in(self, layer: str, keys: frozenset) -> list[dict]:
        """The other layers that hold the same work, as [{"layer", "id"}]."""
        out = []
        for name in self.names:
            if name == layer:
                continue
            by_key = self.layer(name)[0]
            match = next((by_key[k] for k in sorted(keys) if k in by_key), None)
            if match:
                out.append({"layer": name, "id": match})
        return out

    def known(self, keys: frozenset) -> bool:
        """True when any available layer holds a work with one of these keys."""
        return any(k in self.layer(n)[0] for n in self.names for k in keys)


def _note(kb, sel: Selection, result: dict) -> dict:
    result["layers"] = layer_infos(kb, sel)
    if sel.warnings:
        result["warnings"] = sel.warnings
    return result


# Personal state on upstream records ------------------------------------------------------

class UpstreamState:
    """One person's reading state and notes on the papers of one upstream.

    In a personal KB the state is in `overlay/reading.json` and
    `overlay/notes/` and belongs to whoever runs the KB. In a shared KB (or on
    a server) it is the acting user's row in the overlay of that KB. Either
    way the key is `<layer>/<paper id>`, and nothing is written to the mirror."""

    kind = "upstream"

    def __init__(self, kb, layer: str, user=None):
        self.kb = kb
        self.layer = layer
        self.email = personal.user_email(user)
        self.per_user = kb.is_shared or kb.personal_backend is not None
        self.backend = fileoverlay.state_backend(kb, user)
        self._reading: dict | None = None

    def key(self, paper_id: str) -> str:
        return f"{self.layer}/{paper_id}"

    def _owner(self) -> str | None:
        """The user key for the backend, or None when there is nobody to read for."""
        return self.email if self.per_user else ""

    def _need_user(self) -> str:
        if self.per_user and self.email is None:
            raise KBError(personal.NO_USER)
        return self.email if self.per_user else ""

    def _states(self) -> dict:
        if self._reading is None:
            owner = self._owner()
            prefix = f"{self.layer}/"
            self._reading = {} if owner is None else {
                k[len(prefix):]: v for k, v in self.backend.list_reading(owner).items() if k.startswith(prefix)}
        return self._reading

    def reading_for(self, fm: dict) -> dict:
        return self._states().get(fm["paper_id"]) or {
            "status": "unread", "added_at": fm.get("added_at") or "", "read_at": None, "priority": None}

    def get_reading(self, paper_id: str) -> dict | None:
        return self._states().get(paper_id)

    def list_reading(self) -> dict:
        return dict(self._states())

    def _added_at(self, paper_id: str) -> str | None:
        k = layer_kb(self.kb, self.layer)
        store = Store(k)
        rel = store.paper_rel(paper_id)
        if rel is None:
            raise KBError(f"no paper {paper_id!r} in upstream {self.layer}")
        return store.doc(rel)[0].get("added_at")

    def mark(self, paper_id: str, status: str, priority: float | None = None) -> dict:
        personal._check_status(status)
        owner = self._need_user()
        added = self._added_at(paper_id)
        block = self.backend.update_reading(owner, self.key(paper_id),
                                            lambda old: personal.apply_mark(old, status, priority, added))
        self._reading = None
        return {"status": "success", "paper_id": paper_id, "layer": self.layer, "reading": block}

    def set_reading(self, paper_id: str, reading: dict) -> dict:
        owner = self._need_user()
        self._added_at(paper_id)
        self.backend.set_reading(owner, self.key(paper_id), dict(reading))
        self._reading = None
        return dict(reading)

    def get_notes(self, paper_id: str) -> str | None:
        owner = self._owner()
        return None if owner is None else self.backend.get_notes(owner, self.key(paper_id))

    def set_notes(self, paper_id: str, text: str | None) -> None:
        owner = self._need_user()
        self._added_at(paper_id)
        self.backend.set_notes(owner, self.key(paper_id), text)

    def focus_concepts(self) -> list[str]:
        """Focus concepts are the reader's, set once on this KB; their slugs
        apply to every layer."""
        return personal.for_kb(self.kb, self.email).focus_concepts()


def state_for(kb, layer: str, user=None):
    return personal.for_kb(kb, user) if layer == LOCAL else UpstreamState(kb, layer, user)


# Search ------------------------------------------------------------------------------

def search(kb, query_text: str, kind: str | None = None, limit: int = 20, raw: bool = False,
           layer=None, ctx_layers=()) -> dict:
    sel = select_layers(kb, layer, ctx_layers)
    if not sel.federated:
        return search_mod.search(kb, query_text, kind=kind, limit=limit, raw=raw)
    fts, rows = None, []
    hidden = hidden_kinds(kb)
    for name in sel.names:
        res = _search_layer(kb, name, query_text, kind, limit, raw)
        fts = fts if fts is not None else res["fts"]
        rows += [{**r, "layer": name} for r in res["results"] if r["kind"] not in hidden]
    kept, claimed = [], set()
    ids = Idents(kb)
    for r in rows:                       # rows are in layer order, so the first layer to hold a paper keeps it
        if r["kind"] == "paper":
            keys = ids.keys(r["layer"], r["id"])
            if keys & claimed:
                continue
            claimed |= keys
            others = ids.also_in(r["layer"], keys)
            if others:
                r["also_in"] = others
        kept.append(r)
    kept.sort(key=lambda x: -x["score"])
    return _note(kb, sel, {"query": query_text, "fts": fts or "", "results": kept[:limit]})


def _search_layer(kb, name: str, query_text: str, kind, limit: int, raw: bool) -> dict:
    """One layer's search. In an upstream, a query that names a local entry
    mapped to it by exactMatch or closeMatch also searches with that entry's
    terms; a row found only because of that carries `via_mapping`."""
    k = layer_kb(kb, name)
    if name == LOCAL or raw:
        return search_mod.search(k, query_text, kind=kind, limit=limit, raw=raw)
    from . import mappings
    groups, used = mappings.search_groups(kb, name, k, query_text)
    if groups is None:
        return search_mod.search(k, query_text, kind=kind, limit=limit, raw=raw)
    plain = search_mod.search(k, query_text, kind=kind, limit=limit, raw=raw)
    res = search_mod.search(k, query_text, kind=kind, limit=limit, raw=raw, groups=groups)
    found = {(r["id"], r["kind"]) for r in plain["results"]}
    for r in res["results"]:
        if (r["id"], r["kind"]) not in found:
            r["via_mapping"] = next((m for m in used if m["object_id"] == r["id"]), used[0])
    return res


# Records -----------------------------------------------------------------------------

def as_layer(k, name: str):
    """A copy of an upstream's KB that knows which layer of the reading KB it is (`layer_name`), so an extension's
    getter can label what it returns: an idea of an upstream whose grounding names that upstream's own records
    shows them in the upstream's layer. The reading KB's other code never looks at it."""
    import copy
    k = copy.copy(k)
    k.layer_name = name
    return k


def get(kb, node_id: str, user=None, layer=None, ctx_layers=()) -> dict:
    sel = select_layers(kb, layer, ctx_layers)
    if not sel.federated:
        return query.get(kb, node_id, user=user)
    first_error = None
    hidden = hidden_kinds(kb)
    for name in sel.names:
        k = layer_kb(kb, name)
        if name != LOCAL:
            k = as_layer(k, name)
        try:
            res = query.get(k, node_id, user=user if name == LOCAL else None)
            if res["kind"] in hidden:
                raise KBError(f"no paper, concept, challenge, or claim with id {node_id!r}")
        except KBError as e:
            first_error = first_error or e
            continue
        res["layer"] = name
        if res["kind"] == "paper":
            keys = identity_keys(res["frontmatter"].get("source_ids"))
            if name != LOCAL:
                from .records import order_paper_fm
                state = UpstreamState(kb, name, user)
                res["frontmatter"] = order_paper_fm({**res["frontmatter"], "reading": state.reading_for(res["frontmatter"])})
                res["personal_notes"] = state.get_notes(res["id"]) or ""
            others = Idents(kb).also_in(name, keys)
            if others:
                res["also_in"] = others
        elif res["kind"] in ("concept", "challenge"):
            from . import mappings
            found = mappings.of_node(kb, name, res["kind"], res["id"])
            if found:
                res["mappings"] = found
        return res
    raise first_error or KBError(f"no paper, concept, challenge, or claim with id {node_id!r}")


# Graph -------------------------------------------------------------------------------

def _without_hidden(res: dict, hidden: frozenset) -> dict:
    """A layer's `neighbors` result without the nodes of kinds this KB does not enable, and the edges that touch them.
    KBError when the root itself is one."""
    if not hidden:
        return res
    gone = {n["id"] for n in res["nodes"] if n["kind"] in hidden}
    if res["root"] in gone:
        raise KBError(f"no node {res['root']!r} in the index")
    return {**res, "nodes": [n for n in res["nodes"] if n["id"] not in gone],
            "edges": [e for e in res["edges"] if e["src"] not in gone and e["dst"] not in gone]}


def _path_without_hidden(res: dict, hidden: frozenset) -> dict:
    """A layer's `path` result, as `found: false` when a step goes through a node of a kind this KB does not enable."""
    if not hidden or not res.get("found"):
        return res
    if any(n["kind"] in hidden for n in res.get("nodes", [])):
        return {"from": res["from"], "to": res["to"], "found": False, "hops": []}
    return res


def neighbors(kb, nid: str, relation=None, direction="both", depth=1, layer=None, ctx_layers=()) -> dict:
    sel = select_layers(kb, layer, ctx_layers)
    if not sel.federated:
        return graph.neighbors(kb, nid, relation=relation, direction=direction, depth=depth)
    maps = _crossing(kb, sel)
    if maps:
        return _note(kb, sel, _neighbors_across(kb, sel, maps, nid, relation, direction, depth))
    nodes, edges, found, error, root = [], [], [], None, nid
    hidden = hidden_kinds(kb)
    for name in sel.names:
        try:
            res = _without_hidden(graph.neighbors(layer_kb(kb, name), nid, relation=relation, direction=direction, depth=depth), hidden)
        except KBError as e:
            error = error or e
            continue
        root = res["root"]
        found.append(name)
        nodes += [{**n, "layer": name} for n in res["nodes"]]
        edges += [{**e, "layer": name} for e in res["edges"]]
    if not found:
        raise error
    return _note(kb, sel, {"root": root, "nodes": nodes, "edges": edges})


def path(kb, a: str, b: str, max_depth: int = 4, relation=None, layer=None, ctx_layers=()) -> dict:
    """The shortest path inside one layer. Layers are separate graphs until
    vocabulary mappings join them, so without mappings the first layer in order
    that holds both nodes and connects them answers; with none connecting them,
    the first layer that holds both says `found: false`. With mappings to a
    selected upstream the path may cross into it (see `_path_across`)."""
    sel = select_layers(kb, layer, ctx_layers)
    if not sel.federated:
        return graph.path(kb, a, b, max_depth=max_depth, relation=relation)
    maps = _crossing(kb, sel)
    if maps:
        return _note(kb, sel, _path_across(kb, sel, maps, a, b, max_depth, relation))
    error, unconnected = None, None
    hidden = hidden_kinds(kb)
    for name in sel.names:
        try:
            res = _path_without_hidden(graph.path(layer_kb(kb, name), a, b, max_depth=max_depth, relation=relation), hidden)
        except KBError as e:
            error = error or e
            continue
        res = {**res, "layer": name}
        if res["found"]:
            return _note(kb, sel, res)
        unconnected = unconnected or res
    if unconnected is None:
        raise error
    return _note(kb, sel, unconnected)


# Graph across layers, through vocabulary mappings ---------------------------------------------

def _crossing(kb, sel: Selection) -> dict[str, list[dict]]:
    """The mapping rows into the selected upstreams ({} when there are none, so
    `neighbors` and `path` keep their plain per-layer form)."""
    from . import mappings
    return {up: rows for up, rows in mappings.active(kb).items() if up in sel.names and LOCAL in sel.names}


def _hops_across(cons: dict, maps: dict[str, list[dict]], layer: str, cur: str, relation, direction, hidden=frozenset()):
    """Every step from (layer, cur): the edges of its own layer, then the
    mappings that leave a local node for an upstream's or arrive from one.
    Yields (edge dict, other layer, other id, way)."""
    from . import mappings
    for edge, other, way in graph._hops(cons[layer], cur, relation, direction):
        if hidden and graph._node(cons[layer], other)["kind"] in hidden:
            continue
        yield {**edge, "layer": layer}, layer, other, way
    for row, other_layer, other, way in mappings.cross_edges(maps, layer, cur, relation, direction):
        if other_layer not in cons or graph._node(cons[other_layer], other)["kind"] == "unknown":
            continue
        src, dst = (cur, other) if way == "out" else (other, cur)
        up = other_layer if way == "out" else layer
        edge = {"src": src, "dst": dst, "relation": row["predicate_id"], "source_paper": None,
                "evidence": row.get("comment") or row["mapping_justification"], "location": None, "layer": LOCAL,
                "src_layer": LOCAL, "dst_layer": up, "mapping_justification": row["mapping_justification"]}
        if row.get("confidence") is not None:
            edge["confidence"] = row["confidence"]
        yield edge, other_layer, other, way


def _open_all(kb, sel: Selection) -> dict:
    return {name: index.open_read(layer_kb(kb, name)) for name in sel.names}


def _neighbors_across(kb, sel: Selection, maps, nid: str, relation, direction, depth) -> dict:
    """`neighbors` over the selected layers as one graph: a step may follow a
    mapping from a local concept or challenge to the upstream entry it maps to
    (and back), so `skos:broadMatch` leads into the upstream's hierarchy. Nodes
    and edges carry `layer`; a mapping edge also names `src_layer` and `dst_layer`.
    Within a layer the order is the one the plain form gives."""
    from .query import normalize_id
    nid = normalize_id(nid)
    depth = max(1, min(int(depth or 1), graph.MAX_DEPTH))
    cons = _open_all(kb, sel)
    hidden = hidden_kinds(kb)
    try:
        starts = [(n, nid) for n in sel.names if graph._node(cons[n], nid)["kind"] not in ("unknown", *hidden)]
        if not starts:
            raise KBError(f"no node {nid!r} in the index")
        seen = {s: 0 for s in starts}
        edges, frontier = [], list(starts)
        for d in range(1, depth + 1):
            nxt = []
            for lay, cur in frontier:
                for edge, other_layer, other, way in _hops_across(cons, maps, lay, cur, relation, direction, hidden):
                    edges.append({**edge, "depth": d, "direction": way})
                    if (other_layer, other) not in seen:
                        seen[(other_layer, other)] = d
                        nxt.append((other_layer, other))
            frontier = nxt
        order = {n: i for i, n in enumerate(sel.names)}
        uniq, keys = [], set()
        for e in sorted(edges, key=lambda e: order[e["layer"]]):
            k = (e["layer"], e["src"], e["dst"], e["relation"], e["source_paper"], e.get("dst_layer"))
            if k not in keys:
                keys.add(k)
                uniq.append(e)
        nodes = [{**graph._node(cons[lay], n), "depth": d, "layer": lay}
                 for (lay, n), d in sorted(seen.items(), key=lambda x: (order[x[0][0]], x[1], x[0][1]))]
        return {"root": nid, "nodes": nodes, "edges": uniq}
    finally:
        for c in cons.values():
            c.close()


def _path_across(kb, sel: Selection, maps, a: str, b: str, max_depth: int, relation) -> dict:
    """The shortest path from `a` to `b` with mappings as steps between layers.
    The search starts at every layer that holds `a` and ends at the first
    layer reached that holds `b`. Each hop names its `layer`; a hop across a
    mapping also has `from_layer` and `to_layer`."""
    from collections import deque
    cons = _open_all(kb, sel)
    hidden = hidden_kinds(kb)
    try:
        for n in (a, b):
            if not any(graph._node(cons[lay], n)["kind"] not in ("unknown", *hidden) for lay in sel.names):
                raise KBError(f"no node {n!r} in the index")
        starts = [(lay, a) for lay in sel.names if graph._node(cons[lay], a)["kind"] not in ("unknown", *hidden)]
        prev: dict = {s: None for s in starts}
        queue = deque((s, 0) for s in starts)
        goal = None
        while queue:
            (lay, cur), d = queue.popleft()
            if cur == b:
                goal = (lay, cur)
                break
            if d >= max_depth:
                continue
            for edge, other_layer, other, way in _hops_across(cons, maps, lay, cur, relation, "both", hidden):
                if (other_layer, other) not in prev:
                    prev[(other_layer, other)] = ((lay, cur), edge, way)
                    queue.append(((other_layer, other), d + 1))
        if goal is None:
            return {"from": a, "to": b, "found": False, "hops": [], "layer": starts[0][0]}
        hops, cur = [], goal
        while prev[cur] is not None:
            parent, edge, way = prev[cur]
            hop = {"from": parent[1], "to": cur[1], "relation": edge["relation"], "direction": way,
                   "evidence": edge.get("evidence"), "source_paper": edge.get("source_paper"), "layer": edge["layer"]}
            if parent[0] != cur[0]:
                hop.update({"from_layer": parent[0], "to_layer": cur[0]})
            hops.append(hop)
            cur = parent
        hops.reverse()
        walk = [cur]                   # the walk back ended at the start
        for h in hops:
            walk.append((h.get("to_layer") or walk[-1][0], h["to"]))
        nodes = [{**graph._node(cons[lay], n), "layer": lay} for lay, n in walk]
        return {"from": a, "to": b, "found": True, "length": len(hops), "hops": hops, "nodes": nodes, "layer": walk[0][0]}
    finally:
        for c in cons.values():
            c.close()


# Vocabulary views ------------------------------------------------------------------------

def challenges(kb, status=None, about=None, layer=None, ctx_layers=()) -> list[dict]:
    sel = select_layers(kb, layer, ctx_layers)
    if not sel.federated:
        return query.challenges(kb, status=status, about=about)
    out = []
    for order, name in enumerate(sel.names):
        out += [{**r, "layer": name, "_order": order} for r in query.challenges(layer_kb(kb, name), status=status, about=about)]
    out.sort(key=lambda r: (r["status"], -(r["raised_by_count"] or 0), r["slug"], r.pop("_order")))
    return out


def contradictions(kb, about=None, layer=None, ctx_layers=()) -> list[dict]:
    sel = select_layers(kb, layer, ctx_layers)
    if not sel.federated:
        return query.contradictions(kb, about=about)
    out = []
    for order, name in enumerate(sel.names):
        out += [{**r, "layer": name, "_order": order} for r in query.contradictions(layer_kb(kb, name), about=about)]
    out.sort(key=lambda x: (x["src_paper"], x["dst_paper"], x["src_claim"] or "", x.pop("_order")))
    return out


def timeline(kb, slug: str, layer=None, ctx_layers=()) -> list[dict]:
    sel = select_layers(kb, layer, ctx_layers)
    if not sel.federated:
        return query.timeline(kb, slug)
    events, error, found = [], None, False
    for name in sel.names:
        try:
            rows = query.timeline(layer_kb(kb, name), slug)
        except KBError as e:
            error = error or e
            continue
        found = True
        events += [{**e, "layer": name} for e in rows]
    if not found:
        raise error
    return sorted(events, key=lambda e: (e.get("date") or "", e.get("paper_id") or e.get("proposal") or "", e["layer"]))


# Queue ---------------------------------------------------------------------------------

def queue(kb, n: int = 20, user=None, layer=None, ctx_layers=()) -> list[dict]:
    """The reading queue over several layers. A paper that is unread here but
    read, skimmed, or being read in another layer is left out, since the
    person has met it; a paper in two layers is listed once."""
    from .queue import queue_rows
    sel = select_layers(kb, layer, ctx_layers)
    if not sel.federated:
        return queue_rows(kb, kb, personal.for_kb(kb, user))[:n]
    ids = Idents(kb)
    met: set = set()                       # identity keys of papers the person has started, in any layer
    states = {name: state_for(kb, name, user) for name in ids.names}
    for name in ids.names:
        k = layer_kb(kb, name)
        con = index.open_read(k)
        try:
            for r in con.execute("SELECT json FROM nodes WHERE kind = 'paper'"):
                fm = json.loads(r["json"])
                if (states[name].reading_for(fm) or {}).get("status", "unread") != "unread":
                    met |= identity_keys(fm.get("source_ids"))
        finally:
            con.close()
    rows, claimed = [], set()
    for order, name in enumerate(sel.names):
        for r in queue_rows(layer_kb(kb, name), kb, states[name]):
            r["layer"] = name
            if r["in_kb"]:
                keys = ids.keys(name, r["id"])
                if keys & met or keys & claimed:
                    continue
                claimed |= keys
                others = ids.also_in(name, keys)
                if others:
                    r["also_in"] = others
            else:
                ext = _external_keys(r["id"])
                if ext & claimed or ids.known(ext):
                    continue
                claimed |= ext
            r["_order"] = order
            rows.append(r)
    rows.sort(key=lambda r: (r.get("priority") is None, -(r.get("priority") or 0), -r["score"], r["id"], r.pop("_order")))
    return rows[:n]


def _external_keys(ext_id: str) -> frozenset:
    kind, _, value = ext_id.partition(":")
    if kind == "doi":
        return identity_keys({"doi": value})
    if kind == "arxiv":
        return identity_keys({"arxiv": value})
    return frozenset({("ext", ext_id)})


# Marking -------------------------------------------------------------------------------

def locate_paper(kb, paper_id: str, layer=None, ctx_layers=()) -> str:
    """The layer a paper id refers to: the one named, else `local` when it has
    the paper, else the first upstream that does."""
    sel = select_layers(kb, layer, ctx_layers)
    if sel.single is not None and (layer or ctx_layers):
        return sel.single
    for name in sel.names:
        if Store(layer_kb(kb, name)).paper_rel(paper_id) is not None:
            return name
    return LOCAL


def mark(kb, paper_id: str, status: str, priority=None, user=None, layer=None, ctx_layers=()) -> dict:
    """`mark` for a paper of this KB or of an upstream."""
    from .reading import mark as mark_local
    sel = select_layers(kb, layer, ctx_layers)
    if not sel.federated:
        return mark_local(kb, paper_id, status, priority, user=user)
    name = locate_paper(kb, paper_id, layer, ctx_layers)
    if name == LOCAL:
        res = mark_local(kb, paper_id, status, priority, user=user)
        return {**res, "layer": LOCAL}
    return UpstreamState(kb, name, user).mark(paper_id, status, priority)


# SQL -----------------------------------------------------------------------------------

def sql(kb, query_text: str, limit: int = 200, layer=None, ctx_layers=()) -> dict:
    """`sql` with the selected mirrors attached read-only as `up_<name>`.
    The local KB is always `main`."""
    from .upstreams import get_upstream
    sel = select_layers(kb, layer, ctx_layers)
    if not sel.federated:
        return query.sql(kb, query_text, limit=limit)
    attach = []
    for name in sel.names:
        if name == LOCAL:
            continue
        k = layer_kb(kb, name)
        index.ensure(k)
        attach.append((get_upstream(kb, name).alias, k.index_path))
    res = query.sql(kb, query_text, limit=limit, attach=attach)
    res["attached"] = [a for a, _ in attach]
    if sel.warnings:
        res["warnings"] = sel.warnings
    return res


# Papers list (the web UI) ----------------------------------------------------------------

def paper_rows(kb, status, text, user, layer=None, ctx_layers=()) -> tuple[list[dict], Selection]:
    """The rows of the Papers view across layers, in the shape web.papers
    builds them, plus `layer` and `also_in`. A paper in several layers is one
    row, from the first of the selected layers."""
    sel = select_layers(kb, layer, ctx_layers)
    out, claimed = [], set()
    ids = Idents(kb) if sel.federated else None
    for name in sel.names:
        k = layer_kb(kb, name)
        state = state_for(kb, name, user)
        con = index.open_read(k)
        try:
            fms = [json.loads(r[0]) for r in con.execute("SELECT json FROM nodes WHERE kind = 'paper'")]
        finally:
            con.close()
        for fm in fms:
            reading = state.reading_for(fm) or {"status": "unread", "added_at": ""}
            ex = fm.get("extraction") or {}
            keys = identity_keys(fm.get("source_ids"))
            if sel.federated:
                if keys & claimed:
                    continue
                claimed |= keys        # a paper shown from one layer hides its twin even when a filter hides it
            if status and reading.get("status") != status:
                continue
            if text and (ex.get("status") or "pending") != text and not (text == "attention" and ex.get("status") in ("abstract-only", "failed")):
                continue
            row = {"id": fm["paper_id"], "title": fm.get("title"), "authors": fm.get("authors") or [], "year": fm.get("year"),
                   "venue": fm.get("venue") or "", "reading": reading, "concepts": [c["slug"] for c in fm.get("concepts") or []],
                   "extraction": {"status": ex.get("status") or "pending", "source": ex.get("text_source")},
                   "claims": len(fm.get("claims") or []), "delta": (fm.get("delta") or {}).get("headline")}
            if sel.federated:
                row["layer"] = name
                others = ids.also_in(name, keys)
                if others:
                    row["also_in"] = others
            out.append(row)
    return out, sel
