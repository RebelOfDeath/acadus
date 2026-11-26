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
  set another path in the setting `acadus.knowledgeBase.executablePath` (Settings editor, search
  "acadus"). acadus-kb needs Python 3.12 or later of its own; the project's interpreter is never
  used.
- **Claude Code** (`claude` on PATH, logged in) for the model-backed parts: syncing, adding papers,
  and the web UI's Ask view. Browsing and agent queries work without it.

Acadus runs acadus-kb in the workspace extension host. In a remote window (SSH, a dev container,
Codespaces) install acadus-kb and Claude Code on the remote machine. In a workspace you have not
trusted, Acadus starts no programs and ignores `acadus.knowledgeBase.executablePath` and
`acadus.knowledgeBase.command` until you trust the workspace.

## Setting one up

Run **Acadus: Set Up Literature Knowledge Base…** from the Command Palette, use the
**Set up…** link of the **Knowledge base** block in the Overview, or follow the optional step in
the Get Started walkthrough. The command is also in the Overview's **...** menu under
**Acadus > Literature Knowledge Base**. The project must be an Acadus project already; if it is not,
a prompt offers to initialize it first. A quick pick then asks you to (dismissing it cancels):

- **Create** a knowledge base in the project. It goes in `literature/`, or wherever
  `acadus.knowledge-base.path` in `.acadus/acadus.conf` points (a path relative to the project
  root). In a git repository it is created without a repository of its own, so its files are
  tracked with the rest of the project and a sync leaves its changes for you to commit.
- **Link** an existing knowledge base folder (one with `acadus-kb.toml`), chosen in a folder
  dialog. A folder inside the project is saved in `.acadus/acadus.conf` for everyone; one outside it
  is saved as the setting `acadus.knowledgeBase.externalPath` in the workspace settings.
  A linked knowledge base keeps its own git history.

Either way Acadus then connects Claude Code to it (see below) and adds the derived `.acadus-kb/`
folder (index, text cache, PDFs) to the workspace folder's `files.watcherExclude` and `search.exclude`,
in `.vscode/settings.json`. It adds one entry to each and keeps the entries you have; an entry for
the same pattern that you set, even to `false`, is left as it is.

## Ways to reach a knowledge base

The setting `acadus.knowledgeBase.connection` says how this workspace folder reaches its knowledge
base. It has the scope "workspace folder", so it lives in the workspace settings (`.vscode/settings.json`)
and a collaborator who does not share that file keeps their own.

| Connection | What it means | What works |
|---|---|---|
| **Local folder** (`folder`, the default) | A knowledge base folder on this machine, with acadus-kb run here. Everything on this page before this section | Everything |
| **Command** (`command`) | acadus-kb runs somewhere else, through a command prefix such as `docker exec -i roham-kb` or `ssh lab-box`, set in `acadus.knowledgeBase.command`. Acadus appends `acadus-kb --kb <path> -q ...`, where the path is the knowledge base's folder as that command sees it (`acadus.knowledgeBase.remoteRoot`) | Status, sync, add (DOIs, arXiv ids, and URLs; files on this machine are not visible there), pull, and the agent tools. No editor tab, since the web server would run inside the container or on the host, and no setup or link commands. Tokens for subscriptions must already be in the remote environment, because a prefix may not pass one on |
| **Server** (`server`) | A knowledge base hosted on an org server: its address (`acadus.knowledgeBase.serverUrl`), the knowledge base's slug (`acadus.knowledgeBase.serverSlug`), and your access token | The hosted web UI in the editor tab, `acadus_kb_status`, and connecting agents to its MCP endpoint. Sync and add run on the server, from its web UI |

Acadus runs no shell for a command prefix: it splits the text the way a terminal would (quotes
group an argument that holds spaces) and starts the program directly.

## Connecting to a server

1. Set `acadus.knowledgeBase.connection` to `server`, then enter the address in
   `acadus.knowledgeBase.serverUrl` (for example `https://kb.example.org`) and the slug in
   `acadus.knowledgeBase.serverSlug`. Plain `http` is accepted for `localhost` only, since the token
   travels in a header.
2. Create a personal access token on the server's **My tokens** page. Run **Acadus: Sign In to
   Knowledge Base Server…** and paste it into the input box. It goes to VS Code's secret storage
   (the system keychain), under the key `acadus.kb.pat:<server address>`, the same way an Overleaf
   token is kept. It is never written to a settings file, logged, or put on a command line. A token
   limited to one knowledge base, or a read-only one, works for what it covers.
