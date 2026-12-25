"""Bibliographic metadata and reference lists from Crossref, OpenAlex, arXiv,
Semantic Scholar, and Unpaywall. Each function returns a normalized dict or
None; none of them raises on network trouble."""
from __future__ import annotations

import html
import re
import xml.etree.ElementTree as ET

from .ids import normalize_arxiv, normalize_doi
from .net import Net

OPENALEX = "https://api.openalex.org"
S2 = "https://api.semanticscholar.org/graph/v1"
ATOM = "{http://www.w3.org/2005/Atom}"
ARXIV_NS = "{http://arxiv.org/schemas/atom}"


def _strip_tags(text: str | None) -> str | None:
    if not text:
        return None
    text = re.sub(r"<[^>]+>", " ", text)
    text = html.unescape(re.sub(r"\s+", " ", text)).strip()
    text = re.sub(r"^abstract[:.\s]+", "", text, flags=re.IGNORECASE)
    return text or None


def _openalex_abstract(inv: dict | None) -> str | None:
    if not inv:
        return None
    positions = [(pos, word) for word, poss in inv.items() for pos in poss]
    return " ".join(w for _, w in sorted(positions)) or None


def empty() -> dict:
    return {"title": None, "authors": [], "year": None, "venue": None, "abstract": None, "url": None,
            "source_ids": {}, "cited_by_count": None, "pdf_url": None}


def merge(base: dict, extra: dict | None) -> dict:
    """Fills the gaps in base from extra, never overwriting a present value."""
    if not extra:
        return base
    out = dict(base)
    for k, v in extra.items():
        if k == "source_ids":
            out["source_ids"] = {**(v or {}), **(base.get("source_ids") or {})}
        elif not out.get(k) and v:
            out[k] = v
    return out


def crossref_record(m: dict, doi: str | None = None) -> dict:
    """The normalized record for one Crossref work (the `message` of a
    `works/<doi>` answer, or an item of a `works?query` answer)."""
    doi = doi or m.get("DOI")
    authors = []
    for a in m.get("author", []):
        name = " ".join(p for p in (a.get("given"), a.get("family")) if p) or a.get("name")
        if name:
            authors.append(name)
    year = None
    for key in ("issued", "published-print", "published-online", "created"):
        parts = (m.get(key) or {}).get("date-parts") or [[None]]
        if parts and parts[0] and parts[0][0]:
            year = int(parts[0][0])
            break
    out = empty()
    out.update({
        "title": _strip_tags((m.get("title") or [None])[0]),
        "authors": authors, "year": year,
        "venue": (m.get("container-title") or [None])[0] or None,
        "abstract": _strip_tags(m.get("abstract")),
        "url": f"https://doi.org/{doi}" if doi else None,
        "source_ids": {"doi": normalize_doi(doi)} if normalize_doi(doi) else {},
    })
    return out


def crossref(net: Net, doi: str) -> dict | None:
    data = net.get_json(f"https://api.crossref.org/works/{doi}")
    if not data or "message" not in data:
        return None
    return crossref_record(data["message"], doi)


def _openalex_work(w: dict) -> dict:
    out = empty()
    ids = w.get("ids") or {}
    source_ids = {"openalex": (w.get("id") or "").rsplit("/", 1)[-1]}
    if ids.get("doi") or w.get("doi"):
        doi = normalize_doi(ids.get("doi") or w.get("doi"))
        if doi and doi.startswith("10.48550/arxiv."):
            source_ids["arxiv"] = normalize_arxiv(doi.split("arxiv.", 1)[1])
        elif doi:
            source_ids["doi"] = doi
    loc = w.get("primary_location") or {}
    best = w.get("best_oa_location") or {}
    out.update({
        "title": w.get("display_name") or w.get("title"),
        "authors": [a["author"]["display_name"] for a in w.get("authorships", []) if a.get("author", {}).get("display_name")],
        "year": w.get("publication_year"),
        "venue": ((loc.get("source") or {}).get("display_name")),
        "abstract": _openalex_abstract(w.get("abstract_inverted_index")),
        "url": loc.get("landing_page_url"),
        "source_ids": {k: v for k, v in source_ids.items() if v},
        "cited_by_count": w.get("cited_by_count"),
        "pdf_url": best.get("pdf_url"),
        "referenced_works": [r.rsplit("/", 1)[-1] for r in w.get("referenced_works") or []],
    })
    return out


