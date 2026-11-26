# References

Zotero stays the library; Acadus reads it through the desktop client's local
API, adds the references you pick to the manuscript's `.bib` file, notices
when those entries change outside Acadus, and checks that the manuscript's
citations resolve. For a knowledge graph of what the papers say, see
[Knowledge base](knowledge-base.md).

## Connecting Zotero

1. In Zotero, **Settings > Advanced**, enable **Allow other applications on
   this computer to communicate with Zotero**, and keep Zotero running.
2. In VS Code, open the Settings editor and search "acadus zotero".
3. Leave `acadus.zotero.localApiBaseUrl` at `http://127.0.0.1:23119` unless
   Zotero listens elsewhere, and `acadus.zotero.bibPath` at `references.bib`
   unless the bibliography has another name.
4. Open the **Zotero** view in the Acadus view container. It connects when it
   opens and says so when Zotero cannot be reached. **Acadus: Test Zotero Connection** checks the local
   API on its own and shows the reason when it fails.

No account or API key is involved, and nothing is stored but these settings.
They have workspace folder scope, so they live in the folder's
`.vscode/settings.json`.

The `.bib` path is relative to the LaTeX root document's folder, since that
is where a relative `\bibliography{references}` or
`\addbibresource{references.bib}` looks and where `latexmk` runs. Before a
root document exists, it falls back to the `acadus.manuscript.root` folder
(`paper/` by default), then the project root. With the templates' `paper/`
layout, the file lands in `paper/` next to `main.tex`.

Your personal library and every group library you belong to are found
automatically and shown side by side, as in Zotero's own sidebar. A group
that does not show up (an older Zotero, or a group not synced locally yet)
can be added by its numeric id, from its URL
(`zotero.org/groups/<id>/<name>`), in `acadus.zotero.additionalGroupIds`
(comma-separated).

## The Zotero view

The **Zotero** view shows every library's collection tree, fetched live from
Zotero, and the items of the selected collection. Typing in the search field
and pressing Enter searches the library picked next to it by title, author,
and year; clearing the field goes back to the collection. The references
already in the `.bib` file are listed below.

| Part | What it does |
|---|---|
| Items | Each item's title, then its authors, year, and DOI; a check marks the ones already in the `.bib` file. Select one or several and choose **Add to Bibliography**, which appends Zotero's own BibTeX export of each. Double-click shows an item in the Zotero app; the context menu also has **Zotero: Open in Zotero** and, for an item with a DOI, **Zotero: Open DOI**; **Zotero: Add to Bibliography** shows for an item that is not tracked yet |
| Toolbar | **Add to Bibliography**, **Add All in Collection** (enabled while a collection is shown; it asks for a confirmation, items already there or whose cite key collides with an untracked entry are reported, and the file is written once) and **Open in Zotero**. **Refresh** and **Help** are in the view's title bar |
| In references.bib | Every reference Acadus added, with its cite key and title; a warning marks one that changed outside Acadus. The trash button **Remove from Bibliography** deletes an entry, but only if it has not changed since Acadus wrote it; **Resolve N…** appears when there is something to review |

Tracked references are recorded in `.acadus/zotero-references.json`. When
Zotero is not running, or its local API is off, the item list says so, with
**Retry** and a link to the connection settings.

Browsing is capped at 500 collections and 500 items per collection per
library. Acadus never touches a `.bib` entry it did not add, so hand-written
entries and ones from other tools are left alone.

If nothing in the manuscript references the `.bib` file (no
`\bibliography{}` or `\addbibresource{}` in the root document or the files it
includes), Acadus says so in the status line after adding a reference. Every
bundled template already has the command.

**Acadus: Zotero Library…** is a shortcut that needs no view. It opens a quick
pick that searches as you type (title, author, year), and Enter adds the
references you ticked to the `.bib` file. When your account has group
libraries, the command first asks which library to search. When the library
has collections, it then asks whether to search all items (on the Zotero
server, as you type) or one collection (its items are listed and the editor
filters them as you type).

## Conflicts in the `.bib` file

Acadus records the exact text of each entry it writes. When the file changes
outside Acadus (a hand edit, an Overleaf pull, a teammate's commit), the Zotero view flags
each tracked entry that was **edited outside Acadus** or **deleted from the .bib file**.
While a conflict exists, **Acadus: Zotero: Resolve Conflicts…** is in the Command Palette, and the
**Resolve N…** button in the header of the references list runs the same command. Acadus looks for conflicts
when a folder opens and after each change to a `.bib` file or to the list of tracked references.

**Resolve Conflicts…** opens the [review editor](templates.md#the-review-editor)
with one item per entry, labelled `<cite key> (modified)` or `<cite key>
(deleted)`. For a modified entry, accept the change to take Acadus's version
back, or accept nothing to keep your edit, which then becomes the text Acadus
expects. For a deleted entry, accepting it restores the entry and leaving it
unaccepted stops tracking it. Nothing is written until **Apply Selected
Changes**, and then a notification says how many conflicts were resolved.
**Discard** changes nothing.

## Checking citations

Acadus checks citations with
[academic-research-skills](https://github.com/Imbad0202/academic-research-skills)
(ARS), a Claude Code plugin. **Acadus: Check Citations (ARS)** is in the
Command Palette, in the Acadus menu, on the Overview's **References** line,
and in the **Acadus** submenu of the manuscript root folder in the Explorer.
It runs under a progress notification with a Cancel button. ARS checks each
cite key against the first `.bib` file the root document declares (falling
back to the Zotero `.bib` file) and lists the references it could not
resolve, with the reason (key not found, DOI unreachable), in a modal. When no
bibliography is found, or ARS fails or cannot be reached, the check says so
instead of reporting a result.

It works out of the box: citation checking defaults to the Claude
Code CLI, and initializing a project registers the ARS plugin in
`.claude/settings.json`, so all it needs is `claude` on PATH.

| Setting | Meaning |
|---|---|
| `acadus.citations.mode` | `claude-cli` (default), `local-scripts`, or `off`. With `off` the command is not offered |
| `acadus.citations.claudeExecutablePath` | The `claude` program for `claude-cli` mode |
| `acadus.citations.arsCheckoutPath` | An ARS repository whose scripts `local-scripts` mode runs |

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

## Differences from PyCharm

- The Zotero settings are VS Code settings with workspace folder scope. A PyCharm
  project keeps its values in `.idea/acadus.xml`, which **Acadus: Import Settings
  from PyCharm…** reads once. The citation mode is a user setting.
- Zotero needs no key, so nothing secret is involved. Zotero's local API is
  reached from the machine the extension runs on, so with remote development
  (SSH, WSL, containers) forward the port or point
  `acadus.zotero.localApiBaseUrl` at an address that machine can reach.
- **Acadus: Zotero Library…** is a quick pick. The plugin opens the Zotero tab in a
  dialog.
- The conflict review accepts or rejects each change. It has no editable side, so
  edit the `.bib` file afterwards to merge by hand.
- A `zotero-references.json` with fields Acadus does not know is read, and the
  fields are written back unchanged. The plugin read such a file as empty and the
  next add overwrote it.
- Each Zotero request has a 10 second limit.
- `acadus.citations.claudeExecutablePath` and `acadus.citations.arsCheckoutPath`
  are ignored in an untrusted workspace, where Acadus starts no programs.
- The Zotero view, Overview line, and Explorer submenu replace the plugin's tool
  window tab, Tools menu, and Project view menu.
