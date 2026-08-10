---
title: Zotero Integration
---

# Zotero Integration

Acadus connects to Zotero as the project's library backbone (M03.01), starting with the desktop
client's local HTTP API — no Zotero account or API key required.

## Connecting

1. In Zotero, open **Settings → Advanced** and enable **"Allow other applications on this
   computer to communicate with Zotero"**. Keep Zotero running while you use this integration.
2. In PyCharm, open **Settings → Tools → Acadus → Zotero Library**.
3. Leave **Local API base URL** at its default (`http://127.0.0.1:23119`) unless Zotero is
   configured to listen elsewhere.
4. Set **Library type** to **My Library**, or to **Group** and fill in the **Group id** for a
   shared group library. Group libraries are read-only for now.
5. Set **.bib file path** to where the project's bibliography lives (relative to the project
   root; defaults to `references.bib`).
6. Click **Test connection** to confirm Zotero is reachable.

The connection settings are stored per project in `.idea/acadus.xml`; no credentials are written
anywhere since the local API doesn't require them.

## The Zotero tool window tab

The Acadus tool window (right-hand sidebar) has a **Zotero** tab with a **Search**/**Browse** pair
of tabs on top and your tracked references below. The same UI is also available as a quick-access
dialog from **Tools → Zotero Library…** (or the **Acadus** action menu).

### Search

**Search** the connected library and select a result. **Open in Zotero** (or double-click) jumps
to that item in the desktop client; **Add to Bibliography** fetches Zotero's own BibTeX export for
the item and appends it to the project's `.bib` file.

### Browse

**Browse** shows your library's actual collection tree (folders and sub-folders), fetched live
from Zotero — not a separate copy Acadus maintains. Select a collection to list the items directly
in it (not items in its sub-collections) on the right:

- **Add Selected** adds just the highlighted item, the same as Search's **Add to Bibliography**.
- **Add All in Collection** adds every item currently listed in one batch, after a confirmation
  showing how many references will be added. Items already tracked, or whose citation key
  collides with an existing untracked `.bib` entry, are reported rather than silently skipped —
  the batch still applies everything else and writes the `.bib` file once at the end.
- **Refresh** re-fetches the collection tree, e.g. after creating a folder in Zotero itself.

Very large libraries are capped (500 collections, 500 items per collection) so browsing stays
responsive; the item list says so if a collection was truncated.

### Tracked references

The **tracked references** list shows every item Acadus has added, from either tab. Select one and
click **Remove** to drop it — Acadus deletes its `.bib` entry only if that entry hasn't changed
since Acadus last wrote it (see Conflicts below).

Acadus never touches an entry it didn't add itself, so hand-written `.bib` entries and ones from
other tools are left alone.

## Conflicts

Acadus records the exact text of each entry it writes. If the `.bib` file changes outside Acadus
— a hand edit, a pull from Overleaf, a teammate's commit — the next time the tab refreshes (or you
click **Resolve Conflicts…**) it compares the file against what it last wrote and flags two kinds
of drift per tracked reference:

- **Modified externally** — the entry is still there but its text no longer matches.
- **Deleted externally** — the entry is gone.

**Resolve Conflicts…** opens the same hunk-level review used for Overleaf pulls: the current `.bib`
text is shown editable on one side, what Acadus expects on the other, so you can keep the local
edit, accept Acadus's version, or hand-merge before applying. For a deleted entry, checking the box
restores it; leaving it unchecked stops tracking it (Acadus assumes the deletion was intentional).
Nothing is written to the `.bib` file until you click **Apply Selected Changes**.

## What's next

Cite-key completion and insertion into LaTeX `\cite{}` commands, duplicate-item detection, deep
links to PDF pages and notes, and annotation-to-evidence import are later increments of M03.01 and
aren't implemented yet. Web API sync (for libraries not open locally) is also a future increment;
the local API is the only supported connection today.
