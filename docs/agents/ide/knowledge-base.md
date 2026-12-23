---
title: Knowledge base in the IDE
order: 270
description: How the JetBrains plugin and the VS Code extension set up, connect, browse, sync and share an acadus-kb literature knowledge base, and how they connect agents to it.
section: IDE plugins
---

A project can have a knowledge base of the papers behind it, built by acadus-kb. It does not have to be an Acadus project. acadus-kb turns papers into a graph of concepts, claims, open challenges and typed links between them, each backed by a quote from the paper that it checks against the text. The IDE opens that graph in an editor tab and connects the project's agents to it, so they can ground answers and manuscript claims in your literature. The knowledge base format, the command line and the server are described in the acadus-kb pages, starting at [Getting started](../kb/getting-started.md). This page covers the IDE side.

The knowledge base is optional. A project without one runs no acadus-kb code. A knowledge base that has the ideation extension can also hold the results of a project's runs, linked to the idea versions they tested ([Ideas and results](ideation.md)).

![The knowledge base tab in PyCharm](../../images/jetbrains/knowledge-base.png)

![The knowledge base tab in VS Code](../../images/vscode/kb/kb-tab-light.png)

## What the IDE does and does not do

The IDE hosts acadus-kb's own web UI in an editor tab: Today, papers, concepts, challenges, contradictions, traversal, Ask and the Review page for proposals. It has no search box, paper view or citation insertion of its own. Search, reading state and review happen in the tab, and agents query the knowledge base through its MCP server ([acadus-kb MCP](../kb/mcp.md)). Citation checks of a `.bib` file are a command of acadus-kb, `acadus-kb cite-check <file.bib>`, which both IDEs run as **Check Citations** ([References and Zotero](../manuscript/references-and-zotero.md#check-citations), [Citation check](../kb/citation-check.md)).

Acadus adds these actions around the tab:

| Action | PyCharm | VS Code command |
|---|---|---|
| Set up | Tools > Acadus > Literature Knowledge Base > Set Up Literature Knowledge Base | `acadus.knowledgeBase.setUp` |
| Open | Open Knowledge Base | `acadus.knowledgeBase.open` |
| Open a subscribed one | Open Subscribed Knowledge Base | `acadus.knowledgeBase.openHosted` |
| Sync | Sync Knowledge Base | `acadus.knowledgeBase.sync` |
| Add papers | Add to Knowledge Base (Project view context menu) | `acadus.knowledgeBase.add` (Explorer context menu) |
| Pull subscriptions | Pull Subscribed Knowledge Bases | `acadus.knowledgeBase.pull` |
| Connect agents | Connect Agents to Knowledge Base | `acadus.knowledgeBase.connectAgents` |
| Reload, open in browser | Tab toolbar | `acadus.knowledgeBase.reload`, `acadus.knowledgeBase.openInBrowser` |
| Sign in, sign out, subscriptions, test | Settings page buttons | `acadus.knowledgeBase.signIn`, `signOut`, `manageSubscriptions`, `testConnection`, `refreshList` |

In VS Code every command is prefixed `Acadus:` in the Command Palette. The VS Code Overview has a **Knowledge base** block with a **Set up...** link, and the Get Started walkthrough has an optional step for it. PyCharm has the **Knowledge base** line of the Overview and a step in its Get Started checklist.

## Requirements

- **acadus-kb 1.1.0 or later** for a knowledge base in a folder, or **2.0.0 or later** when the project connects to a server or subscribes to shared knowledge bases. Acadus asks for 2.0.0 only in those cases and says which one needs it. Install it as in [Getting started](../kb/getting-started.md). Acadus finds it on `PATH` or in `~/.local/bin`. Set another path in the Literature Knowledge Base settings (PyCharm) or `acadus.knowledgeBase.executablePath` (VS Code). acadus-kb has its own Python, 3.12 or later, and never uses the project's interpreter.
- **Claude Code** (`claude` on `PATH`, logged in) for the model-backed parts: syncing, adding papers and the Ask view of the web UI. Browsing and agent queries work without it.

