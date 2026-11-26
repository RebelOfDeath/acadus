# Parity checklist: literature knowledge base (acadus-kb)

Area prefix `KB`. Source docs: `docs/knowledge-base.md`, CHANGELOG entries for acadus-kb 1.1.0 and 2.0.0 support. Kotlin paths are relative to `src/main/kotlin/com/jetbrains/acadus/`. The ideation, trajectory, result recording and implementation features that also call acadus-kb are in `ideation-experiments.md` and `implementation.md`; the `acadus_kb_*` tools are in `agents.md` and `mcp-tools.json`. The acadus-kb CLI is owned by `/Users/roham.koohestani/Desktop/JetBrains/acadus/acadus-kb`; the plugin only runs it.

Overview of what the plugin does with a knowledge base: it creates or links a folder with `acadus-kb.toml`, runs the `acadus-kb` CLI against it (always with explicit `--kb <folder>` and `-q`, which makes every command print one JSON line), shows the acadus-kb web UI in an editor tab, runs paid operations (sync, add) only after showing acadus-kb's own cost estimate, connects Claude Code to the knowledge base, and can sign in to an org server, subscribe the personal knowledge base to shared ones, and open hosted knowledge bases. A project without a knowledge base runs no acadus-kb code at all.

Project settings read here live in `.idea/acadus.xml` in PyCharm: `knowledgeBaseExternalPath`, `knowledgeBaseConnection` (`folder`, `command`, `server`; default `folder`), `knowledgeBaseCommand`, `knowledgeBaseRemoteRoot`, `knowledgeBaseServerUrl`, `knowledgeBaseServerSlug`, `knowledgeBaseAgentsConnectedPath`, `knowledgeBaseAgentsConnectedVersion`. App-level (`acadus.xml` in the IDE config): `acadusKbExecutablePath` (default `acadus-kb`), `knowledgeBaseBudgetUsd` (default 5.0), and the list `knowledgeBaseServers` (url, email, rejected, checkedAt; no secrets). Per decision D1 VS Code keeps its own copies (see `settings.md`). `acadus.knowledge-base.path` in `.acadus/acadus.conf` (default `literature`) is shared.

## Location, connection and status (core, C6)

### KB-01 Where the knowledge base is
- **Feature:** `root()` is the user's external path (absolute, per user) when set; else `acadus.knowledge-base.path` from the layered HOCON config (default `literature`, blank means `literature`), resolved against the project folder unless it is absolute. The knowledge base is present when `<root>/acadus-kb.toml` is a file. The display path is `<relative>/` for an in-project root, the absolute path for an external one, and the connection description for a command or server connection. `relativeToProject` uses canonical paths and gives `.` for the project root itself.
- **Kotlin:** `engine/kb/KnowledgeBaseService.kt`, `settings/AcadusConfig.kt`, `settings/AcadusProjectSettings.kt`
- **Tests:** `KnowledgeBaseServiceTest` (`testTheDefaultKnowledgeBaseIsLiteratureAndOffUntilCreated`, `testAnExternalKnowledgeBaseWinsAndIsReportedAsExternal`)
- **Strings:** n/a
- **VS Code:** Same in core. The external path is a machine-scoped workspace setting (Proposed key under `acadus.knowledgeBase.*`, see `settings.md`); `acadus.knowledge-base.path` keeps being read from `.acadus/acadus.conf`.
- **Acceptance:** A fresh project reports not present with root `literature/`. Put an `acadus-kb.toml` there: present. Set the external path to another folder with an `acadus-kb.toml`: that folder wins and is reported external.
- **Owner:** C6
- **Plan status:** Same