3. Sign-in asks the server's `/api/me` who the token is, shows who you are signed in as, and counts
   the knowledge bases the token can read.

**Acadus: Sign Out of Knowledge Base Server…** deletes the token from the keychain and keeps your
subscriptions in `acadus-kb.toml`. One token serves every workspace on this machine that signs in to
the same address.

If the server answers 401 (the token expired or was revoked), Acadus keeps the stored token,
marks the server as rejected, and says so in the tab and in `acadus_kb_status`.
Sign in again with a new token to clear the mark; a pull or a sign-in that succeeds clears it too.
A server that cannot be reached gets its own message and is never taken for a refused token.

## Subscribing to shared knowledge bases

With a signed-in server and a personal knowledge base in a local folder, run **Acadus: Update
Knowledge Base Subscriptions…**. A multi-select quick pick lists the knowledge bases your token can
read as "name (slug, role)", with the ones you follow already ticked. Tick the ones to follow and
confirm; unticking one unsubscribes. The command reports how many you subscribed to and left.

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

**Acadus: Pull Subscribed Knowledge Bases** (or the `acadus_kb_pull` tool) fetches each subscription's
snapshot into `.acadus-kb/upstreams/<name>/`. It costs nothing and makes no model call. A pull
shows what happened per subscription: `pulled`, `stale` (the server refused the token or the knowledge
base is no longer readable, and the old mirror stays usable), or `offline`. Reads, including the agents'
search, then cover your own records and the mirrors; see the
[acadus-kb federation docs](https://didactic-adventure-wn74pkr.pages.github.io/federation.html).
Two personal knowledge bases, in two projects, can subscribe to the same shared one: each keeps its
own `[[upstreams]]` and mirror, and they share the one stored token.

Contributing a paper or a concept to a shared knowledge base is the `acadus_kb_contribute` tool,
which runs `acadus-kb contribute` once the installed acadus-kb has it; until then the tool says the
command is missing and sends nothing. There is no menu command for it.

## Browsing

**Acadus: Open Knowledge Base** shows the acadus-kb web UI in an editor tab: Today, papers, concepts,
challenges, contradictions, traversal, Ask, and the Review page for proposals. The tab starts the
knowledge base's web server in the background and follows the VS Code color theme; links to outside
pages open in your browser. The tab's toolbar has **Sync**, **Plan from idea**, **Trajectory**,
**Reload**, **Open in Browser**, and **Help**. A knowledge base on a server has no **Sync** button, since
syncing runs on the server. The buttons act on the knowledge base the tab shows, also in a window with
several folders. **Reload** and **Open in Browser** are also the commands
**Acadus: Reload Knowledge Base** and **Acadus: Open Knowledge Base in Browser**, and sit in the
editor title bar while the tab is active.

**Plan from idea** works on the idea the tab shows (`Ideas`, then an idea): it drafts an implementation plan for that idea version, and the other commands are in the Overview's **...** menu under **Acadus > Implementation**. With no idea on screen, it asks which idea. **Trajectory** opens the timeline of the idea on screen, or asks which idea. See [Implementation](implementation.md) and [Ideas and results](ideation.md#the-idea-trajectory).

The tab is a webview. A webview cannot add the access token to the requests of the page it shows, so
the extension host runs a small reverse proxy on `127.0.0.1` that adds the token and forwards each
request to the knowledge base's web server. VS Code exposes the proxy to the webview, so the tab also works in
a remote window. The proxy answers only to the tab that holds its session token, refuses requests
whose `Host` header does not name the machine, and drops the cookies and credentials of the page.

The server runs only while a tab shows it. Workspace folders in the same window that use the same knowledge
base share one server; different knowledge bases get their own, on their own ports, so several
projects never see each other's papers. Each VS Code window runs its own. The tab is not reopened when you reload the window.

### Hosted knowledge bases

With a server connection, **Acadus: Open Knowledge Base** opens the hosted knowledge base's own web UI,
`<server>/kb/<slug>/`, in the same kind of tab. **Acadus: Open Subscribed Knowledge Base…** opens any
knowledge base the project subscribes to, in a tab of its own, from a quick pick of "name (url)" rows.
The command appears in the Command Palette only when the project has a hosted knowledge base or a subscription to one. Nothing starts on
this machine for either.

The proxy adds `Authorization: Bearer <token>` to requests for the server's origin (scheme, host,
and port, compared exactly, and only over https or plain http to `localhost`). Requests to any
other origin get no header, and links that leave the origin open in your browser, which signs in
the usual way. The server asks for no CSRF token on a bearer request (only cookie and proxy
identities need one), so the page's saves work as they are. Before the tab loads, Acadus checks
the token with `/api/me` and that the token can read the knowledge base, and shows the
server's answer in the tab if it cannot. A token that is read-only can browse and cannot change
anything, as in a browser.

