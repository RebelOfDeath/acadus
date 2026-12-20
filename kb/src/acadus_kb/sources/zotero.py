"""The `zotero` source: the local Zotero SQLite database (read-only) or the
web API. Collections map to tags. The web-API mode ports sync.py's
library-version watermark; local mode keeps a dateModified watermark. Both
live in registry/sources.json so they survive a lost .acadus-kb/.

acadus-kb never writes to Zotero."""
from __future__ import annotations

import os
import re
import sqlite3
import tempfile
from pathlib import Path

from ..ids import normalize_arxiv, normalize_doi
from ..util import dedupe
from . import Candidate

SKIP_TYPES = {"attachment", "note", "annotation"}
STATE_REL = "registry/sources.json"


def _year(date: str | None) -> int | None:
    m = re.search(r"(\d{4})", date or "")
    return int(m.group(1)) if m else None


def _arxiv_from(fields: dict) -> str | None:
    for key in ("extra", "url", "archiveID", "DOI"):
        v = fields.get(key) or ""
        m = re.search(r"arxiv[:\s./]*(?:abs/|pdf/)?(\d{4}\.\d{4,5})", v, re.IGNORECASE)
        if m:
            return normalize_arxiv(m.group(1))
    return None


def _candidate(key: str, fields: dict, creators: list[str], tags: list[str], pdf: Path | None,
               fulltext: str | None) -> Candidate:
    doi = normalize_doi(fields.get("DOI"))
    arx = _arxiv_from(fields)
    if doi and doi.startswith("10.48550/arxiv."):
        doi = None
    return Candidate(
        source="zotero", origin=f"zotero:{key}", title=fields.get("title") or None, authors=dedupe(creators),
        year=_year(fields.get("date")),
        venue=fields.get("publicationTitle") or fields.get("proceedingsTitle") or fields.get("bookTitle") or None,
        abstract=fields.get("abstractNote") or None, url=fields.get("url") or None,
        source_ids={k: v for k, v in {"zotero": key, "doi": doi, "arxiv": arx}.items() if v},
        pdf_path=pdf, fulltext=fulltext, tags=sorted(set(tags)),
    )


def _in_collections(wanted: list[str], item_collections: list[tuple[str, str]]) -> bool:
    if not wanted:
        return True
    return any(k in wanted or name in wanted for k, name in item_collections)


# Local SQLite ------------------------------------------------------------------

def local_db_path(config) -> Path:
    return Path(os.path.expanduser(config.get("sources.zotero.data_dir") or "~/Zotero")) / "zotero.sqlite"


