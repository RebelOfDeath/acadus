# References

Zotero stays the library; Acadus reads it through the desktop client's local
API, adds the references you pick to the manuscript's `.bib` file, notices
when those entries change outside Acadus, and checks that the manuscript's
citations resolve. For a knowledge graph of what the papers say, see
[Knowledge base](knowledge-base.md).

## Connecting Zotero

1. In Zotero, **Settings > Advanced**, enable **Allow other applications on
   this computer to communicate with Zotero**, and keep Zotero running.
2. In PyCharm, **Settings > Tools > Acadus > Zotero Library**.
3. Leave **Local API base URL** at `http://127.0.0.1:23119` unless Zotero
   listens elsewhere, and **.bib file path** at `references.bib` unless the
   bibliography has another name.
4. Click **Test connection**.

No account or API key is involved, and nothing is stored but these two
settings, per project in `.idea/acadus.xml`.

The `.bib` path is relative to the LaTeX root document's folder, since that
is where a relative `\bibliography{references}` or
`\addbibresource{references.bib}` looks and where `latexmk` runs. Before a
root document exists, it falls back to the **Manuscript root** setting, then
the project root. With the templates' `paper/` layout, the file lands in
`paper/` next to `main.tex`.

Your personal library and every group library you belong to are found
automatically and shown side by side, as in Zotero's own sidebar. A group
that does not show up (an older Zotero, or a group not synced locally yet)
can be added by its numeric id, from its URL
(`zotero.org/groups/<id>/<name>`), under **Additional group ids**.

## The Zotero tab

![The Zotero tab on a collection](images/zotero.png)

The tool window's **Zotero** tab shows every library's collection tree on the
left, fetched live from Zotero, and the items of the selected collection on
the right. Typing in the search field and pressing Enter searches the library
picked next to it by title, author, and year; clearing the field goes back to
the collection. The references already in the `.bib` file are listed below.
**Tools > Acadus > Zotero Library…** opens the same view as a dialog.

| Part | What it does |
|---|---|
| Items | Each item's title, then its authors, year, and DOI; a check marks the ones already in the `.bib` file. Select one or several and click **Add to Bibliography**, which appends Zotero's own BibTeX export of each. Double-click shows an item in the Zotero app; right-click also opens its DOI |
| Header buttons | **Add to Bibliography**, **Add All in Collection** (after a confirmation; items already there or whose cite key collides with an untracked entry are reported, and the file is written once), **Open in Zotero**, **Refresh**, and **Help** |
| In references.bib | Every reference Acadus added, with its cite key and title; a warning marks one that changed outside Acadus. **Remove** deletes an entry, but only if it has not changed since Acadus wrote it; **Resolve** appears when there is something to review |

Tracked references are recorded in `.acadus/zotero-references.json`. When
Zotero is not running, or its local API is off, the item list says so, with
**Retry** and a link to the connection settings.

Browsing is capped at 500 collections and 500 items per collection per
library, and the item list says when a collection was cut short. Acadus never
touches a `.bib` entry it did not add, so hand-written entries and ones from
other tools are left alone.

If nothing in the manuscript references the `.bib` file (no
`\bibliography{}` or `\addbibresource{}` in the root document or the files it
includes), Acadus says so in the status line after adding a reference. Every
bundled template already has the command.

## Conflicts in the `.bib` file

Acadus records the exact text of each entry it writes. When the file changes
outside Acadus (a hand edit, an Overleaf pull, a teammate's commit), the next
refresh, or **Resolve Conflicts…**, flags each tracked entry that was
**modified externally** or **deleted externally**.

**Resolve Conflicts…** opens the same hunk-level review as Overleaf pulls: the
current text is editable, the text Acadus expects is the reference, and you
keep the local edit, take Acadus's version, or merge by hand. For a deleted
entry, checking it restores it; leaving it unchecked stops tracking it.
Nothing is written until **Apply Selected Changes**.

## Checking citations

Acadus checks citations with
[academic-research-skills](https://github.com/Imbad0202/academic-research-skills)
(ARS), a Claude Code plugin. **Check Citations (ARS)** is on the Overview's
**References** line, in the tool window's gear menu, under **Tools > Acadus**,
and on the manuscript root folder's **Acadus** submenu. ARS checks
each cite key against the first `.bib` file the root document declares
(falling back to the Zotero `.bib` file) and lists the references it could not
resolve, with the reason (key not found, DOI unreachable). When no
bibliography is found, or ARS fails or cannot be reached, the check says so
instead of reporting a result.

It works out of the box: **Citation checking (ARS)** defaults to the Claude
Code CLI, and initializing a project registers the ARS plugin in
`.claude/settings.json`, so all it needs is `claude` on PATH.

| Setting | Meaning |
|---|---|
| Mode | `CLAUDE_CLI` (default), `LOCAL_SCRIPTS`, or `OFF` |
| Claude Code executable path | The `claude` binary for `CLAUDE_CLI` mode |
| ARS checkout path | An ARS repository whose scripts `LOCAL_SCRIPTS` mode runs |

ARS is licensed CC-BY-NC-4.0, for noncommercial use. It is bundled because
Acadus is an internal tool that is not distributed commercially.

## Not there yet

Cite-key completion inside `\cite{}`, duplicate detection, deep links to PDF
pages and notes, importing annotations as evidence, and the Zotero Web API
(for libraries not open locally) are not implemented. Group libraries are
read-only.

## For agents

`acadus_zotero_list_libraries`, `acadus_zotero_search`,
`acadus_zotero_list_collections`, and `acadus_zotero_collection_items` browse
Zotero; `acadus_bib_add_references`, `acadus_bib_remove_reference`,
`acadus_bib_status`, and `acadus_bib_resolve_conflicts` manage the `.bib`
file; `acadus_check_citations` runs ARS. See [Agents](agents.md).