## Adding papers and syncing

- **Acadus: Add to Knowledge Base** in the Explorer's context menu adds the selected PDFs and `.bib`
  files (several at once). The entry appears when a knowledge base is present, the connection is not a server, and the
  selection holds a `.pdf` or `.bib` file. Papers that likely duplicate one already there are skipped.
- **Acadus: Sync Knowledge Base** runs acadus-kb over whatever is new or stale: the knowledge base's
  `inbox/`, Zotero if you enabled it in `acadus-kb.toml`, and cards whose prompt changed.

Both show acadus-kb's own estimate first (papers, cards, and cost) in a modal with a **Run** button, and stop starting model calls
at the budget in `acadus.knowledgeBase.budgetUsd` (default 5, in US dollars; a user setting). The cost depends on how many cards
acadus-kb has to compute and on the model, so read it from the estimate before you press **Run**.
Nothing syncs by itself.

To have the knowledge base follow your Zotero library, set `[sources.zotero]` in its
`acadus-kb.toml`; acadus-kb reads Zotero's database read-only. Its `source_ids.zotero` keys are
the same item keys the Zotero view shows.

## Agents

Setting up also connects Claude Code in this project:

- the `acadus-kb` skill in `.claude/skills/acadus-kb/`, which teaches an agent which tool answers
  what and how to cite claims as `[[<paper_id>#cN]]`;
- the knowledge base's own MCP server, named `acadus-kb`, registered at Claude Code's **local**
  scope: private to you and to this project directory, with the knowledge base's absolute path,
  so it is never committed and another project never sees it;
- a "Literature knowledge base" section in the project's `CLAUDE.md` pointing at the skill.

With a **server** connection, **Acadus: Connect Agents to Knowledge Base** registers the hosted knowledge
base's MCP endpoint, `<server>/kb/<slug>/mcp`, with Claude Code at local scope, using
`claude mcp add --transport http`. The `Authorization` header it stores is
`Bearer ${ACADUS_PAT_<HOST>}`, a variable name that Claude Code fills in from its own environment
when it connects, so no token is in Claude's configuration or on the command line. Export that
variable (the steps name it) in the environment Claude Code starts in; `claude mcp list` warns
when it is missing. With a **command** connection, connect agents from a terminal
(`acadus-kb agent install claude --docker <container>` for a container).

New Claude Code sessions in the project pick it up. Collaborators run **Acadus: Connect Agents to
Knowledge Base** once on their own machine. Run it again after moving the project or upgrading
acadus-kb; `acadus_kb_status` reports when it is due.

