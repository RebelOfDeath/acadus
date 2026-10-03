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
4. Leave **.bib file path** at its default (`references.bib`) unless your manuscript's
   bibliography already has a different name.
5. Click **Test connection** to confirm Zotero is reachable.

The connection settings are stored per project in `.idea/acadus.xml`; no credentials are written
anywhere since the local API doesn't require them.

**Where the `.bib` file actually goes:** the path above is resolved relative to your LaTeX root
document's own directory — not the project root — because that's where a plain relative
`\bibliography{references}` or `\addbibresource{references.bib}` command looks, and it's the
working directory `latexmk` compiles from. If no root document can be found yet (e.g. before any
`.tex` file exists), it falls back to the **manuscript root** setting, then the project root. This
matters for the common `paper/` subdirectory layout the bundled templates use: the `.bib` file
lands in `paper/`, alongside `main.tex`, not at the top of the project.

### Group libraries

Your personal library and every group library you belong to are discovered automatically (via
Zotero's own group list) and are all browsable side by side, the same way the desktop client's own
sidebar shows them — there's nothing to configure to see them. If a group you're a member of
doesn't show up (older Zotero versions, or a group that hasn't synced locally yet), add its numeric
group id under **Additional group ids** in Settings as a fallback; find the id in the group's URL
on zotero.org (`zotero.org/groups/<id>/<name>`).

## The Zotero tool window tab

The Acadus tool window (right-hand sidebar) has a **Zotero** tab with a **Search**/**Browse** pair
of tabs on top and your tracked references below. The same UI is also available as a quick-access
dialog from **Tools → Zotero Library…** (or through **Find Action**). Tracked references are recorded
in `.acadus/zotero-references.json`.

### Search

Pick a library from the dropdown (My Library or any group), then search it. **Open in Zotero** (or
double-click) jumps to that item in the desktop client; **Add to Bibliography** fetches Zotero's
own BibTeX export for the item and appends it to the project's `.bib` file.

### Browse

**Browse** shows every library's actual collection tree (folders and sub-folders), fetched live
from Zotero — not a separate copy Acadus maintains — with each library as a top-level entry, just
like Zotero's own sidebar. Select a collection to list the items directly in it (not items in its
sub-collections) on the right:

- **Add Selected** adds just the highlighted item, the same as Search's **Add to Bibliography**.
- **Add All in Collection** adds every item currently listed in one batch, after a confirmation
  showing how many references will be added and from which library. Items already tracked, or
  whose citation key collides with an existing untracked `.bib` entry, are reported rather than
  silently skipped — the batch still applies everything else and writes the `.bib` file once at
  the end.
- **Refresh** re-fetches every library's collection tree, e.g. after creating a folder in Zotero
  itself or joining a new group.

Very large libraries are capped (500 collections, 500 items per collection, per library) so
browsing stays responsive; the item list says so if a collection was truncated.

### Tracked references

The **tracked references** list shows every item Acadus has added, from either tab and either
library, labeled with which library it came from. Select one and click **Remove** to drop it —
Acadus deletes its `.bib` entry only if that entry hasn't changed since Acadus last wrote it (see
Conflicts below).

Acadus never touches an entry it didn't add itself, so hand-written `.bib` entries and ones from
other tools are left alone.

### "Warning: no \bibliography{} or \addbibresource{} found"

Writing the `.bib` file is only half of what LaTeX needs — the root document (or something it
`\input`s/`\include`s) also has to actually reference it, typically via
`\bibliography{references}` (BibTeX) or `\addbibresource{references.bib}` (biblatex). Every
bundled paper template already includes this, but a manuscript built from scratch might not. If
Acadus can't find either command anywhere in your manuscript after adding a reference, it warns
you in the status line instead of failing silently at compile time — add the appropriate command
once and the warning goes away.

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
the local API is the only supported connection today. Group libraries are read-only until
write-back is designed.

## For AI agents

Agents search and browse Zotero with the `acadus_zotero_*` MCP tools, and manage the `.bib` file
with `acadus_bib_add_references`, `acadus_bib_remove_reference`, `acadus_bib_status` and
`acadus_bib_resolve_conflicts` (see [Driving Acadus from AI Agents](agent-mcp.md)).