def openalex(net: Net, source_ids: dict) -> dict | None:
    params = {"mailto": net.email} if net.email else None
    key = None
    if source_ids.get("openalex"):
        key = source_ids["openalex"]
    elif source_ids.get("doi"):
        key = f"doi:{source_ids['doi']}"
    elif source_ids.get("arxiv"):
        key = f"doi:10.48550/arXiv.{source_ids['arxiv']}"
    if not key:
        return None
    w = net.get_json(f"{OPENALEX}/works/{key}", params=params)
    return _openalex_work(w) if w and w.get("id") else None


def openalex_batch(net: Net, openalex_ids: list[str]) -> list[dict] | None:
    """Resolves referenced_works ids to titles, DOIs, and years, 50 per call.
    None when a call fails, so a partial list never passes for the whole one."""
    out = []
    for i in range(0, len(openalex_ids), 50):
        chunk = openalex_ids[i:i + 50]
        params = {"filter": "openalex_id:" + "|".join(chunk), "per-page": 50,
                  "select": "id,doi,display_name,publication_year,ids"}
        if net.email:
            params["mailto"] = net.email
        data = net.get_json(f"{OPENALEX}/works", params=params)
        if data is None:
            return None
        for w in data.get("results") or []:
            out.append(_openalex_work(w))
    return out


def arxiv(net: Net, arxiv_id: str) -> dict | None:
    text = net.get_text("https://export.arxiv.org/api/query", params={"id_list": arxiv_id, "max_results": 1})
    if not text:
        return None
    try:
        root = ET.fromstring(text)
    except ET.ParseError:
        return None
    entry = root.find(f"{ATOM}entry")
    if entry is None or entry.find(f"{ATOM}title") is None:
        return None
    title = re.sub(r"\s+", " ", entry.findtext(f"{ATOM}title") or "").strip()
    if not title or title.lower() == "error":
        return None
    published = entry.findtext(f"{ATOM}published") or ""
    doi = entry.findtext(f"{ARXIV_NS}doi")
    out = empty()
    out.update({
        "title": title,
        "authors": [a.findtext(f"{ATOM}name").strip() for a in entry.findall(f"{ATOM}author") if a.findtext(f"{ATOM}name")],
        "year": int(published[:4]) if published[:4].isdigit() else None,
        "venue": entry.findtext(f"{ARXIV_NS}journal_ref") or "arXiv",
        "abstract": re.sub(r"\s+", " ", entry.findtext(f"{ATOM}summary") or "").strip() or None,
        "url": f"https://arxiv.org/abs/{arxiv_id}",
        "source_ids": {k: v for k, v in {"arxiv": arxiv_id, "doi": normalize_doi(doi)}.items() if v},
        "pdf_url": f"https://arxiv.org/pdf/{arxiv_id}",
    })
    return out


def _s2_key(source_ids: dict) -> str | None:
    if source_ids.get("s2"):
        return source_ids["s2"]
    if source_ids.get("doi"):
        return f"DOI:{source_ids['doi']}"
    if source_ids.get("arxiv"):
        return f"ARXIV:{source_ids['arxiv']}"
    return None


def _s2_ids(ext: dict | None, paper_id: str | None) -> dict:
    ext = ext or {}
    ids = {"s2": paper_id, "doi": normalize_doi(ext.get("DOI")), "arxiv": normalize_arxiv(ext.get("ArXiv"))}
    return {k: v for k, v in ids.items() if v}