def discover_local(kb, store, state: dict) -> tuple[list[Candidate], dict]:
    cfg = kb.config
    data_dir = Path(os.path.expanduser(cfg.get("sources.zotero.data_dir") or "~/Zotero"))
    db = data_dir / "zotero.sqlite"
    if not db.exists():
        raise FileNotFoundError(f"Zotero database not found at {db}; set [sources.zotero] data_dir")
    con = sqlite3.connect(f"file:{db}?mode=ro&immutable=1", uri=True)
    con.row_factory = sqlite3.Row
    try:
        library = cfg.get("sources.zotero.library") or "user"
        if library.startswith("group:"):
            row = con.execute("SELECT libraryID FROM groups WHERE groupID = ?", (int(library.split(":", 1)[1]),)).fetchone()
        else:
            row = con.execute("SELECT libraryID FROM libraries WHERE type = 'user'").fetchone()
        if row is None:
            raise ValueError(f"Zotero library {library!r} not found in {db}")
        lib_id = row[0]
        watermark = state.get("local_watermark") or ""
        items = con.execute(
            """SELECT i.itemID, i.key, i.dateModified, t.typeName FROM items i
               JOIN itemTypes t ON t.itemTypeID = i.itemTypeID
               WHERE i.libraryID = ? AND i.itemID NOT IN (SELECT itemID FROM deletedItems)
                 AND i.dateModified > ? ORDER BY i.dateModified""",
            (lib_id, watermark),
        ).fetchall()
        wanted = cfg.get("sources.zotero.collections") or []
        out, newest = [], watermark
        for it in items:
            if it["typeName"] in SKIP_TYPES:
                continue
            newest = max(newest, it["dateModified"])
            fields = {r[0]: r[1] for r in con.execute(
                """SELECT f.fieldName, v.value FROM itemData d JOIN fields f ON f.fieldID = d.fieldID
                   JOIN itemDataValues v ON v.valueID = d.valueID WHERE d.itemID = ?""", (it["itemID"],))}
            creators = []
            for c in con.execute(
                """SELECT c.firstName, c.lastName FROM itemCreators ic JOIN creators c ON c.creatorID = ic.creatorID
                   WHERE ic.itemID = ? ORDER BY ic.orderIndex""", (it["itemID"],)):
                creators.append(" ".join(p for p in (c[0], c[1]) if p).strip())
            colls = [(r[0], r[1]) for r in con.execute(
                """SELECT c.key, c.collectionName FROM collectionItems ci JOIN collections c
                   ON c.collectionID = ci.collectionID WHERE ci.itemID = ?""", (it["itemID"],))]
            if not _in_collections(wanted, colls):
                continue
            tags = [r[0] for r in con.execute(
                "SELECT t.name FROM itemTags it JOIN tags t ON t.tagID = it.tagID WHERE it.itemID = ?", (it["itemID"],))]
            pdf, fulltext = None, None
            for a in con.execute(
                """SELECT i.key, a.path, a.contentType FROM itemAttachments a JOIN items i ON i.itemID = a.itemID
                   WHERE a.parentItemID = ? AND a.contentType = 'application/pdf'""", (it["itemID"],)):
                path = a["path"] or ""
                if path.startswith("storage:"):
                    p = data_dir / "storage" / a["key"] / path.split(":", 1)[1]
                else:
                    p = Path(path) if path else None
                if p and p.exists() and pdf is None:
                    pdf = p
                    cache = data_dir / "storage" / a["key"] / ".zotero-ft-cache"
                    if cache.exists():
                        fulltext = cache.read_text(encoding="utf-8", errors="replace")
            out.append(_candidate(it["key"], fields, creators, [n for _, n in colls] + tags, pdf, fulltext))
        return out, {**state, "local_watermark": newest}
    finally:
        con.close()


# Web API -------------------------------------------------------------------------

class ZoteroAPI:
    def __init__(self, kb, net):
        cfg = kb.config
        key = os.environ.get(cfg.get("sources.zotero.api_key_env") or "ZOTERO_API_KEY", "")
        library = cfg.get("sources.zotero.library") or "user"
        if library.startswith("group:"):
            self.base = f"https://api.zotero.org/groups/{library.split(':', 1)[1]}"
        else:
            uid = cfg.get("sources.zotero.user_id") or os.environ.get("ZOTERO_USER_ID", "")
            if not uid:
                raise ValueError("[sources.zotero] user_id (or ZOTERO_USER_ID) is required for the web API with library = \"user\"")
            self.base = f"https://api.zotero.org/users/{uid}"
        if not key:
            raise ValueError("Zotero web API mode needs an API key in $ZOTERO_API_KEY")
        self.headers = {"Zotero-API-Key": key, "Zotero-API-Version": "3"}
        self.net = net

    def _get(self, url, params=None, headers=None):
        return self.net.request(url, params=params, headers={**self.headers, **(headers or {})})

    def paginated(self, path: str, params: dict) -> list:
        results, url, params = [], f"{self.base}{path}", dict(params, limit=100, start=0)
        while url:
            resp = self._get(url, params)
            if resp is None or resp.status_code != 200:
                break
            results.extend(resp.json())
            url = resp.links.get("next", {}).get("url")
            params = None
        return results

    def items_since(self, version: int) -> tuple[list | None, int]:
        resp = self._get(f"{self.base}/items", {"since": version, "format": "json", "limit": 100},
                         {"If-Modified-Since-Version": str(version)})
        if resp is None:
            return None, version
        if resp.status_code == 304:
            return [], version
        resp.raise_for_status()
        items = list(resp.json())
        last = int(resp.headers.get("Last-Modified-Version", version))
        url = resp.links.get("next", {}).get("url")
        while url:
            r = self._get(url)
            if r is None or r.status_code != 200:
                break
            items.extend(r.json())
            last = max(last, int(r.headers.get("Last-Modified-Version", last)))
            url = r.links.get("next", {}).get("url")
        return items, last

    def fulltext(self, key: str) -> str | None:
        resp = self._get(f"{self.base}/items/{key}/fulltext")
        if resp is None or resp.status_code != 200:
            return None
        data = resp.json()
        indexed, total = data.get("indexedPages"), data.get("totalPages")
        return data.get("content") if data.get("content") and (total is None or indexed == total) else None

    def file(self, key: str) -> bytes | None:
        resp = self._get(f"{self.base}/items/{key}/file")
        return resp.content if resp is not None and resp.status_code == 200 and resp.content[:5] == b"%PDF-" else None