### KB-02 Connection kinds
- **Feature:** Three connection kinds: **Local folder** (default; label "Local folder"), **Command** ("Command (Docker, SSH)": acadus-kb runs through a prefix such as `docker exec -i NAME` or `ssh HOST`, with the knowledge base's folder as that command sees it in "remote root"), **Server** ("Server": hosted on an org server, address plus slug). Unknown ids fall back to folder. `parsePrefix` splits the typed text like a terminal (quotes group an argument that contains spaces; no shell is started). A command connection is configured when the prefix is non-empty; a server connection when address and slug are both set (hosted URL is `<server>/kb/<slug>`). `describe()` returns `folder`, `command: <prefix joined by space>` plus ` (knowledge base at <remote root>)` when a remote root is set, or the hosted URL (`server (not set up)` when incomplete).
- **Kotlin:** `engine/kb/KbConnection.kt`, `engine/kb/KnowledgeBaseService.kt`
- **Tests:** `KnowledgeBaseServerTest` (`testACommandConnectionRunsTheCliThroughItsPrefix`, `testACommandConnectionWithoutAPrefixIsNotConfigured`, `testAServerConnectionNeedsNoFolderAndOpensTheHostedKnowledgeBase`)
- **Strings:** labels above (inline enum labels)
- **VS Code:** Same model in core; the prefix splitter must match terminal rules (single and double quotes, backslash escapes as `ParametersListUtil` does on the platform).
- **Acceptance:** Prefix `docker exec -i "my kb"` parses to four arguments with the last `my kb`. A command connection with an empty prefix reports not configured.
- **Owner:** C6
- **Plan status:** Same

### KB-03 Status
- **Feature:** `status()` is cheap (no process). For a folder connection: present flag, name read from the `name = "..."` key of the `[kb]` table of `acadus-kb.toml` (null if missing), paper count (number of `*.md` files recursively under `<root>/papers`), open proposal count (files under `<root>/proposals/open` whose names do not start with `.`), subscription states (OVL: each `[[upstreams]]` entry with `pulled_at`, stale flag and reason, paper and concept counts read from `<root>/.acadus-kb/upstreams/<name>.json`), agent connection flags (KB-11). For command and server connections only presence (configured), the slug as name for server, and `location`. The Overview shows "<N paper(s)> in <name>" and ", <M proposal(s)> to review." (plural forms "1 paper", "2 papers"), or an invitation text when absent.
- **Kotlin:** `engine/kb/KnowledgeBaseService.kt`, `ui/OverviewPanel.kt`
- **Tests:** `KnowledgeBaseServiceTest` (`testKnowledgeBaseNameIsReadFromTheKbTable`), `KnowledgeBaseOpsTest` (`testStatusWithoutAKnowledgeBaseSaysHowToStartOne`, `testStatusWithoutAServerReportsAFolderAndNothingElse`)
- **Strings:** inline Overview texts: "An acadus-kb graph of the papers behind the project: concepts, claims, and open challenges, for you and your agents."
- **VS Code:** Same in core (no process spawn, async fs reads).
- **Acceptance:** A knowledge base with 6 paper files and 2 open proposal files shows "6 papers in <name>, 2 proposals to review."; hidden files in `proposals/open` are not counted.
- **Owner:** C6
- **Plan status:** Same

### KB-04 Finding acadus-kb and checking its version
- **Feature:** The executable setting (default `acadus-kb`): a value containing a path separator is used when executable; a bare name is looked up on the login-shell PATH, then `~/.local/bin/<name>`. For a command connection the executable is the plain name `acadus-kb` run through the prefix. `acadus-kb --version` (20 second timeout) prints `acadus-kb X.Y.Z`; the text after the name is the version, null when the command fails. The result per executable (and prefix) is cached for the IDE session. Minimum versions: 1.1.0 for one local knowledge base; 2.0.0 when the project uses a server connection or has `[[upstreams]]` in its `acadus-kb.toml` (a command connection never asks for 2.0.0). Versions compare numerically by dotted parts, ignoring a non-numeric suffix on a part. Problem texts: not installed "acadus-kb is not installed. Install it with `uv tool install git+ssh://git@github.com/JetBrains-Research/acadus-kb.git`, or set its path in Settings > Tools > Acadus."; does not run "acadus-kb at <program> does not run (`acadus-kb --version` failed)."; too old "acadus-kb <v> is too old; Acadus needs 1.1.0 or later. Upgrade with `uv tool upgrade acadus-kb`."; too old for server features "acadus-kb <v> is too old for a server connection or subscriptions; they need 2.0.0 or later. Upgrade with `uv tool upgrade acadus-kb`."
- **Kotlin:** `engine/kb/KnowledgeBaseService.kt`, `adapters/kb/AcadusKbCli.kt`
- **Tests:** `AcadusKbCliTest` (`testVersionComparison`, `testVersionComesFromTheExecutable`, `testMinimumVersionsAreOneOneForFoldersAndTwoForServers`), `KnowledgeBaseServiceTest` (`testAnOldAcadusKbIsReportedWithTheUpgradeCommand`), `KnowledgeBaseServerTest` (`testSubscriptionsAndServersNeedTheNewMinimumAndSayWhy`, `testWithoutAServerEverythingWorksWithTheOldMinimumAndSendsNoToken`)
- **Strings:** quoted above (inline)
- **VS Code:** Same in core, with the login-shell PATH resolved by the extension host (R6); a fake `acadus-kb` script in the test fixtures replaces the real CLI.
- **Acceptance:** With no `acadus-kb` anywhere: the "is not installed" text. With a fake printing `acadus-kb 1.0.0`: the too-old text. With 1.1.0 and a server connection: the server-features text.
- **Owner:** C6
- **Plan status:** Same

### KB-05 CLI invocation contract
- **Feature:** Argument layout: `[prefix...] <executable> [--kb <folder>] -q <args...>`. `--kb` is omitted for `init` and `--version`. The working directory is the knowledge base folder for folder connections (the project folder for `agent install`). The environment is the login-shell environment plus, when the call needs them, the subscription tokens (KB-14). The result is the exit code, stdout, stderr and the last non-blank stdout line if it starts with `{` and parses as a JSON object. `ok` is: not timed out, exit code 0 and `status` not `failure`. `failureMessage()` is the JSON `error`, else `reason`, else the last non-blank stderr line, else "the command timed out" or "exit code <n>". Capability probes: `hasCommand(name)` runs `<name> --help` (exit 0 means present), `helpMentions(args, text)` runs `<args> --help` and looks for the text; both use a 20 second timeout and cache the answer per executable and prefix for the session. Timeouts used: setup and subscription edits 120 s, plan and ideation calls 300 s, pull and `say` 10 min, sync and add 6 h.
- **Kotlin:** `adapters/kb/AcadusKbCli.kt`, `engine/kb/KnowledgeBaseService.kt`
- **Tests:** `AcadusKbCliTest` (`testEveryCommandNamesItsKnowledgeBaseAndAsksForJson`, `testTheFinalJsonLineIsTheResult`, `testFailuresReportAcadusKbsReason`, `testOutputWithoutJsonFallsBackToStderr`, `testACommandPrefixRunsTheCliSomewhereElseAndTokensGoInTheEnvironmentOnly`, `testWithoutPrefixOrEnvironmentTheCommandIsExactlyWhatItWas`, `testACommandIsProbedByAskingForItsHelp`)
- **Strings:** n/a
- **VS Code:** Same in core through `ProcessRunner`; the fake `acadus-kb` fixture records argv and environment for assertions.
- **Acceptance:** Run the ported `AcadusKbCliTest`; assert that no token appears in any recorded argv.
- **Owner:** C6
- **Plan status:** Same

### KB-06 Create a knowledge base
- **Feature:** `create()` needs a folder connection and a usable acadus-kb; clears the external path; fails with "A knowledge base already exists at <display path>." when `acadus-kb.toml` exists; runs `acadus-kb init <root> --name <project name>` (no `--kb`), adding `--no-git` when the project folder or any ancestor contains `.git` (the knowledge base then shares the project's history and syncs leave changes uncommitted). A failed command raises "acadus-kb init failed: <reason>". Afterwards it runs the shared post-setup (KB-08).
- **Kotlin:** `engine/kb/KnowledgeBaseService.kt`
- **Tests:** `KnowledgeBaseServiceTest` (`testCreateInitializesTheConfiguredFolderNamedAfterTheProject`)
- **Strings:** inline literals (quoted above)
- **VS Code:** Same in core.
- **Acceptance:** In a git project, Create runs `init` with `--no-git` and `literature/acadus-kb.toml` appears with the project name; in a non-git folder `--no-git` is absent.
- **Owner:** C6
- **Plan status:** Same

### KB-07 Link an existing knowledge base
- **Feature:** `link(folder)` needs a folder connection and a folder that contains `acadus-kb.toml` (else "<path> has no acadus-kb.toml, so it is not an acadus-kb knowledge base."). A folder inside the project (canonical paths) clears the external setting and writes `acadus.knowledge-base.path = "<relative>"` into the committed `.acadus/acadus.conf` (KB-09); a folder outside the project is stored as the user's external path only. Then the shared post-setup runs (KB-08). A linked knowledge base keeps its own git history.
- **Kotlin:** `engine/kb/KnowledgeBaseService.kt`
- **Tests:** `KnowledgeBaseServiceTest` (`testLinkRefusesAFolderThatIsNotAKnowledgeBase`, `testAnExternalKnowledgeBaseWinsAndIsReportedAsExternal`)
- **Strings:** inline literals (quoted above)
- **VS Code:** Same in core.
- **Acceptance:** Link a folder inside the project: `.acadus/acadus.conf` gains the path line and no setting is stored. Link a folder outside: no change to `acadus.conf`, a user-scoped setting holds the path.
- **Owner:** C6
- **Plan status:** Same

### KB-08 After setup
- **Feature:** After create or link: the config cache is invalidated, the file system is refreshed on the knowledge base folder, the derived `<root>/.acadus-kb/` folder (index, text cache, PDFs) is excluded from IDE indexing (only when the folder is inside a project content root), and a `knowledgeBaseChanged` event makes the tool window refresh.
- **Kotlin:** `engine/kb/KnowledgeBaseService.kt`, `engine/AcadusEvents.kt`, `ui/AcadusToolWindowFactory.kt`
- **Tests:** none
- **Strings:** n/a
- **VS Code:** Config cache reset and an event that refreshes the Overview. Excluding `.acadus-kb` from indexing is Proposed as adding `**/.acadus-kb` to the workspace's `files.watcherExclude` and `search.exclude` (a workspace settings write); record as a deliberate difference.
- **Acceptance:** After creating a knowledge base the Overview shows it without a reload; searching the workspace does not return files from `.acadus-kb/`.
- **Owner:** E1
- **Plan status:** Changed

### KB-09 Writing `acadus.knowledge-base.path`
- **Feature:** `withKnowledgeBasePath(conf, relative)` builds `acadus.knowledge-base.path = "<relative>"` with `\` and `"` escaped. If a line matching `^[ \t]*acadus.knowledge-base.path[ \t]*[=:].*$` exists it is replaced in place, else the line is appended (a newline is inserted first when the file does not end with one, and the line ends with `\n`). It is not written when it equals the current resolved path. The folder `.acadus/` is created when missing; the config cache is invalidated.
- **Kotlin:** `engine/kb/KnowledgeBaseService.kt`
- **Tests:** `KnowledgeBaseServiceTest` (`testConfigPathIsReplacedOrAppended`)
- **Strings:** n/a
- **VS Code:** Same text edit in core (must preserve everything else in the file, including comments and CRLF line endings; Kotlin appends `\n` only, record a CRLF difference if the port keeps the file's line ending).
- **Acceptance:** A conf with `acadus.knowledge-base.path = "old"` becomes `... = "new"` with other lines unchanged; a conf without the key gets the line appended after a newline.
- **Owner:** C6
- **Plan status:** Same

### KB-10 Connect agents to a local knowledge base
- **Feature:** For a folder connection, `connectAgents` runs `acadus-kb --kb <root> -q agent install claude --scope local --name acadus-kb` in the project folder (timeout 120 s). acadus-kb installs the `acadus-kb` skill into `.claude/skills/acadus-kb/` and registers its own MCP server named `acadus-kb` with Claude Code at local scope (private to the user and this project directory; absolute `--kb` path, never committed). The JSON `steps` array is returned. A non-zero exit that is not `status: partial` raises "acadus-kb agent install failed: <reason>". On success or partial, the "Literature knowledge base" section is appended to `CLAUDE.md` (KB-11). Only on `status: success` are the project's directory and the acadus-kb version stored as the agents-connected path and version; on partial the returned steps get the extra line "Claude Code was not reachable, so the server was not registered; run the command above, or Connect Agents again once `claude` is on PATH." Codex is not connected (its MCP servers are user-wide only).
- **Actions:** Acadus.KnowledgeBase.ConnectAgents
- **Kotlin:** `engine/kb/KnowledgeBaseService.kt`
- **Tests:** `KnowledgeBaseServiceTest` (`testConnectAgentsInstallsTheSkillLocallyAndPointsClaudeMdAtIt`), `KnowledgeBaseOpsTest` (`testCreateConnectsAgentsAndPointsAtTheKnowledgeBaseServer`)
- **Strings:** inline literals (quoted above)
- **VS Code:** Same CLI call in core. The registration at Claude Code's local scope is made by acadus-kb, so VS Code needs no MCP config file of its own for this server. How the same knowledge base reaches Copilot's agent is Not in plan (Proposed: also offer it through the MCP provider API, decision D4).
- **Acceptance:** After Connect Agents in a fresh project: `.claude/skills/acadus-kb/SKILL.md` exists, `claude mcp list` in the project directory shows `acadus-kb`, and `CLAUDE.md` contains the section below exactly once. Running it twice does not duplicate the section.
- **Owner:** C6
- **Plan status:** Same

### KB-11 CLAUDE.md section and reconnect detection
- **Feature:** The section heading is `## Literature knowledge base`; it is appended once (skipped if the heading text already appears anywhere in `CLAUDE.md`), separated by a blank line, creating the file if missing. Text: "This project has an acadus-kb knowledge base of the papers behind it, <in `<relative>/` | linked from outside this repository>. When a question touches what the literature says (claims, open challenges, disagreements, how ideas connect, what to read next), or a manuscript sentence needs a citation, follow the `acadus-kb` skill (`.claude/skills/acadus-kb/SKILL.md`) and use the `acadus-kb` MCP tools. Cite claims as `[[<paper_id>#cN]]`. Never edit files in the knowledge base folder directly; adding papers and syncing are the user's commands (the Acadus knowledge base actions, or `acadus-kb add` and `sync`)." (line breaks as in `claudeMdSection`). Agents count as connected when the stored connected path is non-empty and the knowledge base is present; they need reconnecting when the stored path differs from the project folder or the cached acadus-kb version differs from the stored one. A server connection stores the path and an empty version; a command connection counts as connected when a path is stored.
- **Kotlin:** `engine/kb/KnowledgeBaseService.kt`
- **Tests:** `KnowledgeBaseServiceTest` (`testConnectAgentsInstallsTheSkillLocallyAndPointsClaudeMdAtIt`, `testAMovedProjectNeedsItsAgentsReconnected`)
- **Strings:** the section text (copy from `KnowledgeBaseService.claudeMdSection`, unchanged; the same text appears in this repository's `CLAUDE.md` and must stay byte-identical)
- **VS Code:** Same text in core; stored connected path and version are workspace state.
- **Acceptance:** The appended section is byte-identical to the one in `CLAUDE.md` of this repository apart from the "where" phrase. After moving the project folder, `acadus_kb_status` (and the Overview) report that agents need reconnecting.
- **Owner:** C6
- **Plan status:** Same

### KB-12 Connect agents to a hosted knowledge base
- **Feature:** For a server connection, `connectAgents` requires address and slug ("Set the server address and the knowledge base's slug in Settings first.") and a usable address (KB-17). It computes the token variable `ACADUS_PAT_<HOST>[_<port>]` (KB-17), runs `claude mcp remove --scope local acadus-kb` (failure ignored, replaces an earlier server of that name) and `claude mcp add --scope local --transport http acadus-kb <server>/kb/<slug>/mcp --header "Authorization: Bearer ${ENV}"` in the project folder, using the Claude CLI path from the agents settings (default `claude`), timeouts 30 s and 60 s. The header stores the variable's name, never the token. Failure raises "Claude Code was not reachable, so the server was not registered. Once `claude` is on PATH, run: claude mcp add --scope local --transport http acadus-kb <url>/mcp --header 'Authorization: Bearer $<ENV>'". On success the project path is stored as connected with an empty version, and the steps returned are "claude mcp add --scope local --transport http acadus-kb <url>/mcp (the header names ${ENV}, not the token)" and "Set <ENV> to your access token in the environment Claude Code starts in; Claude Code reads it when it connects."
- **Kotlin:** `engine/kb/KnowledgeBaseService.kt`
- **Tests:** `KnowledgeBaseServerTest` (`testHostedAgentsAreRegisteredWithAVariableNameNotTheToken`)
- **Strings:** inline literals (quoted above)
- **VS Code:** Same in core (the `claude` CLI is a process call).
- **Acceptance:** With a fake `claude` recording argv: the add call contains `Bearer ${ACADUS_PAT_KB_EXAMPLE_ORG}` literally and no token anywhere in argv or the workspace.
- **Owner:** C6
- **Plan status:** Same

### KB-13 Command connection and agents
- **Feature:** For a command connection `connectAgents` raises "Agents cannot be connected from the IDE to a knowledge base reached through a command. In a terminal, run `acadus-kb agent install claude --docker <container>` for a container, or register `serve mcp` with Claude Code by hand."
- **Kotlin:** `engine/kb/KnowledgeBaseService.kt`
- **Tests:** `KnowledgeBaseServerTest` (`testACommandConnectionRefusesWhatNeedsAFolderOrALocalFile`)
- **Strings:** quoted above
- **VS Code:** Same message.
- **Acceptance:** With a command connection, Connect Agents shows the text above.
- **Owner:** C6
- **Plan status:** Same

### KB-14 Subscription tokens in a child environment
- **Feature:** `tokenEnvironment(upstreams)` maps each upstream's `token_env` name to the stored token, only for upstreams whose `url` is a hosted knowledge base (`<server>/kb/<slug>`) on a server the user signed in to (an entry exists in the signed-in list) and where a token may travel (KB-17). The result goes to a child process's environment only: `pull`, `contribute` and the local web server (`serve web`) get it; every other call (`sync`, `add`, `agent install`, ideation) gets none. Command connections never pass tokens (a prefix may not carry an environment).
- **Kotlin:** `engine/kb/KnowledgeBaseService.kt`, `settings/KbServerCredentials.kt`
- **Tests:** `KnowledgeBaseServerTest` (`testSubscribingWritesUpstreamsAndPullHandsTheTokenToTheProcessThroughItsEnvironment`, `testNoCallThatDoesNotNeedATokenCarriesOne`, `testTheTokenIsOnlyEverPassedForAServerTheUserSignedInTo`)
- **Strings:** n/a
- **VS Code:** Same in core, token read from SecretStorage.
- **Acceptance:** With a fake `acadus-kb` that dumps its environment: `pull` sees `ACADUS_PAT_KB_EXAMPLE_ORG`; `sync` does not.
- **Owner:** C6
- **Plan status:** Same

### KB-15 Sync and add (paid operations)
- **Feature:** `planSync` runs `sync --plan`; `sync(budget)` runs `sync --budget-usd <budget>`. `planAdd(items)` runs `add --plan --on-duplicate skip <items>`; `add(items, budget)` runs `add --on-duplicate skip --budget-usd <budget> <items>`. The plan result reads `plan.intake` (papers), `plan.cards_planned` (cards) and `plan.estimated_cost_usd` (default 0); a failed plan raises "acadus-kb could not plan the run: <reason>". The budget is the setting "Budget per sync or add (USD)" (default 5.0; non-positive falls back to 5.0). A command connection refuses local files: "A knowledge base reached through a command cannot read files from this machine. Add DOIs, arXiv ids, or URLs, or copy the files into the container or host first." A server connection has no sync or add (they run on the server). Afterwards the folder is refreshed (folder connections).
- **Kotlin:** `engine/kb/KnowledgeBaseService.kt`
- **Tests:** `KnowledgeBaseServiceTest` (`testPlansComeFromAcadusKb`, `testCommandsNeedAKnowledgeBase`), `KnowledgeBaseServerTest` (`testACommandConnectionRefusesWhatNeedsAFolderOrALocalFile`)
- **Strings:** quoted above
- **VS Code:** Same argv in core.
- **Acceptance:** With a fake CLI: the recorded argv for Sync is `... -q sync --budget-usd 5.0`; for Add of one PDF it is `... -q add --on-duplicate skip --budget-usd 5.0 <path>`.
- **Owner:** C6
- **Plan status:** Same

### KB-16 Subscriptions in `acadus-kb.toml`
- **Feature:** `KbUpstreams` reads and edits the `[[upstreams]]` tables as text. `parse` returns entries (name, url, path, token_env) in file order, skipping entries without a plain-string `name`. `add` appends a table `[[upstreams]]` with `name`, then `url` and/or `path` and `token_env` when present, string values quoted with `\` and `"` escaped, after one blank line (none for an empty file). `remove` deletes the table with that name: from the header line to its last value line, not the blank lines and comments directly above the next header; when removed from the end of the file the file still ends with exactly one newline; between tables one blank line stays. A layer name must match `[a-z0-9][a-z0-9_-]{0,39}` and not be `local` or `all`; `nameFor(slug, taken)` lower-cases the slug, replaces other characters with `-`, trims `-` and `_`, caps at 36 characters, falls back to `kb`, prefixes `kb-` if still invalid, and adds `-2`, `-3`, ... up to 999 when taken. `subscribe(server, kbs)` (needs acadus-kb 2.0.0 and a local folder; address must pass KB-17) skips knowledge bases already subscribed (same `url`), adds the rest with `url = <server>/kb/<slug>` and `token_env = <KB-17 variable>`, writes the file, then runs `acadus-kb upstreams` (120 s); if that fails the original text is restored and "acadus-kb did not accept the change to acadus-kb.toml, so it was undone: <why>" is raised. `unsubscribe(names)` does the same with `remove`.
- **Kotlin:** `engine/kb/KbUpstreams.kt`, `engine/kb/KnowledgeBaseService.kt`
- **Tests:** `KbUpstreamsTest` (all), `KnowledgeBaseServerTest` (`testSubscribingTwiceAddsNothingAndUnsubscribingRemovesTheEntry`, `testAChangeAcadusKbRefusesIsUndone`, `testASubscriptionToAPlainHttpRemoteServerIsRefused`, `testTwoPersonalKnowledgeBasesCanSubscribeToTheSameSharedOne`)
- **Strings:** quoted above
- **VS Code:** Same text editing in core; comments, CRLF endings and unrelated tables must survive. Because `acadus-kb.toml` is shared with acadus-kb and PyCharm, output must match the Kotlin output byte for byte for the same input.
- **Acceptance:** Run the ported `KbUpstreamsTest`. Subscribe to slug `hax` on `https://kb.example.org`: the file ends with `[[upstreams]]`, `name = "hax"`, `url = "https://kb.example.org/kb/hax"`, `token_env = "ACADUS_PAT_KB_EXAMPLE_ORG"`.
- **Owner:** C6
- **Plan status:** Same

### KB-17 Server address and token rules
- **Feature:** `normalize(url)`: trimmed, trailing `/` removed, must parse as an `http` or `https` URL with a host and without user info, query or fragment, else null. `problem(url)`: blank gives "Enter the server's address, for example https://kb.example.org."; not normalizable gives "The server address must be an http or https URL without credentials, a query, or a fragment."; a token may travel only over `https`, or over `http` to `localhost`, `127.0.0.1` or `::1`, else "A token must not travel over plain http; use an https address (http is accepted for localhost only).". `kbUrl(server, slug)` is `<server>/kb/<slug>`; `split(kbUrl)` returns server and slug when the last `/kb/` segment is a slug matching `[a-z0-9][a-z0-9-]*`. `sameOrigin` compares scheme, host (case-insensitive) and effective port (80 and 443 defaults) and rejects URLs with user info; `shouldSendToken` is `mayCarryToken && sameOrigin`. `tokenEnv(server)` is `ACADUS_PAT_` plus the upper-cased host with every non `[A-Z0-9]` replaced by `_`, plus `_<port>` for a non-default port.
- **Kotlin:** `adapters/kb/KbServers.kt`
- **Tests:** `KbServersTest` (all)
- **Strings:** quoted above
- **VS Code:** Same pure functions, same tests.
- **Acceptance:** `https://kb.example.org:8443/` gives env `ACADUS_PAT_KB_EXAMPLE_ORG_8443`; `https://kb.example.org.evil.test` is not the same origin as `https://kb.example.org`.
- **Owner:** C6
- **Plan status:** Same

### KB-18 Server client and `/api/me`
- **Feature:** `me(serverUrl, pat)` sends `GET <server>/api/me` with `Authorization: Bearer <pat>` and `Accept: application/json` (10 s connect, 20 s request, redirects not followed). A bad address returns the KB-17 problem; a blank token returns Rejected "No access token is set for <server>. Create one on the server's My tokens page."; 200 parses `{email, name, admin, version, token:{kb_scoped, read_only}, kbs:[{slug, name, kind, role}]}` (no account `email` gives "<server> answered, but not like an acadus-kb server (no account in /api/me)."; undecodable body gives "<server> answered, but not like an acadus-kb server."); 401 gives Rejected "<server> rejected the access token: it may have expired or been revoked. Create a new one on the server's My tokens page and enter it in Settings."; 3xx gives "<server> redirected the request (HTTP <n>). Check the address; it should be the server's own URL."; other statuses "<server> answered HTTP <n>[: <error field, 200 chars>]."; network errors give Unreachable "Could not reach <server>: <ExceptionName>[: <message>]". No message contains the token.
- **Kotlin:** `adapters/kb/KbServerClient.kt`
- **Tests:** `KbServerClientTest` (all)
- **Strings:** quoted above
- **VS Code:** Same in core over `fetch` with `redirect: "manual"` and `AbortSignal.timeout`.
- **Acceptance:** Run the ported `KbServerClientTest` against a local stub server.
- **Owner:** C6
- **Plan status:** Same

### KB-19 Server sign-in state and credentials
- **Feature:** Tokens are stored per normalized server address in the password safe under service "Acadus" and key `acadus.kb.pat:<server>` (one token for every project that signs in to the same address). The list of known servers (url, email of the signed-in account, `rejected` flag, `checkedAt` ISO instant; no secrets) is an application setting. `verify(server, pat)` calls `/api/me` and records: success marks signed in (email, clears `rejected`, sets `checkedAt`), 401 marks rejected (keeps the stored token), unreachable or other failures change nothing. `requirePat` raises "You are not signed in to <server>. Enter an access token in Settings > Tools > Acadus > Literature Knowledge Base." `readable(server)` returns the knowledge bases the stored token can read. Entering a new token clears `rejected` and the email. Sign-out removes the token and the list entry.
- **Kotlin:** `engine/kb/KbServerSession.kt`, `settings/KbServerCredentials.kt`, `settings/AcadusSettings.kt`
- **Tests:** `KnowledgeBaseServerTest` (`testAnExpiredOrRevokedTokenIsFlaggedAndKept`, `testANewTokenClearsTheRejectedFlag`, `testAServerThatIsDownIsNotMistakenForARejectedToken`)
- **Strings:** quoted above
- **VS Code:** `SecretStorage` key `acadus.kb.pat:<server>`; the known-servers list is global state (Memento) holding no secrets.
- **Acceptance:** Store a token, get a 401: the server shows as rejected and the token is still in SecretStorage; a later 200 clears the mark. A refused connection never sets `rejected`.
- **Owner:** C6
- **Plan status:** Same

### KB-20 Pull subscribed knowledge bases
- **Feature:** `pull(name?)` needs acadus-kb 2.0.0. For a folder connection it raises "This knowledge base has no subscriptions. Subscribe to shared knowledge bases in Settings > Tools > Acadus > Literature Knowledge Base." with none, and "No subscription named '<name>'. Subscribed: <names>." for an unknown name; for each target whose `token_env` is set and whose server has no signed-in entry it raises "You are not signed in to <server>, which '<name>' comes from. Sign in under Settings > Tools > Acadus > Literature Knowledge Base." It runs `pull [<name>]` (10 min) with the tokens in the environment and parses `upstreams[]` into name, status (`pulled`, `stale`, `offline`, `failed`), reason, paper and concept counts. A `stale` result whose reason contains "answered 401" marks the server rejected; a result that is not `stale`, `failed` or `offline` clears an existing rejection (offline is never a rejection). The folder is refreshed. Mirrors land in `<root>/.acadus-kb/upstreams/<name>/` with a `<name>.json` meta file.
- **Actions:** Acadus.KnowledgeBase.Pull
- **Kotlin:** `engine/kb/KnowledgeBaseService.kt`
- **Tests:** `KnowledgeBaseServerTest` (`testPullNeedsASignInForTheServerTheSubscriptionComesFrom`, `testAPullThatTheServerRefusesFlagsItAndTheNextGoodPullClearsIt`, `testAnOfflinePullIsNotARejection`), `KnowledgeBaseOpsTest` (`testPullReportsEachSubscription`, `testPullWithoutSubscriptionsExplainsHowToSubscribe`)
- **Strings:** quoted above
- **VS Code:** Same in core.
- **Acceptance:** With a fake CLI answering `{"status":"success","upstreams":[{"name":"hax","status":"pulled","papers":3,"concepts":10}]}`: one result row. With `stale` and reason "server answered 401": the server is marked rejected.
- **Owner:** C6
- **Plan status:** Same

### KB-21 Contribute
- **Feature:** `contribute(kind, id, upstream, teamNotes)` needs 2.0.0; raises "The installed acadus-kb<space version> does not have the `contribute` command yet, so nothing was sent. Upgrade with `uv tool upgrade acadus-kb` once a release that has it is out." when `contribute --help` fails (probed once per executable per session); kind must be `paper` or `concept` ("Contribute a 'paper' or a 'concept', not '<kind>'."); id non-blank ("Pass the id of the <kind> to contribute."); for folder connections the upstream must be subscribed ("This knowledge base does not subscribe to '<upstream>'. Subscribed: <names or none>."). Runs `contribute <kind> <id> --to <upstream>` (plus `--team-notes` for papers when requested) with tokens in the environment; a failure message containing "401" marks the server rejected.
- **Kotlin:** `engine/kb/KnowledgeBaseService.kt`
- **Tests:** `KnowledgeBaseServerTest` (`testContributeSaysSoWhenTheInstalledAcadusKbHasNoSuchCommand`, `testContributeRunsTheCommandWithTheTokenInTheEnvironment`, `testContributeChecksItsArguments`), `KnowledgeBaseOpsTest`
- **Strings:** quoted above
- **VS Code:** Core logic is shared; the only entry point is the `acadus_kb_contribute` tool (see `agents.md`), there is no menu command in Kotlin.
- **Acceptance:** Ported tests with the fake CLI.
- **Owner:** C6
- **Plan status:** Same

### KB-22 Hosted knowledge bases
- **Feature:** `defaultHosted()` is the hosted knowledge base of a complete server connection (name is the slug). `hostedKbs()` is the project's own hosted knowledge base first, then each subscription whose `url` splits into server and slug (name is the layer name), de-duplicated by URL without trailing `/`. `hostedAccess(kb)` is called off the UI thread before a tab opens: the server address must allow a token (KB-17), a stored token must exist (KB-19), `/api/me` must accept it (a 401 flags the server), and the token's readable list must contain the slug, else "Your token cannot read '<slug>' on <server>. Ask its maintainers for access, or use a token that is not limited to another knowledge base." It returns the token for the tab.
- **Kotlin:** `engine/kb/KnowledgeBaseService.kt`
- **Tests:** `KnowledgeBaseServerTest` (`testAHostedKnowledgeBaseTheTokenCannotReadIsSaidSo`, `testAHostedKnowledgeBaseWithARefusedTokenFlagsTheServer`, `testSubscribedHostedKnowledgeBasesAreOpenable`)
- **Strings:** quoted above
- **VS Code:** Same in core.
- **Acceptance:** With a stub server whose `/api/me` lists `hax`: opening `hax` works; a token limited to another slug gives the "cannot read" text.
- **Owner:** C6
- **Plan status:** Same

### KB-23 Local web server for the tab
- **Feature:** One `acadus-kb serve web --port <p> --token <t>` process per knowledge base per IDE (key is the canonical folder path), shared by every project that uses that folder, each holding a lease; the last release stops it. The port is a free ephemeral port (never acadus-kb's default 8421), the token is 24 random bytes in URL-safe Base64 without padding, kept in memory only. Start: up to 3 attempts, retrying only when the output says "address already in use"; readiness is `GET http://127.0.0.1:<port>/healthz` returning 200 polled every 250 ms for up to 120 s (the first start builds the index); a process that exits early or never answers raises "The knowledge base's web server did not start: <last 5 output lines>" or "did not answer within 120 seconds."; failing to bind raises "...could not bind a port: <output>". The environment carries the subscription tokens (KB-14). A crashed server is restarted on the next acquire without counting the lease twice. Release and IDE shutdown kill the whole process tree (sync and Ask jobs spawn `claude` and `acadus-kb` children). A command connection has no web UI in the IDE ("A knowledge base reached through a command has no web UI in the IDE: its server would run inside the container or on the remote host. Open the web UI it publishes in a browser, or switch to a local folder in Settings."). Page URLs are `http://127.0.0.1:<port>/#/<route>`; the browser login URL is `http://127.0.0.1:<port>/?token=<token>`.
- **Kotlin:** `adapters/kb/KbWebServerRegistry.kt`, `engine/kb/KnowledgeBaseService.kt`
- **Tests:** `KbWebServerRegistryTest` (`testProjectsOnOneKnowledgeBaseShareItsServer`, `testDifferentKnowledgeBasesGetTheirOwnPortAndToken`, `testTheLastReleaseStopsTheServer`, `testACrashedServerIsRestartedWithoutCountingTheLeaseTwice`)
- **Strings:** quoted above
- **VS Code:** Same registry in the extension host (one per VS Code window process; a window per workspace folder shares it through the single extension host). Kill the tree on dispose and on `deactivate`.
- **Acceptance:** Open the knowledge base tab in two workspace folders that use one knowledge base: one server process. Close both: no `acadus-kb serve web` process remains (check with `ps`). Kill the server by hand and press Reload: it restarts.
- **Owner:** C6
- **Plan status:** Same

### KB-24 Probe for a command connection
- **Feature:** `probe()` runs `kind show` through the prefix (300 s) to ask whether the knowledge base answers. Not part of `status()`, which never starts a process.
- **Kotlin:** `engine/kb/KnowledgeBaseService.kt`
- **Tests:** `KnowledgeBaseServerTest` (`testACommandConnectionRunsTheCliThroughItsPrefix`)
- **Strings:** n/a
- **VS Code:** Same.
- **Acceptance:** With a fake CLI prefix, `probe()` records argv `<prefix> acadus-kb --kb <remote root> -q kind show`.
- **Owner:** C6
- **Plan status:** Same

## Commands (extension)

### KB-25 Set Up Literature Knowledge Base
- **Feature:** **Tools > Acadus > Literature Knowledge Base > Set Up Literature Knowledge Base…** (enabled when the project has a folder). If a knowledge base is already present it opens the tab instead. If the project is not an Acadus project it asks "A knowledge base belongs to an Acadus project. Initialize this project first." with buttons "Initialize…" (runs `Acadus.InitializeProject`) and "Cancel". It then checks acadus-kb (KB-26). The choice dialog (title "Literature Knowledge Base") reads "Start a knowledge base of the papers behind this project. acadus-kb turns them into a graph of concepts, claims, and open challenges that you can browse in an editor tab and that agents in this project can query.\n\nCreate a new one in <display path>, or link one you already have?" with buttons "Create in <display path>", "Link Existing…", "Cancel". Create runs KB-06 in a background task "Creating the knowledge base"; Link opens a folder chooser titled "Choose the Knowledge Base Folder (with acadus-kb.toml)" and runs KB-07 in "Linking the knowledge base"; both then connect agents (KB-10) where a failure does not undo the setup. Notifications (group "Acadus", title "Literature Knowledge Base"), each with an "Open Knowledge Base" action: info "Created a knowledge base in <path>. Claude Code in this project now has the acadus-kb skill and MCP server." (or "Linked the knowledge base at <path>. ..."); warning "<done> Connecting agents failed: <message>. Use Connect Agents to Knowledge Base to retry."
- **Actions:** Acadus.KnowledgeBase.SetUp
- **Kotlin:** `actions/kb/KnowledgeBaseActions.kt`, `ui/GetStartedPanel.kt`, `ui/OverviewPanel.kt`
- **Tests:** none
- **Strings:** inline literals (quoted above)
- **VS Code:** Command `acadus.knowledgeBase.setUp`; the choice as a modal message with three buttons, the folder chooser as `showOpenDialog` (folder), notifications with the "Open Knowledge Base" action. Also the Overview "Set up…" link and the Get Started step "Start a literature knowledge base (optional)" (done when present).
- **Acceptance:** In an Acadus project without a knowledge base: choose Create, `literature/acadus-kb.toml` exists, the skill and MCP registration exist, the notification offers "Open Knowledge Base". In a non-Acadus folder: the "Initialize this project first" prompt.
- **Owner:** E1
- **Plan status:** Same

### KB-26 acadus-kb availability prompt
- **Feature:** Before any acadus-kb command the extension checks the tool (KB-04) behind a blocking progress titled "Checking acadus-kb". If it is not installed a dialog shows the problem text with buttons "Copy Install Command" (puts `uv tool install git+ssh://git@github.com/JetBrains-Research/acadus-kb.git` on the clipboard) and "Close"; any other problem is a warning dialog titled "Literature Knowledge Base". The server-features minimum is used when the project needs it.
- **Kotlin:** `actions/kb/KnowledgeBaseActions.kt`
- **Tests:** none
- **Strings:** inline literals
- **VS Code:** Modal message with "Copy Install Command" and "Close"; clipboard via `vscode.env.clipboard`.
- **Acceptance:** Rename the executable setting to a missing name: the dialog shows the install text; click Copy: the clipboard holds the install command.
- **Owner:** E1
- **Plan status:** Same

### KB-27 Open Knowledge Base
- **Feature:** **Open Knowledge Base** (enabled when the project has a folder): if no knowledge base is present it runs Set Up; with a server connection it opens the hosted tab without checking acadus-kb; with a command connection it shows an info dialog explaining that the tab needs a local web server ("This project reaches its knowledge base through a command (<description>). The IDE tab needs a web server on this machine, which a command connection does not start. Sync, add, pull, and the agent tools work; to browse, open the web UI the container publishes in your browser, or switch to a local folder in Settings."); otherwise it checks acadus-kb and opens the tab.
- **Actions:** Acadus.KnowledgeBase.Open
- **Kotlin:** `actions/kb/KnowledgeBaseActions.kt`
- **Tests:** none
- **Strings:** inline literals (quoted above)
- **VS Code:** Command `acadus.knowledgeBase.open`; also the Overview "Open" link.
- **Acceptance:** With a present local knowledge base: a tab opens. With a command connection: the info text.
- **Owner:** E1
- **Plan status:** Same

### KB-28 Open Subscribed Knowledge Base
- **Feature:** **Open Subscribed Knowledge Base…** is visible only when `hostedKbs()` is non-empty. One choice opens it directly in its own tab; several show a popup "Open Knowledge Base" listing "<name> (<url>)". With none, a warning notification "No shared knowledge bases are subscribed. Subscribe in Settings > Tools > Acadus > Literature Knowledge Base." (unreachable through the menu because the item is hidden).
- **Actions:** Acadus.KnowledgeBase.OpenHosted
- **Kotlin:** `actions/kb/KnowledgeBaseActions.kt`
- **Tests:** none
- **Strings:** inline literals
- **VS Code:** Command `acadus.knowledgeBase.openHosted` with a quick pick; `when` context key set by the extension (Proposed: `acadus.kb.hasHosted`).
- **Acceptance:** With two subscriptions: a quick pick lists both as "<name> (<url>)". With none: the command is absent from the palette.
- **Owner:** E1
- **Plan status:** Same

### KB-29 Pull Subscribed Knowledge Bases command
- **Feature:** Visible only when the personal knowledge base has `[[upstreams]]`. Checks acadus-kb, then runs KB-20 in a background task "Pulling subscribed knowledge bases"; notification (title "Literature Knowledge Base"): "Pull finished.<br><name>: <status> (<reason>)" per subscription (info) or "Pull did not finish for every subscription.<br>..." (warning, with the CLI failure message when there is no per-upstream summary); `<` in reasons is escaped.
- **Actions:** Acadus.KnowledgeBase.Pull
- **Kotlin:** `actions/kb/KnowledgeBaseActions.kt`
- **Tests:** none
- **Strings:** inline literals (quoted above)
- **VS Code:** Command `acadus.knowledgeBase.pull`, progress notification, result as an information or warning message (lines instead of `<br>`).
- **Acceptance:** With two subscriptions and a fake CLI: the message lists both with their statuses.
- **Owner:** E1
- **Plan status:** Same

### KB-30 Sync Knowledge Base command
- **Feature:** Visible when a knowledge base is present and the connection is not a server. Checks acadus-kb, plans (background task "Planning the knowledge base sync"); when the plan has 0 papers, 0 cards and cost 0.0 it notifies "The knowledge base is up to date; there is nothing to sync."; otherwise it confirms with a dialog (title "Literature Knowledge Base", buttons "Run" and "Cancel") reading "Sync the knowledge base?\n\nPapers to add: <n>\nCards to compute: <n>\nEstimated cost: $<x.xx> (this run stops starting model calls at $<budget>)". On Run it syncs in the background task "Syncing the knowledge base" and notifies "Sync finished." (with "Open Knowledge Base" action) or error "Sync did not finish: <reason>". Dollar amounts use two decimals with a `.` separator regardless of locale.
- **Actions:** Acadus.KnowledgeBase.Sync
- **Kotlin:** `actions/kb/KnowledgeBaseActions.kt`
- **Tests:** none
- **Strings:** inline literals (quoted above)
- **VS Code:** Command `acadus.knowledgeBase.sync`, the confirmation as a modal message with "Run", cancellable progress. Also the tab toolbar "Sync" button (KB-33).
- **Acceptance:** With a fake CLI whose plan says 2 papers, 3 cards, 0.75 USD: the modal text matches above with "Estimated cost: $0.75"; Cancel runs nothing; Run starts `sync --budget-usd 5.0`.
- **Owner:** E1
- **Plan status:** Same

### KB-31 Add to Knowledge Base command
- **Feature:** In the project view context menu, visible when a knowledge base is present, the connection is not a server, and the selection contains at least one local, non-directory file with extension `pdf` or `bib` (case-insensitive); only those files are added. Checks acadus-kb, plans the add (background task "Planning the addition"), confirms with "Add <n> file(s) to the knowledge base? Files that likely duplicate a paper already there are skipped.\n\nPapers to add: ...\nCards to compute: ...\nEstimated cost: ..." (same layout as KB-30), then adds in "Adding papers to the knowledge base" and notifies "Added the papers." (with the open action) or error "Adding did not finish: <reason>".
- **Actions:** Acadus.KnowledgeBase.Add
- **Kotlin:** `actions/kb/KnowledgeBaseActions.kt`
- **Tests:** none
- **Strings:** inline literals (quoted above)
- **VS Code:** Command `acadus.knowledgeBase.add` in `explorer/context` with `resourceExtname =~ /\.(pdf|bib)$/i` and a present knowledge base; accepts multi-selection (`args` of the command).
- **Acceptance:** Select one PDF and one `.txt`: only the PDF is passed to the CLI. Select only a `.txt`: the entry is absent.
- **Owner:** E1
- **Plan status:** Same

### KB-32 Connect Agents to Knowledge Base command
- **Feature:** Visible when a knowledge base is present (also for a server connection, where the others are hidden). Checks acadus-kb (a server connection still runs this check), runs KB-10 or KB-12 in a background task "Connecting agents to the knowledge base", and notifies "Claude Code in this project now has the acadus-kb skill and MCP server:<br><step>..." with `<` escaped.
- **Actions:** Acadus.KnowledgeBase.ConnectAgents
- **Kotlin:** `actions/kb/KnowledgeBaseActions.kt`
- **Tests:** none
- **Strings:** inline literals (quoted above)
- **VS Code:** Command `acadus.knowledgeBase.connectAgents`.
- **Acceptance:** After running, `claude mcp list` in the project directory shows `acadus-kb`; the notification lists the steps.
- **Owner:** E1
- **Plan status:** Same

### KB-33 Failure handling of background steps
- **Feature:** Every background step of KB-25 to KB-32 reports a failure as an error notification (group "Acadus", title "Literature Knowledge Base") carrying the exception message; a cancelled step (progress cancelled) shows nothing.
- **Kotlin:** `actions/kb/KnowledgeBaseActions.kt`
- **Tests:** none
- **Strings:** n/a
- **VS Code:** `showErrorMessage` with the same title in the text, none on cancellation.
- **Acceptance:** Make the fake CLI fail: an error notification with the CLI's reason appears; cancel a running sync: no notification.
- **Owner:** E1
- **Plan status:** Same

## Editor tab (E6)

### KB-34 Knowledge base tab lifecycle
- **Feature:** `KnowledgeBaseTab.open(route, hosted)` opens or focuses a tab. The tab is not a file on disk and is never restored when the IDE restarts. Tab title is "Knowledge Base: <name>" (name from the hosted target or the status; "Knowledge Base" when unknown). One tab per hosted URL (the project's own local knowledge base counts as a null target): an existing tab is focused and moved to the requested route by setting the page's `location.hash` without a reload. Routes are hash paths of the acadus-kb single-page UI: empty for Today, `paper/<id>`, `concept/<slug>`, `challenge/<slug>`, `review`, `x/ideation/idea/<id>`. While starting, the tab shows "Starting the knowledge base…". A local tab starts the server in a background task "Starting the knowledge base"; a hosted tab runs `hostedAccess` in "Opening the hosted knowledge base". Failure shows "The knowledge base did not start: <reason>" (hosted: "did not open") with a Retry button. If the IDE cannot embed a browser it shows "This IDE cannot show web pages in an editor tab." with an "Open in Browser" button. Closing a local tab releases the project's server lease (KB-23); closing a hosted tab does not.
- **Kotlin:** `ui/kb/KnowledgeBaseEditor.kt`
- **Tests:** none
- **Strings:** inline literals (quoted above)
- **VS Code:** A webview panel (or custom editor with a non-persisted `WebviewPanel`, `serializer` not registered) showing the acadus-kb web UI. Plan: "the knowledge base opens in an editor tab (webview showing acadus-kb's web UI)". Implementation choices needed because a webview cannot load `http://127.0.0.1` arbitrary pages with added request headers: use `asExternalUri` and an iframe through a local reverse proxy in the extension host that adds the header (Proposed), or `vscode.env.openExternal` as the fallback. Record the chosen design in `PORT_NOTES.md`.
- **Acceptance:** Open the tab twice: one tab. Reload the window: no tab comes back. Close the tab and check with `ps` that the web server stops when no other folder uses it. Stop the server process and press Reload: the page comes back.
- **Owner:** E6
- **Plan status:** Same

### KB-35 Authentication, navigation and theme in the tab
- **Feature:** A local tab adds the header `X-Acadus-Token: <server token>` to every request whose URL is the local server's origin (equal to the origin or starting with `<origin>/`); a hosted tab adds `Authorization: Bearer <pat>` to requests for the server's origin only (same scheme, host and effective port, no user info, and only where a token may travel: https, or http to localhost). Navigation to any other http or https URL opens in the system browser and is cancelled in the tab; popups open in the system browser. The token never sits in a cookie shared between knowledge bases. The page follows the IDE's light or dark theme: on load end of the main frame and on theme changes the tab sets `localStorage['acadus-theme']` to `light` or `dark` and `document.documentElement.dataset.theme`.
- **Kotlin:** `ui/kb/KnowledgeBaseEditor.kt`, `adapters/kb/KbServers.kt`
- **Tests:** `KbServersTest` (`testTheTokenGoesToTheServersOriginAndNowhereElse`, `testATokenNeverTravelsOverPlainHttpToARemoteHost`)
- **Strings:** n/a
- **VS Code:** Same rules in the proxy or webview message handler; theme from `vscode.window.activeColorTheme.kind` (light, dark, high contrast maps to `dark` or `light` by kind) pushed through `postMessage` or the proxy-injected script.
- **Acceptance:** Open a hosted tab: network inspection shows `Authorization` only on requests to the server's origin. Click an external link: it opens in the browser, the tab stays. Switch the VS Code theme: the page's theme switches.
- **Owner:** E6
- **Plan status:** Same

### KB-36 Tab toolbar
- **Feature:** Labelled buttons in order: **Sync** (runs `Acadus.KnowledgeBase.Sync`), **Plan from idea** (plans the idea the page shows, matched by the URL fragment `#/x/ideation/idea/<idea id>` with id pattern `idea-<slug>-<6 chars>`; with no idea on screen it asks which idea; see `implementation.md`), **Trajectory** (opens the trajectory of the shown idea, else the idea chooser; see `ideation-experiments.md`), **Reload** (reloads the page, or restarts the server or access check when the server died or the tab never loaded), **Open in Browser** (the local login URL `http://127.0.0.1:<port>/?token=<token>`, or the hosted knowledge base's URL with `/`), **Help** (opens the knowledge base docs page).
- **Kotlin:** `ui/kb/KnowledgeBaseEditor.kt`
- **Tests:** none
- **Strings:** button labels above
- **VS Code:** Webview toolbar or editor title actions (`editor/title` with a custom `when` for the knowledge base panel).
- **Acceptance:** With the Ideation page of an idea open, Plan from idea prefills that idea. Open in Browser opens an authenticated page without prompting.
- **Owner:** E6
- **Plan status:** Same

## Settings and overview (extension)

### KB-37 Settings group "Literature Knowledge Base"
- **Feature:** Collapsible group with a comment ("An optional acadus-kb knowledge base of the project's papers. It lives in acadus.knowledge-base.path from .acadus/acadus.conf (default literature/) and is on once acadus-kb.toml exists there."), **acadus-kb executable:** (comment: a bare name is looked up on PATH and in `~/.local/bin`, where `uv tool install` puts it), **Budget per sync or add (USD):** (validation on apply: must parse above 0, else "Enter an amount above 0."), and for projects: **External knowledge base:** (absolute path outside the project, for you only; empty uses the in-project folder), **Connection:** (Local folder, Command (Docker, SSH), Server), **Command prefix:**, **Knowledge base there:** (remote root), **Server address:**, **Access token:** (password field; a stored token is never loaded into the field, placeholder "A token is stored; type to replace it"; text in it replaces the token on Apply; only stored when the address normalizes), **Knowledge base on the server:** (slug), buttons **Test connection**, **Sign out**, a status label, the list **Shared knowledge bases:**, **Refresh List** and **Update Subscriptions**. On Apply: a command connection needs a prefix ("A command connection needs the command prefix, for example docker exec -i NAME."); a server connection needs a valid address (KB-17 problem) and a slug ("A server connection needs the knowledge base's slug."); any non-blank address is validated.
- **Kotlin:** `settings/AcadusConfigurable.kt`
- **Tests:** none
- **Strings:** inline literals (quoted above)
- **VS Code:** Settings contributions for the non-secret fields (see `settings.md`); the token is entered through a command that stores it in SecretStorage (Proposed: `acadus.knowledgeBase.signIn`), with `signOut`, `testConnection`, and `updateSubscriptions` commands (Proposed). The Kotlin UI buttons become commands with the messages below.
- **Acceptance:** A Server connection with an `http://` remote address is rejected on save with the KB-17 text. Budget `0` is rejected. The token is never visible in settings JSON.
- **Owner:** E1
- **Plan status:** Changed

### KB-38 Server sign-in and subscription dialogs
- **Feature:** **Test connection** with a bad address shows a warning "Acadus: server connection" with the KB-17 problem; otherwise it checks the typed token (or the stored one when the field is empty; with none "No access token is stored for <server>. Enter one and test again.") and sets the status label: success "Signed in as <email>; <n> knowledge base(s) readable." and fills the list; failure shows the problem in red. **Sign out** asks "Remove the stored access token for <url> from the keychain? Your subscriptions stay in acadus-kb.toml, and pulling them needs a token again." (title "Acadus: sign out"), then deletes the token and the server entry, clears the field and list, status "Signed out of <url>.". **Refresh List** fills the list from `/api/me` with entries "<name> (<slug>, <role>)", pre-checking subscribed slugs ("No access token is stored for <server>. Enter one first." when none). **Update Subscriptions** requires no pending edits ("Apply your changes first; subscriptions use the saved server address and token.") and a saved address ("Enter and apply the server address first."), subscribes the checked and unsubscribes the unchecked ones that were subscribed (KB-16), then reports "Subscribed to <n> knowledge base(s), unsubscribed from <m>. Pull them with Tools > Acadus > Literature Knowledge Base > Pull Subscribed Knowledge Bases." (info, title "Acadus: subscriptions") or an error. Stored-rejected servers show "The server rejected the stored token (expired or revoked). Enter a new one." in red; known accounts show "Signed in as <email>.".
- **Kotlin:** `settings/AcadusConfigurable.kt`
- **Tests:** none
- **Strings:** inline literals (quoted above)
- **VS Code:** A multi-select quick pick of the readable knowledge bases (pre-selected: subscribed) replaces the check list; the other messages are modals and notifications with the same texts.
- **Acceptance:** With a stub server: sign in shows "Signed in as ..."; Update Subscriptions with one box checked appends one `[[upstreams]]` table; unchecking it removes the table.
- **Owner:** E1
- **Plan status:** Same

### KB-39 Overview block and Get Started step
- **Feature:** The Overview's "Knowledge base" block (KB-03 text, link "Open" when present else "Set up…", "Learn more" to the knowledge base docs). The Get Started checklist has an optional seventh step "Start a literature knowledge base (optional)" with button "Set up…", done when present, which never keeps the checklist open by itself.
- **Kotlin:** `ui/OverviewPanel.kt`, `ui/GetStartedPanel.kt`
- **Tests:** `GetStartedPanelTest`
- **Strings:** inline literals
- **VS Code:** Same block in the Overview view; the walkthrough has the optional step (see `setup.md`).
- **Acceptance:** Without a knowledge base the step is not marked done and "Set up…" runs KB-25.
- **Owner:** E4
- **Plan status:** Changed

### KB-40 Agent tools for the knowledge base
- **Feature:** `acadus_kb_*` tools (status, setup, show a record in the tab, sync and add plans with confirmation, pull, contribute) mirror the commands above; `acadus_kb_status` reports connection kind, subscriptions with last pull, and the server without the token.
- **Kotlin:** `mcp/KnowledgeBaseToolset.kt`
- **Tests:** `KnowledgeBaseOpsTest`, `AcadusMcpToolRegistrationTest`
- **Strings:** see `mcp-tools.json`
- **VS Code:** See `agents.md`.
- **Acceptance:** `agents.md` acceptance for the knowledge base toolset.
- **Owner:** E7
- **Plan status:** Same

## Unclear behaviour

- `engine/kb/KnowledgeBaseService.kt` `status()`: `agentsNeedReconnect` compares the stored version with the cached tool version only if `--version` has already run this session, so right after startup a changed acadus-kb version is not reported until something calls `tool()`.
- `ui/kb/KnowledgeBaseEditor.kt`: the JCEF header injection has no direct VS Code equivalent; how a webview in VS Code reaches a loopback server with a custom header is a design question for E6 (reverse proxy in the extension host is proposed above).
- `actions/kb/KnowledgeBaseActions.kt`: `ConnectAgentsToKnowledgeBaseAction` runs `checkTool`, which for a server connection with a missing acadus-kb still blocks the action although `connectHostedAgents` does not use acadus-kb; whether that is intended is not stated.
- `docs/knowledge-base.md` says the tab "is not reopened on restart"; no explicit VS Code behaviour is specified for windows that restore webviews.