def semantic_scholar(net: Net, source_ids: dict) -> dict | None:
    key = _s2_key(source_ids)
    if not key:
        return None
    data = net.get_json(f"{S2}/paper/{key}", params={
        "fields": "title,authors,year,venue,abstract,externalIds,citationCount,openAccessPdf,url"})
    if not data or not data.get("title"):
        return None
    out = empty()
    out.update({
        "title": data.get("title"), "authors": [a["name"] for a in data.get("authors", []) if a.get("name")],
        "year": data.get("year"), "venue": data.get("venue") or None, "abstract": data.get("abstract"),
        "url": data.get("url"), "source_ids": _s2_ids(data.get("externalIds"), data.get("paperId")),
        "cited_by_count": data.get("citationCount"),
        "pdf_url": (data.get("openAccessPdf") or {}).get("url"),
    })
    return out


def s2_references(net: Net, source_ids: dict) -> list[dict] | None:
    key = _s2_key(source_ids)
    if not key:
        return None
    data = net.get_json(f"{S2}/paper/{key}/references", params={"fields": "title,year,externalIds", "limit": 1000})
    if not isinstance(data, dict) or not isinstance(data.get("data"), list):
        return None  # S2 answers {"data": null} for papers it has no references for
    refs = []
    for item in data["data"]:
        p = item.get("citedPaper") or {}
        if not p.get("title"):
            continue
        ids = _s2_ids(p.get("externalIds"), p.get("paperId"))
        refs.append({"doi": ids.get("doi"), "arxiv": ids.get("arxiv"), "title": p.get("title"), "year": p.get("year"),
                     "openalex": None, "s2": ids.get("s2")})
    return refs


def openalex_references(net: Net, source_ids: dict) -> tuple[list[dict] | None, int | None]:
    work = openalex(net, source_ids)
    if work is None:
        return None, None
    ids = work.get("referenced_works") or []
    works = openalex_batch(net, ids)
    if works is None:
        return None, work.get("cited_by_count")
    refs = []
    for w in works:
        sid = w["source_ids"]
        refs.append({"doi": sid.get("doi"), "arxiv": sid.get("arxiv"), "title": w.get("title"), "year": w.get("year"),
                     "openalex": sid.get("openalex"), "s2": None})
    return refs, work.get("cited_by_count")


def unpaywall_pdf(net: Net, doi: str) -> str | None:
    if not net.email:
        return None
    data = net.get_json(f"https://api.unpaywall.org/v2/{doi}", params={"email": net.email})
    if not data:
        return None
    for loc in [data.get("best_oa_location")] + list(data.get("oa_locations") or []):
        if loc and loc.get("url_for_pdf"):
            return loc["url_for_pdf"]
    return None


IDENTITY_TITLE = 0.90
"""Minimum normalized title similarity for an enrichment record to count as
the same paper as the authoritative one."""


def same_identity(title: str | None, year, other: dict) -> tuple[bool, str]:
    """Whether `other` (a metadata record) describes the paper with this
    title and year: normalized title similarity of at least IDENTITY_TITLE
    (the dedupe scorer's normalization), and years within one when both are
    known. Returns (matches, reason)."""
    from .dedupe import title_ratio
    from .util import normalize_label
    a, b = normalize_label(title or ""), normalize_label(other.get("title") or "")
    if not a or not b:
        return False, "a title is missing"
    ratio = 1.0 if a == b else title_ratio(a, b)
    if ratio < IDENTITY_TITLE:
        return False, f"title {other.get('title')!r} is {round(ratio * 100)}% similar to {title!r}"
    oy = other.get("year")
    if year and oy and abs(int(year) - int(oy)) > 1:
        return False, f"year {oy} is more than one year from {year}"
    return True, ""


def _confirms(rec: dict, requested: dict) -> bool:
    """A record names the DOI or arXiv id that was asked for."""
    ids = rec.get("source_ids") or {}
    return any(requested.get(k) and ids.get(k) == requested[k] for k in ("doi", "arxiv"))


