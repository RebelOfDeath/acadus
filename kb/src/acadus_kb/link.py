"""The link stage.

Citations: each paper with a DOI or arXiv id gets its reference list from
OpenAlex, falling back to Semantic Scholar, cached in
.acadus-kb/cache/refs/<paper_id>.json. References that resolve to a paper
in the knowledge base become `cites`. Offline, or with no external id, the
card's DOI- or arXiv-bearing mentions stand in as a partial reference list
and the paper is marked `citations: partial` so the next online sync retries.

Typed edges: every mention from the card (kept in `mentions`) is resolved
against the knowledge base by DOI, arXiv id, then normalized title; the
resolved ones are `related_work`. This is recomputed for every paper on
every sync, so a newly added paper picks up the mentions older papers made.

Claim edges: only for `contradicts`, `replicates`, and `extends` edges, one
light call per pair, keyed on both claim lists so it reruns only when one
changes."""
from __future__ import annotations

import difflib
import json

from . import metadata
from .ids import normalize_arxiv, normalize_doi
from .llm import BudgetExhausted, legacy_model_candidates, legacy_stage_version, stage_model, stage_version
from .providers import ProviderError
from .records import put_paper
from .util import atomic_write, dump_json, hex_hash, normalize_label, now_utc

CODE_VERSION = "links-1"
CLAIM_PAIR_RELATIONS = ("contradicts", "replicates", "extends")


def refs_path(kb, pid: str):
    return kb.refs_cache / f"{pid}.json"


def load_refs(kb, pid: str) -> dict | None:
    p = refs_path(kb, pid)
    if not p.exists():
        return None
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except ValueError:
        return None


def needs_citations(kb, fm: dict) -> bool:
    ids = fm.get("source_ids") or {}
    if not (ids.get("doi") or ids.get("arxiv")):
        return False
    st = ((fm.get("extraction") or {}).get("stages") or {}).get("links") or {}
    if not st or st.get("citations") != "full":
        return True
    return load_refs(kb, fm["paper_id"]) is None


def fetch_citations(kb, net, fm: dict) -> dict | None:
    ids = fm.get("source_ids") or {}
    refs, cited_by = metadata.openalex_references(net, ids)
    source = "openalex"
    if refs is None:
        refs = metadata.s2_references(net, ids)
        source = "semantic-scholar"
        if refs is not None and cited_by is None:
            s2 = metadata.semantic_scholar(net, ids)
            cited_by = (s2 or {}).get("cited_by_count")
    if refs is None:
        return None
    data = {"paper_id": fm["paper_id"], "fetched_at": now_utc(), "source": source, "status": "full",
            "cited_by_count": cited_by, "refs": refs}
    atomic_write(refs_path(kb, fm["paper_id"]), dump_json(data))
    return data


class PaperResolver:
    """DOI, arXiv id, then normalized title, against the papers in the KB."""

    def __init__(self, papers: dict[str, dict]):
        self.doi, self.arxiv, self.title = {}, {}, {}
        for pid, fm in papers.items():
            ids = fm.get("source_ids") or {}
            if ids.get("doi"):
                self.doi[normalize_doi(ids["doi"])] = pid
            if ids.get("arxiv"):
                self.arxiv[ids["arxiv"]] = pid
            t = normalize_label(fm.get("title") or "")
            if len(t.split()) >= 3:
                self.title[t] = pid
        self._titles = list(self.title)

    def resolve(self, doi=None, arxiv=None, title=None) -> str | None:
        d = normalize_doi(doi) if doi else None
        if d and d.startswith("10.48550/arxiv."):
            arxiv = arxiv or d.split("arxiv.", 1)[1]
        if d and d in self.doi:
            return self.doi[d]
        a = normalize_arxiv(arxiv) if arxiv else None
        if a and a in self.arxiv:
            return self.arxiv[a]
        t = normalize_label(title or "")
        if len(t.split()) >= 3:
            if t in self.title:
                return self.title[t]
            close = difflib.get_close_matches(t, self._titles, n=1, cutoff=0.95)
            if close:
                return self.title[close[0]]
        return None


