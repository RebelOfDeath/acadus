---
title: References and Zotero
order: 180
description: How Acadus reads a Zotero library through the local API, adds references to the .bib file, tracks them in zotero-references.json and handles conflicts.
section: Manuscript
---

Zotero stays the library. Acadus reads it through the desktop client's local API, adds the references you pick to the manuscript's `.bib` file, and notices when those entries change outside Acadus. For a knowledge graph of what the papers say, see [Knowledge base](../ide/knowledge-base.md). Both IDEs can also check that every entry of the `.bib` file is a real paper ([Check Citations](#check-citations)).

## Connecting Zotero

1. In Zotero, open **Settings > Advanced** and enable **Allow other applications on this computer to communicate with Zotero**. Keep Zotero running.
2. Open the settings. PyCharm: **Settings > Tools > Acadus > Zotero Library**. VS Code: the Settings editor, search `acadus zotero`.
3. Leave the local API base URL at `http://127.0.0.1:23119` unless Zotero listens elsewhere, and the `.bib` file path at `references.bib` unless the bibliography has another name.
4. Test the connection. PyCharm has a **Test connection** button. In VS Code open the **Zotero** view in the Acadus view container, which connects when it opens, or run **Acadus: Test Zotero Connection** (`acadus.zotero.testConnection`).

No account or API key is involved. Nothing is stored but the settings below, which are project level in both IDEs (PyCharm `.idea/acadus.xml`, VS Code folder settings `.vscode/settings.json`).

| Setting | PyCharm label | VS Code key | Default |
|---|---|---|---|
| Local API base URL | **Local API base URL** | `acadus.zotero.localApiBaseUrl` | `http://127.0.0.1:23119` |
| Additional group ids | **Additional group ids** | `acadus.zotero.additionalGroupIds` | empty |
| `.bib` file path | **.bib file path** | `acadus.zotero.bibPath` | `references.bib` |

The `.bib` path is relative to the LaTeX root document's folder, since that is where a relative `\bibliography{references}` or `\addbibresource{references.bib}` looks and where `latexmk` runs. Before a root document exists, it falls back to the manuscript root folder (`paper/` by default), then the project root. With the layout of the bundled templates the file lands in `paper/` next to `main.tex`. A blank value reads as `references.bib`.

Your personal library and every group library you belong to are found automatically and shown side by side, as in Zotero's own sidebar. A group that does not show up (an older Zotero, or a group not synced locally yet) can be added by its numeric id, taken from its URL (`zotero.org/groups/<id>/<name>`), in the additional group ids (comma-separated).

With remote development in VS Code (SSH, WSL, containers) the extension reaches Zotero from the remote machine. Forward the port, or point the local API base URL at an address that machine can reach.

### Local API requests

| Purpose | Request (against the base URL) |
|---|---|
| Group discovery | `GET /api/users/0/groups?format=json`, and `GET /api/groups/<id>?format=json` for each additional group id |
| Connection test | `GET /api/<users or groups>/<id>/items?limit=1&format=json` |
| Search | `GET .../items?q=<query>&qmode=titleCreatorYear&limit=25&format=json` |
| BibTeX export | `GET .../items/<key>?format=bibtex` |

Every request has a 10 second limit (the plugin uses 5 seconds to connect and 10 seconds for the request). Browsing is capped at 500 collections and 500 items per collection per library, and the item list says when a collection was cut short. Group libraries are read-only. Acadus never touches a `.bib` entry it did not add, so hand-written entries and ones from other tools stay as they are.

Connection messages:

| Message | Meaning |
|---|---|
| `Connected to Zotero (HTTP 200).` | The local API answers |
| `Zotero responded with HTTP N.` | Zotero answered with an error status |
| `Could not reach Zotero at <url>. Make sure Zotero is running and "Allow other applications" is enabled in Zotero's Settings > Advanced.` | Nothing listens at the address |
| `Set the local API base URL (the acadus.zotero.localApiBaseUrl setting) first.` | The URL is empty |
| `Zotero is not configured.` | No Zotero connection is set up for the project |

## The Zotero view

The **Zotero** tab (PyCharm tool window) or **Zotero** view (VS Code) shows every library's collection tree, fetched live from Zotero, and the items of the selected collection. Typing in the search field and pressing Enter searches the library picked next to it by title, author and year (`qmode=titleCreatorYear`). Clearing the field goes back to the collection. The references already in the `.bib` file are listed below.

![The Zotero tab in PyCharm](../../images/jetbrains/zotero.png)

| Part | What it does |
|---|---|
| Items | Each item's title, then its authors, year and DOI. A check marks the ones already in the `.bib` file. Select one or several and choose **Add to Bibliography**, which appends Zotero's own BibTeX export of each. Double-click shows an item in the Zotero app. PyCharm's right-click and VS Code's context menu also open the DOI (**Zotero: Open DOI** for an item that has one) |
| Toolbar | **Add to Bibliography**, **Add All in Collection** (enabled while a collection is shown; it asks for confirmation, reports items already there or whose cite key collides with an untracked entry, and writes the file once), **Open in Zotero**, **Refresh** and **Help** |
| In references.bib | Every reference Acadus added, with its cite key and title. A warning marks one that changed outside Acadus. **Remove** (VS Code: **Remove from Bibliography**) deletes an entry, but only if it has not changed since Acadus wrote it. **Resolve** (VS Code: **Resolve N...**) appears when there is something to review |

The two IDEs reach the view differently. PyCharm also opens it as a dialog from **Tools > Acadus > Zotero Library...**. VS Code opens a quick pick with **Acadus: Zotero Library...** (`acadus.searchZoteroLibrary`), which needs no view. It searches as you type (title, author, year), and Enter adds the ticked references. With group libraries it first asks which library to search, and with collections it asks whether to search all items (on the Zotero server, as you type) or one collection (its items are listed and the editor filters them as you type).

When Zotero is not running, or its local API is off, the item list says so, with **Retry** and a link to the connection settings.

### VS Code commands

| Command | Title |
|---|---|
| `acadus.zotero.refresh` | Zotero: Refresh |
| `acadus.zotero.addToBibliography` | Zotero: Add to Bibliography |
| `acadus.zotero.addAllInCollection` | Zotero: Add All in Collection |
| `acadus.zotero.openInZotero` | Zotero: Open in Zotero |
| `acadus.zotero.openDoi` | Zotero: Open DOI |
| `acadus.zotero.removeFromBibliography` | Zotero: Remove from Bibliography |
| `acadus.zotero.resolveConflicts` | Zotero: Resolve Conflicts... |
| `acadus.zotero.testConnection` | Test Zotero Connection |
| `acadus.searchZoteroLibrary` | Zotero Library... |

In PyCharm the action is `Acadus.SearchZoteroLibrary`.

## Tracked references

Acadus keeps a record of each reference it wrote in `.acadus/zotero-references.json`. It lets Acadus find its own entries again and notice edits.

| Field | Meaning |
|---|---|
| `zoteroKey` | The Zotero item key |
| `citeKey` | The cite key of the entry in the `.bib` file |
| `lastSyncedEntryText` | The exact text of the entry as Acadus wrote it |
| `libraryId`, `libraryIsGroup`, `libraryName` | Optional. The library of the item. The defaults (`"0"`, false, `"My Library"`) are omitted |

A file with extra fields is read, and the fields are written back unchanged. The JetBrains plugin read such a file as empty, and its next add overwrote the file. Add a reference with a cite key that exists in the `.bib` file for an untracked entry, and Acadus refuses.

Messages when adding and removing:

| Message | Meaning |
|---|---|
| `<title> is already tracked.` | The item is already in the `.bib` file |
| `Could not fetch a BibTeX export for <title> from Zotero.` | The export request failed |
| `Zotero returned an empty or unparseable BibTeX entry for <title>.` | The export had no usable entry |
| `Citation key '<key>' already exists in <bib> and isn't tracked by Acadus. Resolve the key collision in Zotero (or the .bib file) before adding this item.` | The cite key belongs to a hand-written entry |
| `Added <key> to <bib>.` | The entry was appended |
| `'<key>' is not tracked by Acadus.` | A removal asked for an untracked key |
| `'<key>' was edited outside Acadus. Resolve the conflict before removing it.` | A removal would lose a hand edit |
| `Removed <key> from <bib>.` | The entry was deleted |

If nothing in the manuscript references the `.bib` file (no `\bibliography{}` or `\addbibresource{}` in the root document or the files it includes), Acadus says so in the status line after adding a reference. Every bundled template already has the command.

## Conflicts in the .bib file

Acadus records the exact text of each entry it writes. When the file changes outside Acadus (a hand edit, an Overleaf pull, a teammate's commit), Acadus flags each tracked entry as edited outside Acadus (`modified externally`) or deleted from the `.bib` file (`deleted externally`). It looks for conflicts when a folder opens, after each change to a `.bib` file or to the list of tracked references (VS Code), and on refresh (PyCharm).

**Resolve Conflicts...** opens a review with one item per entry. In VS Code each item is labelled `<cite key> (modified)` or `<cite key> (deleted)` in the review editor described in [LaTeX and templates](latex-and-templates.md#the-review). For a modified entry, accepting the change takes Acadus's version back, and accepting nothing keeps your edit, which then becomes the text Acadus expects. For a deleted entry, accepting restores the entry, and leaving it unaccepted stops tracking it. Nothing is written until **Apply Selected Changes**. VS Code then shows how many conflicts were resolved. **Discard** changes nothing.

In PyCharm the current text is an editable side of the diff and the text Acadus expects is the reference, so you can keep your edit, take Acadus's version or merge by hand. The VS Code review has no editable side, so edit the `.bib` file afterwards to merge by hand.

## Check Citations

**Check Citations** tests whether the entries of the manuscript's `.bib` file are real papers with the title, year, authors and venue the entry says. It runs `acadus-kb cite-check`, which looks each entry up in Crossref, OpenAlex and arXiv ([Citation check](../kb/citation-check.md) describes the statuses, the lookup order and the cache). It needs no model and, unlike the rest of this page, no Zotero.

| | PyCharm | VS Code |
|---|---|---|
| Start | **Tools > Acadus > Check Citations**, the gear menu of the Acadus tool window, the manuscript folder's **Acadus** submenu in the Project view, or **Check citations** on the References line of the Overview | **Acadus: Check Citations** (`acadus.checkCitations`, listed once a project has a manifest), the Overview's **Acadus** menu, the manuscript folder's **Acadus** context menu, or **Check citations** on the References line of the Overview |
| Action id | `Acadus.CheckCitations` | `acadus.checkCitations` |
| Progress | A background task with a **Cancel** button | A progress notification with a **Cancel** button |
| Result | A notification with the counts. With problems, a **Show Problems** action and a popup list | A notification with the counts. With problems, a **Show Problems** action and a quick pick list, and one warning per entry in the Problems panel |
| Choosing an entry | Opens the `.bib` file on the line where the entry starts | The same |

**Which file is checked.** The first `.bib` file that the manuscript's root document declares with `\bibliography{}` or `\addbibresource{}`. When the root document declares none, the Zotero bibliography file of the project is used. When neither exists, the check stops with `No bibliography found. Declare the .bib file with \bibliography{} or \addbibresource{} in the root document.` A file that does not exist gives `No such file: <path>`. The commands check one file. The MCP tool takes another one as `bibPath`.

**Which acadus-kb runs.** The local `acadus-kb` program, found through the setting **acadus-kb executable** (PyCharm, **Settings > Tools > Acadus**) or `acadus.knowledgeBase.executablePath` (VS Code), by default on `PATH` and in `~/.local/bin`. It must be version 3.0.0 or later and must have the `cite-check` command. This holds for every knowledge base connection, because the check does not go through a command prefix or a server. The IDE adds `--kb <folder>` only when the project's knowledge base is a local folder that holds a knowledge base (`acadus-kb.toml`). Entries then also say whether the paper is in it. With a command or server connection the check runs without a knowledge base, and the working folder is the project.

**Messages.** The summary reads like `42 entries checked: 38 verified, 2 with differences, 1 not found, 1 skipped. 30 in the knowledge base.` A clean run says `All 42 entries checked: 42 verified, no problems.` When lookups failed it adds `N lookups failed; those entries show as not found.` A mismatch is listed as `<key>: year is 2022 in the bibliography, 2023 in the record`, and a not found entry as `<key>: <reason> Closest match: <title> (<year>).` The notification is a warning when an entry has a problem and an information message otherwise. The Problems panel entries of VS Code have the source `Acadus` and the code `citation-mismatch` or `citation-not-found`, and each check replaces the entries of the earlier one.

| Message | Cause |
|---|---|
| acadus-kb is not installed. Install it with `uv tool install acadus-kb`, or set its path in the setting. | No executable was found. The notification has **Copy Install Command** |
| acadus-kb at `<path>` does not run (`acadus-kb --version` failed). | The configured program exists but fails |
| acadus-kb `<version>` has no cite-check command; Check Citations needs acadus-kb 3.0.0 or later. Upgrade with `uv tool upgrade acadus-kb`. | The version is older, or the program has the version number but no `cite-check` command |
| `Check Citations failed: <reason>` | acadus-kb printed no report, for example after a usage error |

Cancelling stops the acadus-kb process and shows nothing. A check has a time limit of 30 minutes.

## Not implemented

Cite-key completion inside `\cite{}` (neither IDE completes cite keys; only manifest completion exists), duplicate detection, deep links to PDF pages and notes, importing annotations as evidence, and the Zotero Web API for libraries that are not open locally.

## For agents

| Tool | Does |
|---|---|
| `acadus_zotero_list_libraries` | Lists the personal and group libraries |
| `acadus_zotero_search` | Searches a library by title, creator and year |
| `acadus_zotero_list_collections` | Lists a library's collections |
| `acadus_zotero_collection_items` | Lists the items of one collection |
| `acadus_bib_add_references` | Adds items to the `.bib` file |
| `acadus_bib_remove_reference` | Removes a tracked entry |
| `acadus_bib_status` | Shows tracked references and conflicts |
| `acadus_bib_resolve_conflicts` | Settles the conflicts |
| `acadus_check_citations` | Runs the check above and returns the acadus-kb report (`bibPath`, `offline`, `only`) |

See [MCP tools](../ide/mcp-tools.md) and [Agents](../ide/agents.md).
