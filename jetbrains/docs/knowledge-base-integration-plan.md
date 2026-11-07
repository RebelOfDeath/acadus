---
title: Knowledge Base Integration Plan
---

# Knowledge Base Integration Plan

**Written:** 2026-10-04, against Acadus 0.1.0 and acadus-kb 1.0.0. Section 10 was added on 2026-10-16 for acadus-kb's multi-tenancy work (org servers, subscriptions); it replaces the decisions and non-goals marked "superseded" below.
**Context:** [Acadus Vision](vision.md)
**Status (2026-10-18):** phases 0 and 1 and section 10 are on `main` (section 10 in #69). Phase 2 (manuscript bridges) and phase 3 are not started. Ideation, the consumer phase 3 names, is now being designed as an optional acadus-kb extension (see the vision note).

This plan makes [acadus-kb](https://github.com/JetBrains-Research/acadus-kb) an optional part of Acadus. A project can start or link a knowledge base, browse it in an editor tab, and give its agents that knowledge base and no other. Projects that never turn it on pay nothing: no process, no startup work, no UI beyond one "Get started" entry.

## 1. What acadus-kb is, in the terms that matter here

| Fact | Where | Consequence for the plugin |
|---|---|---|
| A knowledge base is a folder with `acadus-kb.toml`, Markdown records, `registry/`, `proposals/`, `inbox/`, and derived state in `.acadus-kb/` | `docs/architecture.md` | It can live inside the project and be tracked by the project's git. `.acadus-kb/` is already ignored by the folder's own `.gitignore` |
| Root discovery walks **up** from the cwd, or takes `--kb` / `ACADUS_KB_ROOT` | `kb.py:31-39` | An agent started at the project root never finds `<project>/literature/acadus-kb.toml` by itself. Always pass `--kb <absolute path>` |
| `serve mcp` is a stdio server over one knowledge base; 9 read tools, 2 narrow writes (`mark`, `propose`), `kb://` resources | `docs/mcp.md` | Agents get the full KB surface from the native server; Acadus does not need to re-implement it |
| `serve web` defaults to port 8421, binds 127.0.0.1, and needs a token as cookie `acadus_token` or header `X-Acadus-Token`. The cookie wins when both are present | `web.py:543-547, 726-738` | Several knowledge bases mean several servers on several ports. Cookies are not isolated by port, so two servers on 127.0.0.1 overwrite each other's cookie (see U1) |
| The UI is a hash-routed single page: `#/paper/<id>`, `#/concept/<slug>`, `#/challenge/<slug>`; theme lives in `localStorage["acadus-theme"]` | `assets/web/app.js:1190-1221` | Deep links from the IDE into a record, and theme sync by script injection, need no upstream change |
| Writes take a lock file with stale-pid detection; staged writes land only after validation | `kb.py:298-330`, `docs/architecture.md` | Killing a sync on project close is safe. Two writers (web UI job and IDE sync) produce a clear lock error to surface |
| `sync` auto-commits only when the KB root itself has `.git` | `team.py:40-42`, `kb.py:103` | An in-project KB initialized with `--no-git` leaves its changes for the user to commit with the rest of the project |
| Model-backed stages go through `claude -p`; a card costs about $0.25; `sync --plan` estimates cost; `--budget-usd` caps a run | `docs/configuration.md`, `docs/cli.md` | Nothing may run a sync without showing the plan first. Never sync on startup or on file changes |
| `agent install claude --scope project` copies the skill and runs `claude mcp add --scope project`, which writes an **absolute** path into the committed `.mcp.json` | `agents.py:58-86` | Acadus needs a per-user, per-project registration instead (see U2) |
| Python 3.12+, installed with `uv tool install` from an internal repo | `README.md` | Acadus never installs it into the project interpreter. It locates the `acadus-kb` executable and shows the install command when missing |

## 2. Principles and non-goals

- **Opt-in and lazy.** A project with no knowledge base runs no acadus-kb code. A project with one spawns the web server only when its tab opens, and agents spawn their own MCP server per session.
- **acadus-kb stays the authority** for papers, concepts, claims, and the pipeline. Acadus adds IDE placement, project scoping, and bridges to the manuscript. No Kotlin reimplementation of acadus-kb logic.
- **One registration path per agent surface.** KB read tools reach agents through the native acadus-kb MCP server. The IDE MCP server gets only the tools that need the IDE: status, setup, opening a record for the user, and the paid operations behind a confirmation.
- **Small upstream changes beat plugin workarounds** when they fix a real acadus-kb limitation for every user (both repositories have the same owner).
- **Non-goals for this plan:** bundling Python or acadus-kb, a Swing rewrite of the web UI, Codex per-project isolation, Remote Development, and ideation itself. (Docker-hosted and team-server knowledge bases were a non-goal here until 2026-10-16; section 10 builds them.)

## 3. Upstream changes in acadus-kb (phase 0)

| Id | Change | Why |
|---|---|---|
| U1 | Accept the request when either the cookie or the header matches (`web.py:546`), and name the cookie per port, for example `acadus_token_8421` | Two knowledge bases open at once (two IDE projects, or the IDE plus a browser) currently log each other out. Needed for the browser fallback too |
| U2 | `agent install claude --scope local`: skill into `./.claude/skills/acadus-kb`, server through `claude mcp add --scope local` | Local scope is private to the user and keyed to the project directory, so an absolute `--kb` path is correct there and never committed |
| U3 | `add --plan`, mirroring `sync --plan` (the web UI already has `POST /api/plan`) | "Add to knowledge base" from the IDE should show its cost before it spends anything |
| U4 (optional) | `serve web` prints one machine-readable ready line with port and token as JSON, like every other command's last line | Cleaner readiness detection than polling `/healthz` |

## 4. Architecture in the plugin

New code, following existing layering (`adapters/` for processes, `engine/` for services, `ui/`, `actions/`, `mcp/`):

| Component | Kind | Responsibility |
|---|---|---|
| `adapters/kb/AcadusKbCli` | plain class | Locate the executable (setting, then PATH, then `~/.local/bin/acadus-kb`), check `--version` against a minimum, run a command with `--kb <root> -q`, parse the final JSON line. Run-to-completion through `CapturingProcessHandler`, like `ClaudeCli` |
| `engine/kb/KnowledgeBaseService` | `@Service(PROJECT)`, `Disposable` | Resolve this project's KB root, report status (configured, found, version, counts), hold this project's lease on a web server, release it on dispose |
| `adapters/kb/KbWebServerRegistry` | `@Service(APP)`, `Disposable` | One `serve web` process per canonical KB root (real path), shared by every project in this IDE that points at it. Reference-counted leases, a free port chosen per server, a random token per launch kept in memory only. Stops a server when its last lease ends and every server on IDE shutdown, killing the process tree, since Ask and sync jobs spawn `claude` and `acadus-kb` children. This is the plugin's first long-lived child process, so it gets its own tests |
| `ui/kb/KnowledgeBaseEditor` + provider | `FileEditorProvider` over a non-persistent virtual file | A `JBCefBrowser` editor tab titled with the KB's name. Injects `X-Acadus-Token` for requests to its own origin only, opens every other URL in the system browser, sets `acadus-theme` from the IDE theme and follows theme changes, and navigates to `#/paper/<id>` and friends on request. Falls back to the system browser when `JBCefApp.isSupported()` is false. The tab is not restored on reopen, so a project restart starts no server |
| `actions/kb/*` | actions | Create or Link Knowledge Base, Open Knowledge Base, Sync Knowledge Base (plan, confirm, run), Add to Knowledge Base on `.pdf`/`.bib` files in the Project view |
| `mcp/KnowledgeBaseToolset` + `KnowledgeBaseOps` | toolset in `acadus-mcp.xml` | See section 6 |
| `GetStartedPanel` entry | UI | "Start a literature knowledge base (optional)", dismissible like the other entries |

### Configuration

| Setting | Scope and storage | Notes |
|---|---|---|
| `acadus.knowledge-base.path` | committed, `.acadus/acadus.conf`; default `literature` in `reference.conf` | Where the in-project KB lives, relative to the project root. The KB is on when `acadus-kb.toml` exists there, so the default costs one file check and nothing more |
| external KB path | per user, `.idea/acadus.xml` (`AcadusProjectSettings`) | Absolute paths are machine-specific and must not be committed. Overrides the HOCON key |
| `acadus-kb` executable path | IDE, `AcadusSettings` | Default `acadus-kb`, next to the Claude CLI path |
| sync budget | IDE, `AcadusSettings` | Passed as `--budget-usd`; default to something modest such as $5 |

### Setup flows

1. **Create inside the project** (default `literature/`): `acadus-kb init <dir> --name <project name> --no-git` when the project is a git repository, so the KB is tracked with the code and sync does not auto-commit (`team.py:41`). Then mark `<dir>/.acadus-kb/` excluded in the module so caches and PDFs stay out of indexing, write the HOCON key, and run `doctor`.
2. **Link an existing knowledge base**: choose a folder containing `acadus-kb.toml`; store the path per user. That KB keeps its own git repository and auto-commit.
3. **Connect agents** (part of 1 and 2, and available on its own): `acadus-kb --kb <root> agent install claude --scope local`, run with the project base dir as cwd (needs U2). This puts the `acadus-kb` skill in the project's `.claude/skills/acadus-kb/`. Acadus then appends a short "Literature knowledge base" section to the project's `CLAUDE.md` pointing at that skill, through the scaffolder's idempotent `appendFile`. It records the acadus-kb version so a later upgrade can refresh the skill copy.

## 5. Multiple projects and other edge cases

### Isolation, surface by surface

| Surface | How it stays scoped to the right project |
|---|---|
| IDE MCP server (one per IDE, shared by all open projects) | The platform resolves the project per call: the `projectPath` parameter it adds to every tool, then `IJ_MCP_SERVER_PROJECT_PATH`, then the only open project, and otherwise it errors with "No exact project is specified while multiple projects are opened". `KnowledgeBaseOps` receives that `Project` and looks up its KB. Nothing new is needed |
| Native acadus-kb MCP server (one stdio process per agent session) | Registered at Claude Code local scope, keyed to the project directory, with `--kb <absolute root>`. Every project uses the same server name `acadus-kb`, so the skill's tool names are stable and a user-scope server with that name is shadowed (Claude Code resolves local before project before user) |
| Web servers | One per KB root per IDE, on its own free port with its own token; two projects linking one KB share a server and a port; a separate KB gets a separate server. Never use 8421, which a user may be running by hand |
| Browser state | With U1 each server's cookie has its own name; in JCEF the plugin injects the header and never relies on the cookie. `localStorage` is per origin, so theme injection runs on every load |
| Editor tabs | Each project window has its own tab titled with its KB's name, so two windows are easy to tell apart |

### Edge cases

| Case | Behaviour |
|---|---|
| A user-scope KB server with a different name (this machine has `roham-kb`) is visible in every project | Cannot be shadowed. `acadus_kb_status` and the setup dialog list user-scope acadus-kb registrations and warn that agents will see both |
| Codex | Its MCP config is user-wide only (`agents.py:83`), so per-project isolation is impossible. Acadus does not register Codex; the docs show the manual command with a distinct `--name` |
| Claude Code started in a subdirectory of the project | Local scope is keyed to a directory; verify during implementation that a session started below the project root still sees it, and document the result |
| Project moved or renamed on disk | The local-scope registration points at the old key. Status detects the mismatch and offers to reconnect |
| Two IDE instances on the same KB, or the CLI running alongside | Each IDE runs its own web server; reads are safe, writes are serialized by the writer lock, and its error message is shown as is |
| Sync from the IDE while the web UI runs a job | Same lock; surface the message with the holding command and time |
| Project closes during a sync or an Ask | Kill the process tree. Staged writes mean committed files stay intact and the stale lock is reclaimed on the next run (`kb.py:312`) |
| KB folder deleted, unmounted, or a collaborator lacks the external KB | Status "not found", no startup errors, a Relink action. A collaborator with an in-project KB gets the files through git; the index is rebuilt on first use (`web.py:730`), with progress shown |
| `acadus-kb` missing, too old, or no Python 3.12 | KB actions show the `uv tool install` command and a link to the docs; nothing else in Acadus changes. The project interpreter is never used |
| `claude` missing or not logged in | Browsing and MCP reads still work, since they need no model. Sync, Add, Heal, and Ask report the `doctor` result |
| Costs | No sync on startup, on save, or on VFS events. Every IDE-triggered sync or add shows the plan's cost first and runs under the budget setting |
| KB files changed by the web UI or CLI | An in-project KB is under the IDE's file watcher; an external KB gets an async VFS refresh when its tab gains focus and after IDE-started jobs finish |
| Nested git repository | Avoided by `--no-git` for in-project KBs. A user who wants a separate KB repository uses Link, and Git4Idea shows it as its own root |
| JCEF unsupported | Open the KB in the system browser with the `?token=` URL; U1 keeps several KBs working there |
| Files dropped onto the JCEF page | Drag and drop from the OS into JCEF may not reach the page; check it during implementation. The Project view action covers adding files either way |
| Long MCP calls | Sync and add run through `acadusTask`, so cancelling the call cancels the run; `docs/agents.md` already covers `MCP_TOOL_TIMEOUT` |
| Docker-hosted or team-server KB | Superseded by section 10. Host processes still must not run against a folder a container writes (acadus-kb `docs/deployment.md`), and the plugin cannot detect that (a container's lock pid looks dead from the host), so the docs warn about it. The connection types in section 10 are the supported way: a command prefix such as `docker exec -i NAME` runs acadus-kb inside the container, and a server connection uses the org server |
| Remote Development, Windows | Untested; acadus-kb's Windows support is unverified. Gate behind a clear message until checked |

## 6. Agent tools on the IDE MCP server

`KnowledgeBaseToolset`, following `ReferencesToolset` (thin toolset, plain `KnowledgeBaseOps`, `@Serializable` results, concatenated `@McpDescription` constants):

| Tool | What it does | Confirmation |
|---|---|---|
| `acadus_kb_status` | Configured or not, root, found, acadus-kb version, counts, open proposals, whether agents are connected, conflicting registrations | none |
| `acadus_kb_init` / `acadus_kb_link` | The setup flows above | yes |
| `acadus_kb_connect_agents` | Flow 3 | yes |
| `acadus_kb_open` | Show a paper, concept, challenge, or view to the user in the KB tab | none |
| `acadus_kb_sync_plan`, `acadus_kb_sync` | Plan, then run under the budget | sync: yes |
| `acadus_kb_add` | Add DOIs, arXiv ids, or project files; plan first (U3) | yes |

`acadus_status` gains a knowledge base section. KB read tools stay on the native server. If a client turns up that can only reach the IDE server (and so cannot get a per-project registration), a single passthrough tool to a per-project `serve mcp` child is the fallback, since the IDE server already scopes calls by project.

## 7. Phases

**Phase 0, upstream.** U1 to U3 in acadus-kb, released as 1.1.0, which becomes the plugin's minimum version. Done on acadus-kb branch `fix/multi-kb-integration`.

**Phase 1, connect and browse.** `AcadusKbCli`, `KnowledgeBaseService`, `KbWebServerRegistry`, the editor tab, the setup flows, Sync and Add actions, the toolset, settings, and a user doc `docs/knowledge-base.md` plus updates to `docs/agents.md`, `docs/settings.md`, and `CHANGELOG.md`. Tests: CLI output parsing with a scripted executable, registry lease counting and shutdown, root resolution precedence, toolset registration (extend `AcadusMcpToolRegistrationTest`), and an opt-in integration test against a real `acadus-kb init` in the style of `*AgentIntegrationTest`.

**Phase 2, manuscript bridges.** These are where the integration adds value neither tool has alone:
- Map `.bib` entries to KB papers by DOI, arXiv id, or Zotero item key (one `acadus-kb sql` query, cached until `index.sqlite` changes).
- On `\cite{key}`: hover with the KB summary, reading status, and top claims, plus "Open in knowledge base" (TeXiFy-gated, in `acadus-texify.xml` like the other LaTeX PSI features).
- An inspection, on only when a KB is configured: a cited paper with a DOI that is not in the KB, with the quick fix "Add to knowledge base".
- The Zotero tab: "Add to knowledge base" and "Open in knowledge base" per item, since Acadus's Zotero item keys are acadus-kb's `source_ids.zotero`.
- The KB section in `CLAUDE.md` tells writing agents to check claims against the KB and cite claim ids.

**Phase 3, later.** A literature support check: for each sentence with `\cite{k}`, ask whether `k`'s KB claims support it, extending today's ARS check (existence only, `ClaimGroundingService.checkCitations`) to support. The IDE passthrough if needed. The KB becomes the literature source for acadus-ideation. (Remote and container connections moved to section 10.)

## 8. Effect on the product backlog

acadus-kb already delivers much of the literature track in `product-backlog.md`: evidence with source spans (P1.4: every link carries a quote and location), a claim store with stable ids (part of P1.5), a reading queue with reasons (part of P1.3), and the indexed store of architecture enabler 6. Those items become "integrate acadus-kb" in place of new builds, in line with the backlog's own "integrate before rebuilding" principle. Zotero stays the library authority (P1.1), and the inventory line "Literature: None beyond citation checking" is now out of date.

## 9. Decisions

Settled on 2026-10-04:

1. A knowledge base belongs to an Acadus project (one with `.acadus/`). It is offered from the Get Started panel and the Acadus actions; literature-first projects are revisited with ideation.
2. One knowledge base per project. acadus-kb had no multi-tenancy then, so a list would have added nothing. **Superseded on 2026-10-16** (section 10): one personal knowledge base plus any number of subscribed shared ones.
3. The in-project folder defaults to `literature/` and is configurable through `acadus.knowledge-base.path`.
4. Projects with a knowledge base get the `acadus-kb` skill in `.claude/skills/` and a section in `CLAUDE.md` (setup flow 3).

## 10. Connections and subscriptions (multi-tenancy, 2026-10-16)

acadus-kb 2.0.0 adds an org server that hosts shared knowledge bases, personal access tokens (PATs), `[[upstreams]]` subscriptions with `acadus-kb pull`, and a hosted web UI at `<server>/kb/<slug>/`. This section records how the plugin uses them. Its design source is acadus-kb's `design/multi-tenancy.md`, milestone M10.

### Decisions

1. **One personal knowledge base per project, plus N subscribed shared ones.** The personal one is what section 4 describes and keeps working unchanged. Subscriptions are `[[upstreams]]` tables in its `acadus-kb.toml`, so they are acadus-kb's own concept and a terminal user sees the same thing. The plugin keeps no second list.
2. **Three connections** (`KbConnection`, stored per user and project in `AcadusProjectSettings`): `folder` (default, today's behaviour), `command` (a prefix such as `docker exec -i NAME` or `ssh HOST`, then `acadus-kb --kb <remote path> -q ...`), and `server` (base URL, slug, PAT). Every `acadus-kb` run goes through one place (`KnowledgeBaseService.cli`) that applies the connection. A prefix is split like a shell would split it and executed directly, with no shell.
3. **Tokens.** A PAT is stored in PasswordSafe like an Overleaf token: service "Acadus", key `acadus.kb.pat:<server url>`, one per server address, read only off the EDT. The IDE settings list the servers (address, account name, a "rejected" flag) and never a secret. A 401 sets the flag and keeps the stored token, so the settings can say "expired or revoked, enter a new one"; a later success clears it.
4. **Tokens reach acadus-kb through the environment only.** An upstream's `token_env` is `ACADUS_PAT_<HOST>` (host and non-default port, upper-cased). For `pull`, `contribute`, and the local web server (whose Pull button needs it), the plugin sets that variable on the child process for upstreams that sit on a server the user signed in to, over https or plain http to localhost. No other call gets one, nothing is put in an argument list, and tests assert on the fake CLI's argument and environment logs. A command connection gets no token, since a prefix may not forward an environment.
5. **Subscribing edits the TOML** because acadus-kb 2.0.0 only lists upstreams (`upstreams`) and has no add or remove command. `KbUpstreams` appends a table or removes its lines and nothing else, then `acadus-kb upstreams` re-reads the file and the original text comes back if acadus-kb refuses it. If acadus-kb later gains a subscribe command, `KnowledgeBaseService.subscribe` is the one place to switch.
6. **Hosted UI in JCEF.** The editor tab loads `<server>/kb/<slug>/` and adds `Authorization: Bearer <PAT>` through the same request handler that adds `X-Acadus-Token` for a local server, for the server's origin only (exact scheme, host, effective port, no userinfo, https or loopback http). acadus-kb's `auth.py` makes `check_csrf` return early for any identity that is not `ambient` (a session cookie or the proxy header), and `Identity.csrf` is `None` for a PAT, so the hosted page's own `api.js` sends no `X-CSRF-Token` and needs none. A tab per hosted knowledge base, found by URL.
7. **Version gates.** `MIN_VERSION` stays 1.1.0 for a project with one local folder. `MIN_VERSION_SERVER` (2.0.0) applies when the connection is `server` or the personal knowledge base has `[[upstreams]]`; the message names which. `contribute` is probed (`acadus-kb contribute --help`), not inferred from the version, since a development build can carry 2.0.0 before it has every command.

### Agent tools

`acadus_kb_status` reports `connection`, `upstreams` (source, last pull, stale reason), and `server` (address, signed in, rejected, account, MCP URL; no token). New: `acadus_kb_pull` (confirmation, since it reaches the network) and `acadus_kb_contribute` (confirmation; returns `supported = false` with an explanation when acadus-kb lacks the command). `acadus_kb_open` takes a `subscription` name.

### Not built

- Command connections have no editor tab, setup or link, connect-agents, subscribe, or local-file adds. Each reports why.
- Server connections do not sync or add from the IDE; those run on the server (the hosted UI has them).
- `contribute mapping` (acadus-kb M8) is not exposed.
- A screenshot of the settings group (the documentation screenshots come from a sandbox driver that is not part of the repository).
