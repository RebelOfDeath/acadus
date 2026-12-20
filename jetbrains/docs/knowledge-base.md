# Knowledge base

An Acadus project can have a knowledge base of the papers behind it, built by
[acadus-kb](https://github.com/JetBrains-Research/acadus-kb), the sibling
project with [its own documentation](https://didactic-adventure-wn74pkr.pages.github.io/). acadus-kb turns papers into a graph of
concepts, claims, open challenges, and typed links between them, each backed by a quote from the
paper that it checks against the text. Acadus opens that graph in an editor tab and connects the
project's agents to it, so they can ground answers and manuscript claims in your literature.

A knowledge base that has acadus-kb's ideation extension can also hold the results of a project's
runs, linked to the idea versions they tested: see [Ideas and results](ideation.md).

The knowledge base is optional. A project without one runs no acadus-kb code at all.

A project has one personal knowledge base, which can also subscribe to shared knowledge bases on
an acadus-kb org server (a team's or a division's), and can open those in the same editor tab.
Servers are optional too: a project with none configured behaves as it always did.

## Requirements

- **acadus-kb 1.1.0 or later** for a knowledge base in a folder, or **2.0.0 or later** when the
  project connects to a server or subscribes to shared knowledge bases. Acadus asks for 2.0.0 only
  in those cases and says which of them needs it. Install it as a tool:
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

## Ways to reach a knowledge base

**Settings > Tools > Acadus > Literature Knowledge Base > Connection** says how this project
reaches its knowledge base. It is saved for you in the project's IDE settings, not in
`.acadus/acadus.conf`, so a collaborator keeps their own.

| Connection | What it means | What works |
|---|---|---|
| **Local folder** (default) | A knowledge base folder on this machine, with acadus-kb run here. Everything on this page before this section | Everything |
| **Command** | acadus-kb runs somewhere else, through a command prefix: `docker exec -i roham-kb` or `ssh lab-box`. Acadus appends `acadus-kb --kb <path> -q ...`, where the path is the knowledge base's folder as that command sees it | Status, sync, add (DOIs, arXiv ids, and URLs; files on this machine are not visible there), pull, and the agent tools. No editor tab, since the web server would run inside the container or on the host, and no setup or link actions. Tokens for subscriptions must already be in the remote environment, because a prefix may not pass one on |
| **Server** | A knowledge base hosted on an org server: its address, the knowledge base's slug, and your access token | The hosted web UI in the editor tab, `acadus_kb_status`, and connecting agents to its MCP endpoint. Sync and add run on the server, from its web UI |

Acadus runs no shell for a command prefix: it splits the text the way a terminal would (quotes
group an argument that holds spaces) and starts the program directly.

## Connecting to a server

In the same settings group:

1. Enter the **Server address** (for example `https://kb.example.org`). Plain `http` is accepted
   for `localhost` only, since the token travels in a header.
2. Create a personal access token on the server's **My tokens** page and paste it into **Access
   token**. It goes to the IDE's password safe (the system keychain), under the service
   "Acadus" and the key `acadus.kb.pat:<server address>`, the same way an Overleaf token is
   kept. It is never written to a project file, logged, or put on a command line. A token limited to
   one knowledge base, or a read-only one, works for what it covers.
3. **Test connection** asks the server's `/api/me` who the token is and lists the knowledge bases
   it can read.

The field stays empty when a token is stored; typing in it replaces the stored token on Apply.
**Sign out** deletes the token from the keychain. One token serves every project that signs in to
the same address.

If the server answers 401 (the token expired or was revoked), Acadus keeps the stored token,
marks the server as rejected, and says so in the settings, in the tab, and in `acadus_kb_status`.
Paste a new token to clear the mark; a pull or a sign-in that succeeds clears it too. A server
that cannot be reached gets its own message and is never taken for a refused token.

## Subscribing to shared knowledge bases

With a signed-in server and a personal knowledge base in a local folder, **Refresh List** shows the
knowledge bases your token can read, with your role on each. Check the ones to follow and press
**Update Subscriptions** (apply your other changes first; it uses the saved address and token).

Subscribing adds one `[[upstreams]]` table per knowledge base to the personal knowledge base's
`acadus-kb.toml`:

```toml
[[upstreams]]
name = "hax"
url = "https://kb.example.org/kb/hax"
token_env = "ACADUS_PAT_KB_EXAMPLE_ORG"
```

acadus-kb has no command that adds a subscription, so Acadus edits the file itself: it appends the
table or removes its lines and leaves every comment and other line alone. It then runs
`acadus-kb upstreams`, which parses the whole file, and puts the original text back if acadus-kb
refuses the change. The layer name comes from the slug (a name that is taken gets `-2`).
`token_env` is `ACADUS_PAT_` plus the server's host, so `https://kb.example.org` becomes
`ACADUS_PAT_KB_EXAMPLE_ORG`; a terminal user can export the same variable and use the same file.
Commit the file if you like: it holds a variable name, never a token.

When Acadus runs `pull`, `contribute`, or the local web server for this knowledge base, it sets each
subscription's `token_env` variable to your stored token **in that process's environment only**,
and only for subscriptions on a server you signed in to. Every other call gets no token.

**Pull Subscribed Knowledge Bases** (or the `acadus_kb_pull` tool) fetches each subscription's
snapshot into `.acadus-kb/upstreams/<name>/`. It costs nothing and makes no model call. A pull
shows what happened per subscription: `pulled`, `stale` (the server refused the token or the knowledge
base is no longer readable, and the old mirror stays usable), or `offline`. Reads, including the agents'
search, then cover your own records and the mirrors; see the
[acadus-kb federation docs](https://didactic-adventure-wn74pkr.pages.github.io/federation.html).
Two personal knowledge bases, in two projects, can subscribe to the same shared one: each keeps its
own `[[upstreams]]` and mirror, and they share the one stored token.

Contributing a paper or a concept to a shared knowledge base is the `acadus_kb_contribute` tool,
which runs `acadus-kb contribute` once the installed acadus-kb has it; until then the tool says the
command is missing and sends nothing.

## Browsing

**Open Knowledge Base** shows the acadus-kb web UI in an editor tab: Today, papers, concepts,
challenges, contradictions, traversal, Ask, and the Review page for proposals. The tab starts the
knowledge base's web server in the background and follows the IDE theme; links to outside pages
open in your browser. The tab's toolbar has **Sync**, **Plan from idea**, **Reload**, **Open in Browser**, and **Help**.

**Plan from idea** works on the idea the tab shows (`Ideas`, then an idea): it drafts an implementation plan for that idea version, and the other actions are in **Tools > Acadus > Implementation**. With no idea on screen, it asks which idea. See [Implementation](implementation.md).

![The knowledge base tab](images/knowledge-base.png)

The server runs only while a tab shows it. Projects in the same IDE that use the same knowledge
base share one server; different knowledge bases get their own, on their own ports, so several
projects never see each other's papers. The tab is not reopened on restart.

### Hosted knowledge bases

With a server connection, **Open Knowledge Base** opens the hosted knowledge base's own web UI,
`<server>/kb/<slug>/`, in the same kind of tab. **Open Subscribed Knowledge Base…** (in the same
menu) opens any knowledge base the project subscribes to, in a tab of its own. Nothing starts on
this machine for either.

The tab adds `Authorization: Bearer <token>` to requests for the server's origin (scheme, host,
and port, compared exactly, and only over https or plain http to `localhost`). Requests to any
other origin get no header, and links that leave the origin open in your browser, which signs in
the usual way. The server asks for no CSRF token on a bearer request (only cookie and proxy
identities need one), so the page's saves work as they are. Before the tab loads, Acadus checks
the token with `/api/me` and that the token can read the knowledge base, and shows the
server's answer in the tab if it cannot. A token that is read-only can browse and cannot change
anything, as in a browser.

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

With a **server** connection, **Connect Agents to Knowledge Base** registers the hosted knowledge
base's MCP endpoint, `<server>/kb/<slug>/mcp`, with Claude Code at local scope, using
`claude mcp add --transport http`. The `Authorization` header it stores is
`Bearer ${ACADUS_PAT_<HOST>}`, a variable name that Claude Code fills in from its own environment
when it connects, so no token is in Claude's configuration or on the command line. Export that
variable (the steps name it) in the environment Claude Code starts in; `claude mcp list` warns
when it is missing. With a **command** connection, connect agents from a terminal
(`acadus-kb agent install claude --docker <container>` for a container).

New Claude Code sessions in the project pick it up. Collaborators run **Connect Agents to
Knowledge Base** once on their own machine. Run it again after moving the project or upgrading
acadus-kb; `acadus_kb_status` reports when it is due.

A user-wide acadus-kb server you registered yourself under another name stays visible in every
project, next to this one. Codex keeps its MCP servers user-wide only, so Acadus does not register
the knowledge base with Codex; see the acadus-kb documentation to do it by hand.

Agents connected to the IDE's MCP server also get `acadus_kb_*` tools for setup, showing a record
to you in the editor tab, the paid runs, pulling subscriptions, and contributing; see
[Agents](agents.md). `acadus_kb_status` reports the connection kind, the subscriptions with their
last pull, and the server (never the token).

## Troubleshooting

| Problem | Fix |
|---|---|
| "acadus-kb is not installed" | Install it with the command above, or set its path in the settings. An IDE started from the Dock may not see your shell's PATH; `~/.local/bin` is checked anyway |
| "acadus-kb 1.0.0 is too old" | `uv tool upgrade acadus-kb` |
| The tab says the server did not start | The message has acadus-kb's own error. **Retry** starts it again; `acadus-kb --kb <folder> serve web` in a terminal shows the full output |
| "another acadus-kb writer holds the lock" | A sync is already running, from the web UI, another IDE, or a terminal. Wait for it to finish |
| Agents do not see the knowledge base | Run **Connect Agents to Knowledge Base** and start a new Claude Code session; `/mcp` should list `acadus-kb` |
| A knowledge base in a Docker container | Do not point a local folder connection at a folder a container writes: acadus-kb's writer lock does not hold across the container boundary. Use a **Command** connection (`docker exec -i NAME`) so acadus-kb runs inside the container |
| "acadus-kb 1.1.0 is too old for a server connection or subscriptions" | These need 2.0.0 or later: `uv tool upgrade acadus-kb`. A project with one local folder keeps working with 1.1.0 |
| "rejected the access token: it may have expired or been revoked" | Create a new token on the server's My tokens page and paste it in the settings. The old one stays in the keychain until you replace it or sign out |
| "Could not reach https://..." | The server is down, the address is wrong, or the network is off. Mirrors you pulled earlier stay readable offline |
| "You are not signed in to https://..." | A subscription names a server that has no stored token on this machine. Enter the server address and a token in the settings |
| A pull says `stale` | The server refused the token, or the knowledge base was removed or you lost access. The previous mirror still answers searches; check the token and your role with the knowledge base's maintainers |
| "Your token cannot read '<slug>'" | The token is limited to another knowledge base, or your role there was removed |
| "acadus-kb did not accept the change to acadus-kb.toml, so it was undone" | acadus-kb read the edited file and refused an entry; the message has its reason. The file is as it was |
| The tool says `contribute` is missing | The installed acadus-kb has no `contribute` command yet. Nothing was sent |
| A tab for a hosted knowledge base shows a JSON error | The token is not accepted or cannot read that knowledge base. Reload after fixing it in the settings |

See also: [References](references.md), [Settings](settings.md), and acadus-kb's own
[getting started](https://didactic-adventure-wn74pkr.pages.github.io/getting-started.html),
[web UI](https://didactic-adventure-wn74pkr.pages.github.io/web-ui.html), and
[MCP server](https://didactic-adventure-wn74pkr.pages.github.io/mcp.html) pages.