def _mention_title(m: dict) -> str | None:
    return m.get("title") or None


def recompute_links(kb, fm: dict, resolver: PaperResolver) -> dict:
    """The paper's cites, related_work, and cited_by_count from its cached
    references and its mentions. Pure given the files and the cache."""
    pid = fm["paper_id"]
    refs = load_refs(kb, pid)
    st = ((fm.get("extraction") or {}).get("stages") or {}).get("links") or {}
    cites: set[str] = set()
    if refs is not None:
        for r in refs.get("refs", []):
            hit = resolver.resolve(r.get("doi"), r.get("arxiv"), r.get("title"))
            if hit and hit != pid:
                cites.add(hit)
    elif st.get("citations") == "full":
        cites |= set(fm.get("cites") or [])  # cache lost: keep what the last fetch produced until refetched
    related = []
    seen = set()
    for m in fm.get("mentions") or []:
        hit = resolver.resolve(m.get("doi"), m.get("arxiv"), _mention_title(m) or m.get("citation_text"))
        if not hit or hit == pid:
            continue
        cites.add(hit)
        key = (hit, m["relation"])
        if key in seen:
            continue
        seen.add(key)
        related.append({"paper_id": hit, "relation": m["relation"], "evidence": m["evidence"],
                        "location": m.get("location") or ""})
    related.sort(key=lambda r: (r["paper_id"], r["relation"]))
    has_ids = bool((fm.get("source_ids") or {}).get("doi") or (fm.get("source_ids") or {}).get("arxiv"))
    status = "full" if refs is not None else ("partial" if (has_ids or fm.get("mentions")) else "none")
    return {"cites": sorted(cites), "related_work": [{k: v for k, v in r.items() if v != ""} for r in related],
            "cited_by_count_external": (refs or {}).get("cited_by_count", fm.get("cited_by_count_external")),
            "citations": status}


def _claims_pack(fm: dict) -> list[dict]:
    return [{"id": c["id"], "kind": c["kind"], "strength": c["strength"], "text": c["text"], "evidence": c["evidence"]}
            for c in fm.get("claims") or [] if not c.get("superseded")]


def pair_key(kb, src: dict, dst: dict, relation: str, version: str | None = None) -> str:
    return hex_hash(version or stage_version(kb, "claim_links"), relation, json.dumps(_claims_pack(src)),
                    json.dumps(_claims_pack(dst)), n=12)


def pair_keys(kb, src: dict, dst: dict, relation: str) -> set[str]:
    """The keys under which an unchanged pair counts as already paired: the
    current one, and the ones earlier releases wrote with the model id in the
    hash, so a model change does not pair every claim again."""
    keys = {pair_key(kb, src, dst, relation)}
    for model in legacy_model_candidates(kb, "claim_links"):
        keys.add(pair_key(kb, src, dst, relation, legacy_stage_version(kb, "claim_links", model)))
    return keys


def pair_claims(ctx, src: dict, dst: dict, edge: dict) -> list[dict] | None:
    src_claims, dst_claims = _claims_pack(src), _claims_pack(dst)
    if not src_claims or not dst_claims:
        return []
    pack = {"relation": edge["relation"], "quote": edge.get("evidence"), "location": edge.get("location"),
            "first_paper": {"paper_id": src["paper_id"], "title": src.get("title"), "claims": src_claims},
            "second_paper": {"paper_id": dst["paper_id"], "title": dst.get("title"), "claims": dst_claims}}
    try:
        out = ctx.runner.call("claim_links", json.dumps(pack, ensure_ascii=False, indent=1),
                              f"Pair the claims for: {src['paper_id']} {edge['relation']} {dst['paper_id']}. The fact pack follows.",
                              label=f"claim_links:{src['paper_id']}->{dst['paper_id']}")
    except (ProviderError, BudgetExhausted) as e:
        ctx.log.event("claim-links-failed", src=src["paper_id"], dst=dst["paper_id"], error=str(e)[:300])
        return None
    ok_src = {c["id"] for c in src_claims}
    ok_dst = {c["id"] for c in dst_claims}
    links = []
    for link in out.get("links") or []:
        if link["src"] in ok_src and link["dst"] in ok_dst:
            links.append({"src": link["src"], "dst": link["dst"], "relation": link["relation"],
                          "rationale": link.get("rationale") or ""})
        else:
            ctx.log.rejected({"paper_id": src["paper_id"], "item": "claim_link", "key": f"{link['src']}->{link['dst']}",
                              "reason": "claim id not in the fact pack"})
    return links


