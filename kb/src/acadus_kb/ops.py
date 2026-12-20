"""Record-level operations shared by the pipeline and approved proposals:
merging duplicate papers and renaming a paper whose metadata firmed up."""
from __future__ import annotations

from .personal import backend_for, merge_reading
from .records import put_paper
from .render import Labels


def _rewrite_paper_refs(store, old: str, new: str | None, labels: Labels, claim_map: dict[str, str] | None = None) -> list[str]:
    touched = []
    for rel, fm, _ in list(store.papers()):
        pid = fm["paper_id"]
        if pid == old:
            continue
        changed = False
        rw = []
        for r in fm.get("related_work") or []:
            if r["paper_id"] == old:
                changed = True
                if new is None or new == pid or any(x["paper_id"] == new and x["relation"] == r["relation"] for x in rw):
                    continue
                r = {**r, "paper_id": new}
            rw.append(r)
        cites = []
        for c in fm.get("cites") or []:
            if c == old:
                changed = True
                c = new
            if c and c != pid and c not in cites:
                cites.append(c)
        links = []
        for link in fm.get("claim_links") or []:
            if link["dst"].split("#", 1)[0] == old:
                changed = True
                mapped = (claim_map or {}).get(link["dst"])
                if not mapped:
                    continue
                link = {**link, "dst": mapped}
            links.append(link)
        if changed:
            fm["related_work"], fm["cites"], fm["claim_links"] = rw, sorted(cites), links
            put_paper(store, fm, labels)
            touched.append(pid)
    pending = store.pending()
    for kind in ("concepts", "challenges"):
        for entry in pending[kind].values():
            for p in entry.get("papers", []):
                if p["paper_id"] == old and new:
                    p["paper_id"] = new
            if new:
                seen, uniq = set(), []
                for p in entry.get("papers", []):
                    if p["paper_id"] not in seen:
                        seen.add(p["paper_id"])
                        uniq.append(p)
                entry["papers"] = uniq
            else:
                entry["papers"] = [p for p in entry.get("papers", []) if p["paper_id"] != old]
    store.save_pending(pending)
    from .proposals import OPEN
    for prel in store.list(OPEN, ".json"):
        data = store.read_json(prel)
        dirty = False
        for item in data.get("evidence") or []:
            if item.get("paper_id") == old:
                item["paper_id"] = new or item["paper_id"]
                dirty = True
        if dirty:
            store.write_json(prel, data)
    return touched


def merge_papers(store, keep: str, drop: str, labels: Labels) -> dict:
    krel, drel = store.paper_rel(keep), store.paper_rel(drop)
    kfm, _ = store.doc(krel)
    dfm, _ = store.doc(drel)
    kfm["source_ids"] = dict(sorted({**(dfm.get("source_ids") or {}), **(kfm.get("source_ids") or {})}.items()))
    for key in ("title", "year", "venue", "url", "abstract"):
        if not kfm.get(key) and dfm.get(key):
            kfm[key] = dfm[key]
    if not kfm.get("authors") and dfm.get("authors"):
        kfm["authors"] = dfm["authors"]
    kfm["tags"] = sorted(set(kfm.get("tags") or []) | set(dfm.get("tags") or []))
    if store.kb.is_shared:
        # No reading block in a shared record: each user's state for the two
        # papers is folded together in the overlay once the merge lands.
        if dfm.get("added_at") and (not kfm.get("added_at") or dfm["added_at"] < kfm["added_at"]):
            kfm["added_at"] = dfm["added_at"]
        store.after_commit(lambda: backend_for(store.kb).merge_papers(keep, drop))
    else:
        kfm["reading"] = merge_reading(kfm.get("reading") or {}, dfm.get("reading") or {})
    have = {c["slug"] for c in kfm.get("concepts") or []}
    kfm["concepts"] = sorted((kfm.get("concepts") or []) + [c for c in dfm.get("concepts") or [] if c["slug"] not in have],
                             key=lambda c: c["slug"])
    have = {c["slug"] for c in kfm.get("challenges") or []}
    kfm["challenges"] = sorted((kfm.get("challenges") or []) + [c for c in dfm.get("challenges") or [] if c["slug"] not in have],
                               key=lambda c: c["slug"])
    kfm["cites"] = sorted(set(kfm.get("cites") or []) | {c for c in dfm.get("cites") or [] if c != keep})
    have = {(r["paper_id"], r["relation"]) for r in kfm.get("related_work") or []}
    kfm["related_work"] = (kfm.get("related_work") or []) + [
        r for r in dfm.get("related_work") or [] if (r["paper_id"], r["relation"]) not in have and r["paper_id"] != keep]
    store.delete(drel)
    put_paper(store, kfm, labels)
    touched = _rewrite_paper_refs(store, drop, keep, labels)
    return {"kept": keep, "dropped": drop, "papers_touched": touched}


def rename_paper(store, old: str, new: str, labels: Labels) -> dict:
    rel = store.paper_rel(old)
    fm, body = store.doc(rel)
    claim_map = {}
    for c in fm.get("claims") or []:
        new_id = new + "#" + c["id"].split("#", 1)[1]
        claim_map[c["id"]] = new_id
        c["id"] = new_id
    for link in fm.get("claim_links") or []:
        link["src"] = claim_map.get(link["src"], link["src"])
    fm["paper_id"] = new
    if store.kb.is_shared:
        store.after_commit(lambda: backend_for(store.kb).rename_paper(old, new))
    store.delete(rel)
    from .records import order_paper_fm
    from .render import render_paper
    store.write(store.kb.paper_rel(new, fm.get("year")), render_paper(order_paper_fm(fm), body, labels))
    touched = _rewrite_paper_refs(store, old, new, labels, claim_map)
    return {"old": old, "new": new, "papers_touched": touched}