In VS Code, Acadus runs acadus-kb in the workspace extension host. In a remote window (SSH, dev container, Codespaces) install acadus-kb and Claude Code on the remote machine. In an untrusted workspace Acadus starts no programs and ignores `acadus.knowledgeBase.executablePath` and `acadus.knowledgeBase.command` until you trust the workspace.

## Setting one up

Run **Set Up Literature Knowledge Base**. The folder does not have to be an Acadus project: the knowledge base commands, and the tools `acadus_kb_create` and `acadus_kb_link`, work in any folder and do not create a manifest or a manuscript. Plans, trajectories and results that link a knowledge base to a paper do need an Acadus project. Without one, the VS Code extension starts when you run one of its commands, so after you reopen the window run **Acadus: Open Knowledge Base** first. Sync, pull and the other knowledge base commands then appear in the Command Palette.

You choose between:

- **Create** a knowledge base in the project. It goes in `literature/`, or wherever `acadus.knowledge-base.path` in `.acadus/acadus.conf` points (relative to the project root). In a git repository it is created without a repository of its own, so its files are tracked with the project and a sync leaves its changes for you to commit.
- **Link** an existing knowledge base folder (one with `acadus-kb.toml`). A folder inside the project is saved in `.acadus/acadus.conf` for everyone (the file is created when the project has none, which does not make it an Acadus project). A folder outside it is saved for you only: PyCharm keeps it in the IDE's project settings, VS Code in the workspace setting `acadus.knowledgeBase.externalPath`, which lives in `.vscode/settings.json`, so keep that file out of git when you link an absolute path. A linked knowledge base keeps its own git history.

