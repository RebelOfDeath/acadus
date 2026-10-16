"""A read-only snapshot of the knowledge graph as the files describe it, and
the pure functions derived from it: concept evidence rows, challenge
lifecycle, counts, and synthesis input hashes."""
from __future__ import annotations

import json

from .util import sha256_text

CONCEPT_RELATIONS = ("introduces", "evaluates", "applies", "critiques", "assumes", "surveys")
CHALLENGE_STANCES = ("raises", "addresses", "partially-addresses", "reframes", "evidences")
PAPER_RELATIONS = ("builds-on", "contradicts", "replicates", "extends", "compares-against")
CLAIM_RELATIONS = ("supports", "contradicts", "refines")
CHALLENGE_STATUSES = ("open", "active", "addressed", "contested", "retired")
HUMAN_STATUSES = ("addressed", "contested", "retired")
ADDRESSING = ("addresses", "partially-addresses")


def paper_date(fm: dict) -> str | None:
    """When the paper entered the knowledge base. A shared KB keeps the date
    as a top-level `added_at`; a personal KB keeps it in the `reading` block."""
    return fm.get("added_at") or (fm.get("reading") or {}).get("added_at")


class Snapshot:
    def __init__(self, store):
        self.store = store
        self.papers: dict[str, dict] = {}
        for rel, fm, _ in store.papers():
            self.papers[fm["paper_id"]] = fm
        self.concepts = {e["slug"]: e for e in store.registry("concept")}
        self.challenges = {e["slug"]: e for e in store.registry("challenge")}
        self._by_concept: dict[str, list[dict]] = {}
        self._by_challenge: dict[str, list[dict]] = {}
        self._claims: dict[str, dict] = {}
        for pid, fm in self.papers.items():
            for c in fm.get("concepts") or []:
                self._by_concept.setdefault(c["slug"], []).append({
                    "paper_id": pid, "year": fm.get("year"), "relation": c["relation"],
                    "evidence": c.get("evidence"), "location": c.get("location"), "date": paper_date(fm),
                })
            for c in fm.get("challenges") or []:
                self._by_challenge.setdefault(c["slug"], []).append({
                    "paper_id": pid, "year": fm.get("year"), "stance": c["stance"],
                    "evidence": c.get("evidence"), "location": c.get("location"), "date": paper_date(fm),
                })
            for claim in fm.get("claims") or []:
                self._claims[claim["id"]] = {**claim, "paper_id": pid}

    def concept_rows(self, slug: str) -> list[dict]:
        return list(self._by_concept.get(slug, []))

    def challenge_rows(self, slug: str) -> list[dict]:
        return list(self._by_challenge.get(slug, []))

    def claim(self, cid: str) -> dict | None:
        return self._claims.get(cid)

    def claims(self) -> dict[str, dict]:
        return self._claims

    def concept_paper_ids(self, slug: str) -> list[str]:
        return sorted({r["paper_id"] for r in self.concept_rows(slug)})

    def children(self, slug: str) -> list[str]:
        return sorted(s for s, e in self.concepts.items() if slug in (e.get("parents") or []))

    def descendants(self, slug: str) -> set[str]:
        out, stack = set(), [slug]
        while stack:
            for child in self.children(stack.pop()):
                if child not in out:
                    out.add(child)
                    stack.append(child)
        return out

    def contradiction_pairs(self, paper_ids: set[str] | None = None) -> list[dict]:
        """Claim pairs joined by `contradicts` claim links, plus paper pairs
        joined by a `contradicts` typed edge with no claim-level pairing yet."""
        out = []
        for pid, fm in self.papers.items():
            for link in fm.get("claim_links") or []:
                if link["relation"] != "contradicts":
                    continue
                other = link["dst"].split("#", 1)[0]
                if paper_ids is not None and pid not in paper_ids and other not in paper_ids:
                    continue
                out.append({"src_paper": pid, "dst_paper": other, "src_claim": link["src"], "dst_claim": link["dst"],
                            "rationale": link.get("rationale"), "date": paper_date(fm)})
            paired = {l["dst"].split("#", 1)[0] for l in fm.get("claim_links") or [] if l["relation"] == "contradicts"}
            for r in fm.get("related_work") or []:
                if r["relation"] != "contradicts" or r["paper_id"] in paired:
                    continue
                if paper_ids is not None and pid not in paper_ids and r["paper_id"] not in paper_ids:
                    continue
                out.append({"src_paper": pid, "dst_paper": r["paper_id"], "src_claim": None, "dst_claim": None,
                            "rationale": r.get("evidence"), "date": paper_date(fm)})
        return sorted(out, key=lambda x: (x["src_paper"], x["dst_paper"], x["src_claim"] or ""))


def concept_derived(snap: Snapshot, slug: str) -> dict:
    rows = snap.concept_rows(slug)
    dates = [r["date"] for r in rows if r.get("date")]
    return {"paper_count": len({r["paper_id"] for r in rows}), "last_touched": max(dates) if dates else None}


def challenge_derived(snap: Snapshot, slug: str, fm: dict | None) -> dict:
    """Counts, dates, and status. `open` and `active` are computed from the
    edge set; the judgment statuses persist once a human approved them."""
    rows = snap.challenge_rows(slug)
    raised = {r["paper_id"] for r in rows if r["stance"] == "raises"}
    addressed = {r["paper_id"] for r in rows if r["stance"] in ADDRESSING}
    raise_dates = [r["date"] for r in rows if r["stance"] == "raises" and r.get("date")]
    all_dates = [r["date"] for r in rows if r.get("date")]
    fm = fm or {}
    human = fm.get("status_set_by") == "human" and fm.get("status") in HUMAN_STATUSES
    set_at = fm.get("status_set_at")
    if set_at:
        all_dates.append(set_at[:10])
    out = {
        "raised_by_count": len(raised),
        "addressed_by_count": len(addressed),
        "first_raised": min(raise_dates) if raise_dates else None,
        "last_movement": max(all_dates) if all_dates else None,
    }
    if human:
        out["status"] = fm["status"]
        out["status_set_by"] = "human"
        out["reopened_candidate"] = bool(
            fm["status"] == "addressed" and set_at
            and any(r["stance"] == "raises" and (r.get("date") or "") > set_at[:10] for r in rows)
        )
    else:
        out["status"] = "active" if addressed else "open"
        out["status_set_by"] = "computed"
        out["reopened_candidate"] = False
    return out


def concept_input_hash(snap: Snapshot, slug: str) -> str:
    """Hash of the paper set and edges a concept synthesis is written from."""
    rows = sorted((r["paper_id"], r["relation"]) for r in snap.concept_rows(slug))
    pids = {p for p, _ in rows}
    contra = sorted((c["src_paper"], c["dst_paper"], c["src_claim"] or "", c["dst_claim"] or "")
                    for c in snap.contradiction_pairs(pids))
    return sha256_text(json.dumps([rows, contra]))


def challenge_input_hash(snap: Snapshot, slug: str) -> str:
    rows = sorted((r["paper_id"], r["stance"]) for r in snap.challenge_rows(slug))
    pids = {p for p, _ in rows}
    contra = sorted((c["src_paper"], c["dst_paper"], c["src_claim"] or "", c["dst_claim"] or "")
                    for c in snap.contradiction_pairs(pids))
    return sha256_text(json.dumps([rows, contra]))