This command connects the project's knowledge base. **Acadus: Connect Agents** is a different command: it connects agents to the extension's own MCP server, described in [Agents](agents.md#connecting-an-agent).

A user-wide acadus-kb server you registered yourself under another name stays visible in every
project, next to this one. Codex keeps its MCP servers user-wide only, so Acadus does not register
the knowledge base with Codex; see the acadus-kb documentation to do it by hand.

Agents connected to the extension's MCP server also get `acadus_kb_*` tools for setup, showing a record
to you in the editor tab, the paid runs, pulling subscriptions, and contributing; see
[Agents](agents.md). `acadus_kb_status` reports the connection kind, the subscriptions with their
last pull, and the server (never the token).
<!-- verify: E7 -->

## Troubleshooting

| Problem | Fix |
|---|---|
| "acadus-kb is not installed" | Install it with the command above, or set its path in `acadus.knowledgeBase.executablePath`. VS Code started from the Dock or the Start menu may not see your shell's PATH; `~/.local/bin` is checked anyway. In a remote window the program must be on the remote machine. The message offers **Copy Install Command** |
| Nothing starts and the log says the workspace is not trusted | Trust the workspace (Workspaces: Manage Workspace Trust). Acadus starts no programs in an untrusted workspace |
| "acadus-kb 1.0.0 is too old" | `uv tool upgrade acadus-kb` |
| The tab says the server did not start | The message has acadus-kb's own error. **Retry** starts it again; `acadus-kb --kb <folder> serve web` in a terminal shows the full output |
| "another acadus-kb writer holds the lock" | A sync is already running, from the web UI, another window, or a terminal. Wait for it to finish |
| Agents do not see the knowledge base | Run **Acadus: Connect Agents to Knowledge Base** and start a new Claude Code session; `/mcp` should list `acadus-kb` |
| A knowledge base in a Docker container | Do not point a local folder connection at a folder a container writes: acadus-kb's writer lock does not hold across the container boundary. Use a **command** connection (`docker exec -i NAME`) so acadus-kb runs inside the container |
| "acadus-kb 1.1.0 is too old for a server connection or subscriptions" | These need 2.0.0 or later: `uv tool upgrade acadus-kb`. A project with one local folder keeps working with 1.1.0 |
| "rejected the access token: it may have expired or been revoked" | Create a new token on the server's My tokens page and run **Acadus: Sign In to Knowledge Base Server…** again. The old one stays in the keychain until you replace it or sign out |
| "Could not reach https://..." | The server is down, the address is wrong, or the network is off. Mirrors you pulled earlier stay readable offline |
| "You are not signed in to https://..." | A subscription names a server that has no stored token on this machine. Run **Acadus: Sign In to Knowledge Base Server…** |
| A pull says `stale` | The server refused the token, or the knowledge base was removed or you lost access. The previous mirror still answers searches; check the token and your role with the knowledge base's maintainers |
| "Your token cannot read '<slug>'" | The token is limited to another knowledge base, or your role there was removed |
| "acadus-kb did not accept the change to acadus-kb.toml, so it was undone" | acadus-kb read the edited file and refused an entry; the message has its reason. The file is as it was |
| The tool says `contribute` is missing | The installed acadus-kb has no `contribute` command yet. Nothing was sent |
| A tab for a hosted knowledge base shows a JSON error | The token is not accepted or cannot read that knowledge base. Reload the tab after signing in again |
<!-- verify: E6 -->

## Differences from PyCharm

- The tab is a webview behind a reverse proxy in the extension host (decision L8). PyCharm's browser component adds the token header itself.
- The connection settings are VS Code settings (`acadus.knowledgeBase.*`) in the Settings editor. `connection`, `remoteRoot`, `serverUrl`, and `serverSlug` are per workspace folder; `command`, `externalPath`, and `executablePath` are machine-overridable. The PyCharm settings page has buttons for **Test connection**, **Sign out**, **Refresh List**, and **Update Subscriptions**; VS Code has the commands **Sign In to Knowledge Base Server…**, **Test Knowledge Base Server Connection**, **Refresh Knowledge Base Server List**, **Sign Out of Knowledge Base Server…**, and **Update Knowledge Base Subscriptions…** instead, and the subscription list is a quick pick. **Test Knowledge Base Server Connection** checks the stored token without asking for one and says who you are signed in as, or that the server rejected the token; the server pickers also show each server's state ("Signed in as ...", "Token rejected"). **Refresh Knowledge Base Server List** lists the knowledge bases the token can read now and marks the subscribed ones. The **Acadus > Literature Knowledge Base** menu shows Sign In and Update Subscriptions only when the project has a knowledge base (Update Subscriptions not for a hosted one), and Test, Refresh and Sign Out only while a token is stored.
- A connection that is not filled in is reported when you change the setting and before a command uses it: a command connection without a command prefix, a server connection without an address or slug, a server address that is not an https address (http only for localhost). The message names what is missing; it does not say that acadus-kb is not installed.
- The external knowledge base path is a workspace setting, which lives in `.vscode/settings.json` when the folder is open. VS Code has no per-user project setting that stays out of that file. Keep the file out of git if you link a folder by an absolute path.
- Access tokens are stored in VS Code's secret storage under the same key as in PyCharm, and never imported by **Acadus: Import Settings from PyCharm…**: sign in again. The import does carry over the other knowledge base settings and the record of which project connected its agents.
- Every window runs its own web server and its own caches of acadus-kb's version and capabilities, one set per workspace folder.
- New: Set Up adds `.acadus-kb/` to the workspace folder's `files.watcherExclude` and `search.exclude`, which stands in for PyCharm's excluded folder.
- New: in an untrusted workspace the executable settings are ignored and nothing starts.

See also: [References](references.md), [Settings](settings.md), and acadus-kb's own
[getting started](https://didactic-adventure-wn74pkr.pages.github.io/getting-started.html),
[web UI](https://didactic-adventure-wn74pkr.pages.github.io/web-ui.html), and
[MCP server](https://didactic-adventure-wn74pkr.pages.github.io/mcp.html) pages.