Either way Acadus then connects Claude Code to it ([Agents](#agents)) and keeps the derived `.acadus-kb/` folder (index, text cache, PDFs) out of indexing. PyCharm excludes the folder. VS Code adds one entry each to `files.watcherExclude` and `search.exclude` of the workspace folder and leaves an entry for the same pattern that you already set as it is.

## Ways to reach a knowledge base

The connection says how the project reaches its knowledge base. PyCharm keeps it in **Settings > Tools > Acadus > Literature Knowledge Base > Connection**. VS Code keeps it in `acadus.knowledgeBase.connection` (per workspace folder). Neither writes it to `.acadus/acadus.conf`, so a collaborator keeps their own. A connection that is not filled in (a command without a prefix, a server without an address or slug, an address that is not https) is reported when you change the setting and before a command uses it.

| Connection | What it means | What works |
|---|---|---|
| **Local folder** (`folder`, default) | A knowledge base folder on this machine, with acadus-kb run here | Everything |
| **Command** (`command`) | acadus-kb runs somewhere else through a command prefix such as `docker exec -i roham-kb` or `ssh lab-box` (VS Code: `acadus.knowledgeBase.command`). Acadus appends `acadus-kb --kb <path> -q ...`, where the path is the folder as that command sees it (`acadus.knowledgeBase.remoteRoot`) | Status, sync, add (DOIs, arXiv ids and URLs, since files on this machine are not visible there), pull and the agent tools. No editor tab and no set-up or link actions. Tokens for subscriptions must already be in the remote environment |
| **Server** (`server`) | A knowledge base hosted on an org server: its address (`acadus.knowledgeBase.serverUrl`), its slug (`acadus.knowledgeBase.serverSlug`) and your access token | The hosted web UI in the editor tab, `acadus_kb_status`, and connecting agents to its MCP endpoint. Sync and add run on the server from its web UI |

Acadus runs no shell for a command prefix. It splits the text as a terminal would (quotes group an argument that holds spaces) and starts the program directly. Server setup is in [Server](../kb/server.md).

## Connecting to a server

1. Enter the **server address**, for example `https://kb.example.org` (VS Code: set the connection to `server`, then `acadus.knowledgeBase.serverUrl` and `acadus.knowledgeBase.serverSlug`). Plain `http` is accepted for `localhost` only, since the token travels in a header.
2. Create a personal access token on the server's **My tokens** page. In PyCharm paste it into **Access token**. In VS Code run **Acadus: Sign In to Knowledge Base Server...** and paste it into the input box. The token goes to the IDE's secret store (the system keychain) under the key `acadus.kb.pat:<server address>`, as an Overleaf token does. It is never written to a project or settings file, logged or put on a command line. A token limited to one knowledge base, or a read-only one, works for what it covers. VS Code never imports tokens from PyCharm: sign in again.
3. **Test connection** (PyCharm) or the sign-in itself (VS Code) asks the server's `/api/me` who the token is and lists the knowledge bases it can read.

**Sign out** deletes the token from the keychain and keeps your subscriptions in `acadus-kb.toml`. One token serves every project on this machine that signs in to the same address.

If the server answers 401, Acadus keeps the stored token, marks the server as rejected and says so in the tab and in `acadus_kb_status`. A new token, or a pull or sign-in that succeeds, clears the mark. A server that cannot be reached gets its own message and is never taken for a refused token.

## Subscribing to shared knowledge bases

With a signed-in server and a personal knowledge base in a local folder, list the knowledge bases your token can read, tick the ones to follow and apply. In PyCharm that is **Refresh List** and **Update Subscriptions** on the settings page (apply your other changes first, since it uses the saved address and token). In VS Code it is **Acadus: Update Knowledge Base Subscriptions...**, a multi-select quick pick that lists "name (slug, role)" with the followed ones ticked. Unticking one unsubscribes.

Subscribing adds one `[[upstreams]]` table per knowledge base to the personal `acadus-kb.toml`:

```toml
[[upstreams]]
name = "hall"
url = "https://kb.example.org/kb/hall"
token_env = "ACADUS_PAT_KB_EXAMPLE_ORG"
```

acadus-kb has no command that adds a subscription, so Acadus edits the file itself. It appends the table or removes its lines and leaves every comment and other line alone, then runs `acadus-kb upstreams`, which parses the whole file, and puts the original text back if acadus-kb refuses the change. The layer name comes from the slug (a taken name gets `-2`). `token_env` is `ACADUS_PAT_` plus the server's host. A terminal user can export the same variable and use the same file. You can commit the file, since it holds a variable name and never a token.

When Acadus runs `pull`, `contribute` or the local web server for the knowledge base, it sets each subscription's `token_env` variable to your stored token in that process's environment only, and only for subscriptions on a server you signed in to. Every other call gets no token.

**Pull Subscribed Knowledge Bases**, or the `acadus_kb_pull` tool, fetches each subscription's snapshot into `.acadus-kb/upstreams/<name>/`. A pull costs nothing and makes no model call. It reports per subscription `pulled`, `stale` (the server refused the token or the knowledge base is no longer readable, and the old mirror stays usable) or `offline`. Reads, including the agents' search, then cover your own records and the mirrors ([Federation](../kb/federation.md)). Two projects can follow the same shared knowledge base. Each keeps its own `[[upstreams]]` and mirror and they share the one stored token.

Contributing a paper or concept to a shared knowledge base is the `acadus_kb_contribute` tool, which runs `acadus-kb contribute`. There is no menu command for it. An installed acadus-kb without that command makes the tool say so and send nothing.

## Browsing

**Open Knowledge Base** shows the web UI in an editor tab. The tab starts the knowledge base's web server in the background, follows the IDE theme and opens links to outside pages in your browser. Its toolbar has **Sync**, **Plan from idea**, **Reload**, **Open in Browser** and **Help**. VS Code adds **Trajectory**, and a knowledge base on a server has no **Sync** button since syncing runs on the server. The buttons act on the knowledge base the tab shows, also in a VS Code window with several folders.

**Plan from idea** works on the idea the tab shows (Ideas, then an idea) and drafts an implementation plan for that idea version. With no idea on screen it asks which one. **Trajectory** opens the timeline of the idea on screen. See [Implementation plans](implementation-plans.md) and [Ideas and results](ideation.md).

The server runs only while a tab shows it. Projects (VS Code: workspace folders of one window) that use the same knowledge base share one server. Different knowledge bases get their own servers on their own ports, so projects never see each other's papers. The tab is not reopened on restart or window reload.

In PyCharm the tab is a JCEF browser that adds the token header itself. In VS Code the tab is a webview, which cannot add headers to the page's requests, so the extension host runs a small reverse proxy on `127.0.0.1` that adds the token and forwards each request to the web server. The proxy answers only to the tab that holds its session token, refuses requests whose `Host` header does not name the machine and drops the cookies and credentials of the page. VS Code exposes the proxy to the webview, so the tab also works in a remote window.

### Hosted knowledge bases

With a server connection, **Open Knowledge Base** opens the hosted knowledge base's web UI, `<server>/kb/<slug>/`, in the same kind of tab. **Open Subscribed Knowledge Base...** opens any subscription in a tab of its own (in VS Code from a quick pick of "name (url)" rows, listed in the Command Palette only when the project has a hosted knowledge base or a subscription). Nothing starts on this machine for either.

The tab adds `Authorization: Bearer <token>` to requests for the server's origin (scheme, host and port, compared exactly, and only over https or plain http to `localhost`). Requests to any other origin get no header, and links that leave the origin open in your browser. The server asks for no CSRF token on a bearer request, so the page's saves work. Before the tab loads, Acadus checks the token with `/api/me` and that it can read the knowledge base, and shows the server's answer in the tab when it cannot. A read-only token can browse and cannot change anything.

## Adding papers and syncing

- **Add to Knowledge Base** adds the selected PDFs and `.bib` files (several at once). In VS Code the entry appears when a knowledge base is present, the connection is not a server and the selection holds a `.pdf` or `.bib`. Papers that likely duplicate one already there are skipped.
- **Sync Knowledge Base** runs acadus-kb over whatever is new or stale: the knowledge base's `inbox/`, Zotero if you enabled it in `acadus-kb.toml`, and cards whose prompt changed.

Both show acadus-kb's estimate first (papers, cards and cost) and stop starting model calls at the budget (PyCharm: **Budget per sync or add**; VS Code: `acadus.knowledgeBase.budgetUsd`; both default to 5 US dollars). The cost depends on how many cards acadus-kb has to compute and on the model, so read the estimate before you confirm. Nothing syncs by itself. Agents get the same two steps as `acadus_kb_plan_sync` and `acadus_kb_sync`, `acadus_kb_plan_add` and `acadus_kb_add`, and may lower the budget for one run but never raise it.

To have the knowledge base follow your Zotero library, set `[sources.zotero]` in its `acadus-kb.toml`. acadus-kb reads Zotero's database read-only, and its `source_ids.zotero` keys are the item keys the Zotero tab shows ([References and Zotero](../manuscript/references-and-zotero.md)).

## Agents

Setting up connects Claude Code in this project:

- the `acadus-kb` skill in `.claude/skills/acadus-kb/`, which teaches an agent which tool answers what and how to cite claims as `[[<paper_id>#cN]]`;
- the knowledge base's own MCP server, named `acadus-kb`, registered at Claude Code's **local** scope. It is private to you and this project directory and holds the knowledge base's absolute path, so it is never committed and another project never sees it;
- a "Literature knowledge base" section in the project's `CLAUDE.md` that points at the skill.

With a **server** connection, **Connect Agents to Knowledge Base** registers the hosted MCP endpoint, `<server>/kb/<slug>/mcp`, with `claude mcp add --transport http`. The `Authorization` header it stores is `Bearer ${ACADUS_PAT_<HOST>}`, a variable name that Claude Code fills in from its own environment when it connects, so no token is in Claude's configuration or on a command line. Export that variable in the environment Claude Code starts in. `claude mcp list` warns when it is missing. With a **command** connection, connect agents from a terminal (`acadus-kb agent install claude --docker <container>` for a container).

New Claude Code sessions in the project pick the server up. Collaborators run **Connect Agents to Knowledge Base** once on their own machine. Run it again after moving the project or upgrading acadus-kb. `acadus_kb_status` reports when it is due. A user-wide acadus-kb server that you registered yourself under another name stays visible next to this one. Codex keeps its MCP servers user-wide only, so Acadus does not register the knowledge base with it. See [acadus-kb agents](../kb/agents.md) to do it by hand.

In VS Code, **Connect Agents to Knowledge Base** is a different command from **Acadus: Connect Agents**, which connects agents to the extension's own MCP server ([MCP tools](mcp-tools.md#how-the-server-starts-and-how-an-agent-connects)). Agents that use that server also get the `acadus_kb_*` tools: status, set-up, opening a record in the editor tab, the paid runs with their free estimates, pulling and contributing ([MCP tools](mcp-tools.md#knowledge-base)). `acadus_kb_status` reports the connection kind, the subscriptions with their last pull, and the server, never the token.

## Troubleshooting

| Problem | Fix |
|---|---|
| "acadus-kb is not installed" | Install it ([Getting started](../kb/getting-started.md)) or set its path in the settings. An IDE started from the Dock or Start menu may not see your shell's `PATH`, and `~/.local/bin` is checked anyway. In a VS Code remote window the program must be on the remote machine. The VS Code message offers **Copy Install Command** |
| Nothing starts and the log says the workspace is not trusted (VS Code) | Trust the workspace. Acadus starts no programs in an untrusted workspace |
| "acadus-kb 1.0.0 is too old" | `uv tool upgrade acadus-kb` |
| "acadus-kb 1.1.0 is too old for a server connection or subscriptions" | These need 2.0.0 or later. A project with one local folder keeps working with 1.1.0 |
| The tab says the server did not start | The message has acadus-kb's own error. **Retry** starts it again. `acadus-kb --kb <folder> serve web` in a terminal shows the full output |
| "another acadus-kb writer holds the lock" | A sync is already running, from the web UI, another IDE window or a terminal. Wait for it to finish |
| Agents do not see the knowledge base | Run **Connect Agents to Knowledge Base** and start a new Claude Code session. `/mcp` should list `acadus-kb` |
| A knowledge base in a Docker container | Do not point a local folder connection at a folder a container writes, because acadus-kb's writer lock does not hold across the container boundary. Use a command connection (`docker exec -i NAME`) |
| "rejected the access token: it may have expired or been revoked" | Create a new token on the server's My tokens page and enter it again. The old one stays in the keychain until you replace it or sign out |
| "Could not reach https://..." | The server is down, the address is wrong or the network is off. Mirrors you pulled earlier stay readable offline |
| "You are not signed in to https://..." | A subscription names a server that has no stored token on this machine. Enter the address and a token (VS Code: **Sign In to Knowledge Base Server**) |
| A pull says `stale` | The server refused the token, or the knowledge base was removed or you lost access. The previous mirror still answers searches. Check the token and your role with the knowledge base's maintainers |
| "Your token cannot read '`<slug>`'" | The token is limited to another knowledge base, or your role there was removed |
| "acadus-kb did not accept the change to acadus-kb.toml, so it was undone" | acadus-kb read the edited file and refused an entry. The message has its reason and the file is as it was |
| The tool says `contribute` is missing | The installed acadus-kb has no `contribute` command yet. Nothing was sent |
| A hosted tab shows a JSON error | The token is not accepted or cannot read that knowledge base. Reload the tab after fixing the token |

More on the settings is in [Settings](settings.md). The acadus-kb side has its own pages: [Getting started](../kb/getting-started.md), [Web UI](../kb/web-ui.md), [MCP server](../kb/mcp.md) and [Troubleshooting](../kb/troubleshooting.md).
