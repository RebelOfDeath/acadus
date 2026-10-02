"""`acadus-kb quartz export <dir>`: the optional static
renderer. Copies the records into a Quartz checkout's content/ folder and
writes a home page; a starter quartz.config.yaml is written only when the checkout has none."""
from __future__ import annotations

import shutil
from pathlib import Path

from .assets import asset_text
from .kb import KBError, Store
from .markdown import join_doc, split_doc
from .model import Snapshot

FOLDERS = ("papers", "concepts", "challenges", "briefs")


def home_page(kb, store) -> str:
    snap = Snapshot(store)
    name = kb.config.get("kb.name") or "Knowledge base"
    open_ch = []
    for slug, e in sorted(snap.challenges.items()):
        rel = f"challenges/{slug}.md"
        if store.exists(rel):
            fm, _ = store.doc(rel)
            if fm.get("status") in ("open", "active", "contested"):
                open_ch.append((fm.get("raised_by_count") or 0, slug, e["label"], fm["status"]))
    newest = sorted(snap.papers.values(), key=lambda f: ((f.get("reading") or {}).get("added_at") or "", f["paper_id"]), reverse=True)[:15]
    top = sorted(snap.concepts, key=lambda s: -len(snap.concept_rows(s)))[:20]
    lines = [f"{len(snap.papers)} papers, {len(snap.concepts)} concepts, {len(snap.challenges)} challenges.", "",
             "## Open challenges", ""]
    lines += [f"- [[challenges/{s}|{label}]] ({status}, raised by {n})" for n, s, label, status in sorted(open_ch, reverse=True)[:20]] \
        or ["_None yet._"]
    lines += ["", "## Concepts with the most papers", ""]
    lines += [f"- [[concepts/{s}|{snap.concepts[s]['label']}]] ({len(snap.concept_rows(s))})" for s in top] or ["_None yet._"]
    lines += ["", "## Recently added", ""]
    lines += [f"- [[papers/{f['paper_id']}]] {f.get('title')}" for f in newest] or ["_None yet._"]
    return join_doc({"title": name}, "\n".join(lines) + "\n")


def export(kb, quartz_dir: Path) -> dict:
    quartz_dir = Path(quartz_dir).expanduser().resolve()
    if kb.root.resolve() == quartz_dir or kb.root.resolve() in quartz_dir.parents and quartz_dir.name in FOLDERS:
        raise KBError("export into a Quartz checkout outside the knowledge base folders")
    content = quartz_dir / "content"
    content.mkdir(parents=True, exist_ok=True)
    store = Store(kb)
    count = 0
    for folder in FOLDERS:
        dest = content / folder
        if dest.exists():
            shutil.rmtree(dest)
        for rel in store.list(folder):
            text = store.read(rel)
            try:
                fm, body = split_doc(text)
                fm.setdefault("title", fm.get("title") or fm.get("label") or Path(rel).stem)
                text = join_doc(fm, body)
            except ValueError:
                pass
            target = content / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(text, encoding="utf-8")
            count += 1
    (content / "index.md").write_text(home_page(kb, store), encoding="utf-8")
    config = quartz_dir / "quartz.config.yaml"
    wrote_config = False
    if not config.exists():
        name = (kb.config.get("kb.name") or "Knowledge base").replace('"', "'")
        config.write_text(asset_text("quartz/quartz.config.yaml").replace("{page_title}", name), encoding="utf-8")
        wrote_config = True
    return {"status": "success", "content": str(content), "files": count + 1, "wrote_config": wrote_config}