def lookup(net: Net, source_ids: dict, title: str | None = None, year=None, authors: list | None = None) -> dict:
    """Best-effort metadata for a record. The primary source is authoritative
    for title and authors: the caller's own `title` (a PDF or Zotero record),
    else Crossref for a DOI, else arXiv for an arXiv id. OpenAlex and
    Semantic Scholar then fill the gaps, but a record joins only when its
    title matches the authoritative one (`same_identity`); otherwise its ids
    and fields are dropped and a line goes into the result's `warnings`.
    When a DOI or arXiv id was asked for and no authority could be found,
    an enrichment record counts only if it names that id."""
    warnings: list[str] = []
    requested = {k: source_ids.get(k) for k in ("doi", "arxiv") if source_ids.get(k)}
    if requested.get("doi", "").startswith("10.48550/"):
        requested.pop("doi")
    meta = empty()
    authority: dict | None = None
    if title:
        authority = {"title": title, "year": year}
        meta.update({"title": title, "year": year, "authors": list(authors or [])})

    def join(name: str, rec: dict | None) -> None:
        nonlocal meta, authority
        if not rec:
            return
        if authority is None:
            if requested and not _confirms(rec, requested) and name not in ("crossref", "arxiv"):
                warnings.append(f"{name} metadata dropped: it does not name {_fmt(requested)}, "
                                "so its identity cannot be checked")
                return
            authority = rec
            meta = merge(meta, rec)
            return
        ok, why = same_identity(authority.get("title"), authority.get("year"), rec)
        if not ok:
            warnings.append(f"{name} metadata dropped ({why}); its ids {_fmt(rec.get('source_ids'))} were not used")
            return
        meta = merge(meta, rec)

    if source_ids.get("doi") and not source_ids["doi"].startswith("10.48550/"):
        join("crossref", crossref(net, source_ids["doi"]))
    if source_ids.get("arxiv"):
        join("arxiv", arxiv(net, source_ids["arxiv"]))

    def ids_now() -> dict:
        return {**source_ids, **meta["source_ids"]}

    if not meta.get("abstract") or not meta.get("title") or not meta["source_ids"].get("openalex"):
        join("openalex", openalex(net, ids_now()))
    if not meta.get("abstract") or not meta.get("title"):
        join("semantic-scholar", semantic_scholar(net, ids_now()))
    meta["source_ids"] = {**meta.get("source_ids", {}), **{k: v for k, v in source_ids.items() if v}}
    meta.pop("referenced_works", None)
    meta["warnings"] = warnings
    return meta


def _fmt(ids: dict | None) -> str:
    return ", ".join(f"{k}={v}" for k, v in (ids or {}).items()) or "none"


def page_meta(net: Net, url: str) -> dict:
    """Metadata from a landing page's Highwire/Dublin Core meta tags."""
    text = net.get_text(url)
    meta = empty()
    if not text:
        return meta

    def tags(name: str) -> list[str]:
        pat = rf'<meta[^>]+(?:name|property)=["\']{re.escape(name)}["\'][^>]*content=["\']([^"\']+)["\']'
        pat2 = rf'<meta[^>]+content=["\']([^"\']+)["\'][^>]*(?:name|property)=["\']{re.escape(name)}["\']'
        return [html.unescape(m) for m in re.findall(pat, text, re.IGNORECASE) + re.findall(pat2, text, re.IGNORECASE)]

    doi = next((normalize_doi(v) for v in tags("citation_doi") + tags("dc.identifier") if normalize_doi(v)), None)
    arx = next((normalize_arxiv(v) for v in tags("citation_arxiv_id") if normalize_arxiv(v)), None)
    title = (tags("citation_title") or tags("og:title") or tags("dc.title") or [None])[0]
    date = (tags("citation_publication_date") or tags("citation_date") or tags("dc.date") or [""])[0]
    meta.update({
        "title": title, "authors": tags("citation_author"),
        "year": int(date[:4]) if date[:4].isdigit() else None,
        "venue": (tags("citation_journal_title") or tags("citation_conference_title") or [None])[0],
        "abstract": (tags("citation_abstract") or tags("description") or [None])[0],
        "url": url, "pdf_url": (tags("citation_pdf_url") or [None])[0],
        "source_ids": {k: v for k, v in {"doi": doi, "arxiv": arx, "url": url}.items() if v},
    })
    return meta