def stage_link(ctx, only=None) -> dict:
    kb, store = ctx.kb, ctx.store
    out = {"fetched": 0, "fetch_failed": 0, "partial": 0, "papers_updated": 0, "typed_edges": 0, "claim_pairs_called": 0}
    papers = {fm["paper_id"]: fm for _, fm, _ in store.papers()}
    online = not ctx.net.offline
    if online:
        for pid, fm in papers.items():
            if (only is None or pid in only) and needs_citations(kb, fm):
                try:
                    ok = fetch_citations(kb, ctx.net, fm) is not None
                except Exception as e:  # one malformed response must not end the sync
                    ctx.log.event("citations-failed", paper_id=pid, error=f"{type(e).__name__}: {e}"[:300])
                    ok = False
                out["fetched" if ok else "fetch_failed"] += 1
    resolver = PaperResolver(papers)
    labels = ctx.labels()
    for pid in sorted(papers):
        fm = papers[pid]
        if fm.get("human_reviewed"):
            continue
        links = recompute_links(kb, fm, resolver)
        status = links.pop("citations")
        stages = fm.setdefault("extraction", {}).setdefault("stages", {})
        old_stage = stages.get("links") or {}
        new = {**fm, **links}
        changed = any(fm.get(k) != new.get(k) for k in links)
        if changed or old_stage.get("citations") != status or old_stage.get("version") != CODE_VERSION:
            stages["links"] = {**{k: v for k, v in old_stage.items() if k not in ("version", "at", "citations")},
                               "version": CODE_VERSION, "at": now_utc(), "citations": status}
            new["extraction"] = fm["extraction"]
            if put_paper(store, new, labels):
                out["papers_updated"] += 1
            papers[pid] = new
        if status == "partial":
            out["partial"] += 1
        out["typed_edges"] += len(links["related_work"])

    # Claim-to-claim edges, bounded by the number of typed edges of three kinds.
    for pid in sorted(papers):
        fm = papers[pid]
        if fm.get("human_reviewed"):
            continue
        stages = fm["extraction"].setdefault("stages", {})
        record = dict(stages.get("claimlinks") or {})
        pairs = dict(record.get("pairs") or {})
        targets = {r["paper_id"]: r for r in fm.get("related_work") or [] if r["relation"] in CLAIM_PAIR_RELATIONS}
        links = [l for l in fm.get("claim_links") or [] if l["dst"].split("#", 1)[0] in targets]
        dirty = links != (fm.get("claim_links") or [])
        for dst_pid, edge in sorted(targets.items()):
            dst = papers.get(dst_pid)
            if dst is None:
                continue
            key = pair_key(kb, fm, dst, edge["relation"])
            have = pairs.get(dst_pid)
            if have and (have == key or have in pair_keys(kb, fm, dst, edge["relation"])):
                continue
            result = pair_claims(ctx, fm, dst, edge)
            out["claim_pairs_called"] += 1
            if result is None:
                continue
            links = [l for l in links if l["dst"].split("#", 1)[0] != dst_pid] + result
            pairs[dst_pid] = key
            dirty = True
        for gone in [d for d in pairs if d not in targets]:
            pairs.pop(gone)
            dirty = True
        if dirty:
            fm["claim_links"] = sorted(links, key=lambda l: (l["src"], l["dst"], l["relation"]))
            if pairs:
                stages["claimlinks"] = {"version": stage_version(kb, "claim_links"),
                                        "model": stage_model(kb, "claim_links")[0], "at": now_utc(), "pairs": pairs}
            else:
                stages.pop("claimlinks", None)
            put_paper(store, fm, labels)
    ctx.commit("link")
    return out
