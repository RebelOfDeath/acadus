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
5. Click **Test connection** to confirm Zotero is reachable.

The connection settings are stored per project in `.idea/acadus.xml`; no credentials are written
anywhere since the local API doesn't require them.

## Searching your library

**Tools → Search Zotero Library…** (or the same entry in the **Acadus** action menu) opens a
search dialog against the connected library. Matches are ranked the same way Zotero's own
quick-search box ranks title/creator/year matches. Double-click a result, or select it and click
**Open in Zotero**, to jump to that item in the Zotero desktop client.

## What's next

Cite-key insertion into LaTeX, non-destructive `.bib` synchronization, duplicate/metadata-drift
diagnostics, deep links to PDF pages and notes, and annotation-to-evidence import are later
increments of M03.01 and aren't implemented yet. Web API sync (for libraries not open locally) is
also a future increment; the local API is the only supported connection today.
