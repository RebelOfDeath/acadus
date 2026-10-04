# Knowledge base

An Acadus project can have a knowledge base of the papers behind it, built by
[acadus-kb](https://github.com/JetBrains-Research/acadus-kb), the sibling
project with [its own documentation](https://didactic-adventure-wn74pkr.pages.github.io/). acadus-kb turns papers into a graph of
concepts, claims, open challenges, and typed links between them, each backed by a quote from the
paper that it checks against the text. Acadus opens that graph in an editor tab and connects the
project's agents to it, so they can ground answers and manuscript claims in your literature.

The knowledge base is optional. A project without one runs no acadus-kb code at all.

## Requirements

- **acadus-kb 1.1.0 or later**, installed as a tool:
  `uv tool install git+ssh://git@github.com/JetBrains-Research/acadus-kb.git`
  (the repository is internal to JetBrains Research). Acadus finds it on PATH or in `~/.local/bin`;
  set another path in **Settings > Tools > Acadus > Literature Knowledge Base**. acadus-kb needs
  Python 3.12 or later of its own; the project's interpreter is never used.
- **Claude Code** (`claude` on PATH, logged in) for the model-backed parts: syncing, adding papers,
  and the web UI's Ask view. Browsing and agent queries work without it.

## Setting one up

Open **Tools > Acadus > Literature Knowledge Base > Set Up Literature Knowledge Base…**,
the **Knowledge base** line of the tool window's Overview, or the optional step in its
**Get Started** checklist. The project must be an Acadus project already. You can:

- **Create** a knowledge base in the project. It goes in `literature/`, or wherever
  `acadus.knowledge-base.path` in `.acadus/acadus.conf` points (a path relative to the project
  root). In a git repository it is created without a repository of its own, so its files are
  tracked with the rest of the project and a sync leaves its changes for you to commit.
- **Link** an existing knowledge base folder (one with `acadus-kb.toml`). A folder inside the
  project is saved in `.acadus/acadus.conf` for everyone; one outside it is saved for you only, as
  **External knowledge base** in the settings. A linked knowledge base keeps its own git history.

Either way Acadus then connects Claude Code to it (see below) and excludes the derived
`.acadus-kb/` folder (index, text cache, PDFs) from indexing.

## Browsing

**Open Knowledge Base** shows the acadus-kb web UI in an editor tab: Today, papers, concepts,
challenges, contradictions, traversal, Ask, and the Review page for proposals. The tab starts the
knowledge base's web server in the background and follows the IDE theme; links to outside pages
open in your browser. The tab's toolbar has **Sync**, **Reload**, **Open in Browser**, and **Help**.

![The knowledge base tab](images/knowledge-base.png)

The server runs only while a tab shows it. Projects in the same IDE that use the same knowledge
base share one server; different knowledge bases get their own, on their own ports, so several
projects never see each other's papers. The tab is not reopened on restart.

## Adding papers and syncing

- **Add to Knowledge Base** in the Project view's context menu adds the selected PDFs and `.bib`
  files. Papers that likely duplicate one already there are skipped.
- **Sync Knowledge Base** runs acadus-kb over whatever is new or stale: the knowledge base's
  `inbox/`, Zotero if you enabled it in `acadus-kb.toml`, and cards whose prompt changed.

Both show acadus-kb's own estimate first (papers, cards, and cost), and stop starting model calls
at **Budget per sync or add** from the settings (default $5). A card costs about $0.25 with
Sonnet 5. Nothing syncs by itself.

To have the knowledge base follow your Zotero library, set `[sources.zotero]` in its
`acadus-kb.toml`; acadus-kb reads Zotero's database read-only. Its `source_ids.zotero` keys are
the same item keys the Zotero tab shows.

## Agents

Setting up also connects Claude Code in this project:

- the `acadus-kb` skill in `.claude/skills/acadus-kb/`, which teaches an agent which tool answers
  what and how to cite claims as `[[<paper_id>#cN]]`;
- the knowledge base's own MCP server, named `acadus-kb`, registered at Claude Code's **local**
  scope: private to you and to this project directory, with the knowledge base's absolute path,
  so it is never committed and another project never sees it;
- a "Literature knowledge base" section in the project's `CLAUDE.md` pointing at the skill.

New Claude Code sessions in the project pick it up. Collaborators run **Connect Agents to
Knowledge Base** once on their own machine. Run it again after moving the project or upgrading
acadus-kb; `acadus_kb_status` reports when it is due.

A user-wide acadus-kb server you registered yourself under another name stays visible in every
project, next to this one. Codex keeps its MCP servers user-wide only, so Acadus does not register
the knowledge base with Codex; see the acadus-kb documentation to do it by hand.

Agents connected to the IDE's MCP server also get `acadus_kb_*` tools for setup, showing a record
to you in the editor tab, and the paid runs; see [Agents](agents.md).

## Troubleshooting

| Problem | Fix |
|---|---|
| "acadus-kb is not installed" | Install it with the command above, or set its path in the settings. An IDE started from the Dock may not see your shell's PATH; `~/.local/bin` is checked anyway |
| "acadus-kb 1.0.0 is too old" | `uv tool upgrade acadus-kb` |
| The tab says the server did not start | The message has acadus-kb's own error. **Retry** starts it again; `acadus-kb --kb <folder> serve web` in a terminal shows the full output |
| "another acadus-kb writer holds the lock" | A sync is already running, from the web UI, another IDE, or a terminal. Wait for it to finish |
| Agents do not see the knowledge base | Run **Connect Agents to Knowledge Base** and start a new Claude Code session; `/mcp` should list `acadus-kb` |
| A knowledge base served from a Docker container | Not supported from the IDE: acadus-kb's writer lock does not hold across the container boundary. Use the container's own commands |

See also: [References](references.md), [Settings](settings.md), and acadus-kb's own
[getting started](https://didactic-adventure-wn74pkr.pages.github.io/getting-started.html),
[web UI](https://didactic-adventure-wn74pkr.pages.github.io/web-ui.html), and
[MCP server](https://didactic-adventure-wn74pkr.pages.github.io/mcp.html) pages.