def discover_api(kb, net, state: dict) -> tuple[list[Candidate], dict]:
    api = ZoteroAPI(kb, net)
    since = int(state.get("library_version") or 0)
    items, last = api.items_since(since)
    if items is None:
        return [], state
    collections = {c["key"]: c["data"]["name"] for c in api.paginated("/collections", {})}
    wanted = kb.config.get("sources.zotero.collections") or []
    regular = [i for i in items if i["data"].get("itemType") not in SKIP_TYPES and "parentItem" not in i["data"]]
    attachments: dict[str, list] = {}
    for a in items:
        if a["data"].get("itemType") == "attachment" and a["data"].get("parentItem"):
            attachments.setdefault(a["data"]["parentItem"], []).append(a)
    out = []
    tmpdir = Path(tempfile.mkdtemp(prefix="acadus-zotero-"))
    for item in regular:
        data = item["data"]
        colls = [(k, collections.get(k, k)) for k in data.get("collections", [])]
        if not _in_collections(wanted, colls):
            continue
        creators = []
        for c in data.get("creators", []):
            creators.append(f"{c.get('firstName', '')} {c['lastName']}".strip() if "lastName" in c else c.get("name", ""))
        pdf, fulltext = None, None
        for att in attachments.get(item["key"], []) or api.paginated(f"/items/{item['key']}/children", {"format": "json"}):
            if att["data"].get("contentType") != "application/pdf":
                continue
            fulltext = fulltext or api.fulltext(att["key"])
            blob = api.file(att["key"])
            if blob:
                pdf = tmpdir / f"{att['key']}.pdf"
                pdf.write_bytes(blob)
                break
        out.append(_candidate(item["key"], data, [c for c in creators if c],
                              [n for _, n in colls] + [t["tag"] for t in data.get("tags", [])], pdf, fulltext))
    new_state = {**state} if wanted else {**state, "library_version": last}
    return out, new_state


def discover(kb, store, net) -> tuple[list[Candidate], dict]:
    sources = store.read_json(STATE_REL, {}) or {}
    state = sources.get("zotero", {})
    scope = sorted(kb.config.get("sources.zotero.collections") or [])
    if state.get("collections", scope) != scope:
        # The watermark covers only the collections it was recorded for; a
        # newly configured collection's older items need a full scan, and
        # dedupe keeps papers already in the knowledge base from returning.
        state = {}
    if (kb.config.get("sources.zotero.mode") or "local") == "api":
        cands, new_state = discover_api(kb, net, state)
    else:
        cands, new_state = discover_local(kb, store, state)
    return cands, {**sources, "zotero": {**new_state, "collections": scope}}
