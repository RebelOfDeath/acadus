# Settings

Every IDE-specific setting of the Acadus plugin, its storage, its UI behaviour, and the VS Code form. Shared configuration (HOCON in `acadus.conf`) is listed too, since the settings page reads and layers it, but it stays in its files.

Conventions:

- Kotlin names are the field names of the `State` classes in `settings/` (relative to `src/main/kotlin/com/jetbrains/acadus/`).
- Decision D1 applies: VS Code never reads `.idea/` or the IDE `options/` folder. Project-level values move to resource-scoped `acadus.*` settings in `.vscode/settings.json`, per-user per-workspace values to `workspaceState`, secrets to `SecretStorage`.
- VS Code scopes used: `application` (user settings only), `machine` (user or remote settings only, never the workspace), `machine-overridable` (machine, and a workspace or folder may override it), `resource` (user, workspace, folder). Settings that choose a program the extension later runs are declared in `capabilities.untrustedWorkspaces.restrictedConfigurations`, so a repository cannot point the extension at its own binary before the workspace is trusted. The plugin has the same exposure in `.idea/acadus-runner.xml`; the MCP tool `acadus_update_setting` already asks the user to confirm those changes (`choosesExecutable`).
- Where Kotlin had two levels (application plus project, with seeding), VS Code's own layering replaces the seeding: a user-level value is the default of every workspace until a workspace sets its own. This is a deliberate difference to record in `PORT_NOTES.md` (SET-03).
- Owners use the workstream IDs of `docs/port-plan.md`.

## Where each Kotlin component stores its state

### SET-01 Storage map and isolation
- **Feature:** Five persistent state components and the password safe hold all IDE-specific state; the HOCON files are shared configuration. Further values live only in memory (see `on-disk.md` DSK-53).
- **Kotlin:** `settings/AcadusSettings.kt`, `settings/AcadusProjectSettings.kt`, `settings/RunnerSettings.kt`, `settings/KbServerCredentials.kt`, `settings/OverleafCredentials.kt`, `settings/AcadusConfig.kt`
- **Tests:** `RunnerSettingsTest`, `AcadusConfigLayeringTest`
- **Strings:** none
- **Storage:** see the table
- **Keys:** 

| Component | Level | Storage file | VS Code form |
|---|---|---|---|
| `AcadusSettings` | application | `<IDE config>/options/acadus.xml` | user settings (`application` or `machine` scope), `globalState` for `setupWizardShown` and the server list |
| `AcadusRunnerDefaults` | application | `<IDE config>/options/acadus-runner.xml` | user settings `acadus.runner.default`, `acadus.runner.acadusExpExecutable` |
| `AcadusProjectSettings` | project | `<project>/.idea/acadus.xml` | resource settings in `.vscode/settings.json` plus `workspaceState` for flags |
| `AcadusRunnerSettings` | project | `<project>/.idea/acadus-runner.xml` | resource settings `acadus.runner.kind`, `acadus.runner.acadusExpExecutable` |
| `AcadusWorkspaceSettings` | project, not shared | `<project>/.idea/workspace.xml` | `workspaceState` |
| `AcadusConfig` | project, shared file | `.acadus/acadus.conf`, `~/.acadus/acadus.conf`, bundled `reference.conf` | the same files |
| Password safe | application | IDE credential store, service `Acadus` | `SecretStorage` |

- **Proposed VS Code keys:** all keys of the draft table at the end of this file
- **VS Code:** as in the table; a guard test fails when any package source mentions `.idea` or `options/acadus` outside tests and docs
- **Acceptance:** open `python/examples/iris-classification` (its `.idea/acadus.xml` sets `latexPdfSync` to `AUTO`) in VS Code: `acadus.latex.pdfSync` reads `notify`, the default
- **Owner:** E1
- **Plan status:** Changed

### SET-02 Application-level keys of `AcadusSettings`
- **Feature:** The complete state of the IDE-wide component, in the order of the class. Each key's UI row is described in the later items.
- **Kotlin:** `settings/AcadusSettings.kt`
- **Tests:** `AgentSettingsPanelTest`, `AcadusConfigLayeringTest`
- **Strings:** see the later items
- **Storage:** `<IDE config>/options/acadus.xml`, component `AcadusSettings`
- **Keys:**

| Name | Type | Default | Notes |
|---|---|---|---|
| `manuscriptRoot` | string | `paper/` | seeds projects only; see SET-03 |
| `executionTimeoutSeconds` | int | 300 | UI range 1 to 3600 |
| `aiBackend` | enum `NONE`, `JETBRAINS_AI`, `HTTP`, `CLAUDE_CLI` | `CLAUDE_CLI` | `JETBRAINS_AI` is hidden in the UI and kept only to read old files |
| `httpEndpointBaseUrl` | string | empty | |
| `httpModelName` | string | empty | |
| `claudeCliExecutablePath` | string | `claude` | |
| `claudeCliModel` | string | `claude-sonnet-5` | |
| `codexExecutablePath` | string | `codex` | blank is saved as `codex` |
| `arsMode` | enum `OFF`, `CLAUDE_CLI`, `LOCAL_SCRIPTS` | `CLAUDE_CLI` | |
| `arsExecutablePath` | string | `claude` | |
| `arsCheckoutPath` | string | empty | |
| `latexEngine` | enum `LATEXMK`, `PDFLATEX`, `XELATEX`, `LUALATEX` | `LATEXMK` | |
| `compileAfterPropagate` | boolean | false | dead: nothing reads it (see Unclear) |
| `latexRootDocument` | string | empty | seeds projects only |
| `generatedValuesPath` | string | `acadus-values.tex` | seeds projects only |
| `autoRegenOnSave` | boolean | false | |
| `autoRegenMaxSeconds` | int | 30 | UI range 1 to 300 |
| `setupWizardShown` | boolean | false | once per install |
| `acadusKbExecutablePath` | string | `acadus-kb` | blank is saved as `acadus-kb` |
| `knowledgeBaseBudgetUsd` | double | 5.0 | must be above 0, else 5.0 on save |
| `knowledgeBaseServers` | list of `KbServerEntry` | empty | see SET-16 |
| `agentDefaultEngine` | string | `claude-cli` | blank is saved as `claude-cli` |
| `agentRoles` | list of `AgentRoleEntry(role, engine, model)` | empty | only roles with an engine or a model are kept |
| `implementTimeoutMinutes` | int | 60 | minimum 1 on save |
| `implementMaxCostUsd` | double | 10.0 | must be above 0, else 10.0 on save |
| `implementMcpIde`, `implementMcpKb`, `implementMcpExp` | boolean | true each | |

- **Proposed VS Code keys:** see the draft table
- **VS Code:** user settings; the default values and the blank-input fallbacks above are implemented once in a `resolveSettings()` function in `packages/core` and tested
- **Acceptance:** with no settings at all the resolved values equal the Defaults column; an empty `acadus.agents.codex.executablePath` resolves to `codex`
- **Owner:** E1
- **Plan status:** Same

### SET-03 Project-level keys of `AcadusProjectSettings` and the seeding rule
- **Feature:** The state of the per-project component, and `ensureSeeded`: on first access, the project copies `manuscriptRoot`, `latexRootDocument` and `generatedValuesPath` from the application values when its own are blank or default, copies `compileAfterPropagate`, and sets `seededFromAppSettings`. After that the project value stands alone. `generatedValuesPath()` returns the trimmed value or `acadus-values.tex`. `paperTemplate()` returns the recorded template, or, when the record says `plain`, the template whose class file sits in the manuscript folder (so a fresh clone is recognized).
- **Kotlin:** `settings/AcadusProjectSettings.kt`
- **Tests:** `ProjectScaffolderTest`, `GetStartedPanelTest`
- **Strings:** none
- **Storage:** `<project>/.idea/acadus.xml`, component `AcadusProjectSettings`
- **Keys:**

| Name | Type | Default | VS Code |
|---|---|---|---|
| `manuscriptRoot` | string | empty (seeded to `paper/`) | `acadus.manuscript.root` |
| `latexRootDocument` | string | empty | `acadus.latex.rootDocument` |
| `paperTemplate` | string | `plain` | `workspaceState` `acadus.paperTemplate`, with the file-based detection as fallback |
| `generatedValuesPath` | string | `acadus-values.tex` | `acadus.latex.generatedValuesPath` |
| `latexPdfSync` | enum `OFF`, `NOTIFY`, `AUTO` | `NOTIFY` | `acadus.latex.pdfSync` |
| `compileAfterPropagate` | boolean | false | dropped (dead) |
| `seededFromAppSettings` | boolean | false | dropped (VS Code layering) |
| `doNotAskAboutInit` | boolean | false | `workspaceState` `acadus.dismissed.init` |
| `missingValuesFileDismissed` | boolean | false | `workspaceState` `acadus.dismissed.missingValuesFile` |
| `onboardingDismissed`, `onboardingPropagated`, `onboardingApproved`, `onboardingCompiled` | boolean | false | `workspaceState` `acadus.onboarding.*` |
| `texifySuggestionDismissed` | boolean | false | dropped (no TeXiFy in VS Code) |
| `overleafRemoteUrl` | string | empty | `acadus.overleaf.remoteUrl` |
| `overleafLastSyncedCommit` | string | empty | `workspaceState` `acadus.overleaf.lastSyncedCommit` |
| `overleafAutoPullMinutes` | int | 0 | `acadus.overleaf.autoPullMinutes` |
| `zoteroLocalApiBaseUrl` | string | `http://127.0.0.1:23119` | `acadus.zotero.localApiBaseUrl` |
| `zoteroAdditionalGroupIds` | string | empty | `acadus.zotero.additionalGroupIds` |
| `zoteroBibPath` | string | `references.bib` | `acadus.zotero.bibPath` |
| `knowledgeBaseExternalPath` | string | empty | `acadus.knowledgeBase.externalPath` |
| `implementationWorktreeRoot` | string | empty | `acadus.implementation.worktreeRoot` |
| `knowledgeBaseAgentsConnectedPath`, `knowledgeBaseAgentsConnectedVersion` | string | empty | `workspaceState` `acadus.kb.agentsConnected` (object with `path`, `version`) |
| `knowledgeBaseConnection` | string `folder`, `command`, `server` | `folder` | `acadus.knowledgeBase.connection` |
| `knowledgeBaseCommand` | string | empty | `acadus.knowledgeBase.command` |
| `knowledgeBaseRemoteRoot` | string | empty | `acadus.knowledgeBase.remoteRoot` |
| `knowledgeBaseServerUrl` | string | empty | `acadus.knowledgeBase.serverUrl` |
| `knowledgeBaseServerSlug` | string | empty | `acadus.knowledgeBase.serverSlug` |

- **Proposed VS Code keys:** as in the table
- **VS Code:** no seeding. A user-level `acadus.manuscript.root` is the default of every workspace until the workspace sets its own (Kotlin froze the value at first access). `paperTemplate` is written by Initialize and Change Paper Template and read with the same detection fallback.
- **Acceptance:** set `acadus.manuscript.root` in user settings, open two workspaces: both use it; set it in one workspace: only that one changes; open a clone of a venue-template project with no workspace state: the template is detected from the files
- **Owner:** E1
- **Plan status:** Changed

### SET-04 Runner settings and precedence
- **Feature:** Which runner executes producers and where acadus-exp is. Project runner (`acadus-exp`, `built-in`, or blank for "use the default") falls back to the application default (`acadus-exp`); an unknown name normalizes to `acadus-exp`. The executable is the project value, else the application value, else detection (see DSK-46 in `on-disk.md`). Nothing in the plugin changes either value by itself: the missing-tool notification's "Use the built-in runner" is the only switch. UI group "Runner": a combo "Runner for this project:" (items: "Use the default (<default>)", `acadus-exp`, `built-in`; hidden in Settings for New Projects), a combo "Default runner:", a text field "acadus-exp executable:" (comment: "Leave empty to look on PATH, in ~/.local/bin (where uv tool install puts it), and in the project's .venv/bin."), a label showing what was detected ("Found: <path> (<source>); ... (version X)", "Not found: '<configured>' is not an executable.", "acadus-exp was not found.") refreshed on open, and links "Detect" and "Install acadus-exp" (runs `uv tool install git+https://github.com/JetBrains-Research/acadus-exp.git` through uv when found, else a dialog with the command). On Apply the executable path goes to the project component when a project is open, else to the default component.
- **Kotlin:** `settings/RunnerSettings.kt`, `settings/RunnerSettingsGroup.kt`, `adapters/exp/AcadusExpCli.kt`, `adapters/exp/AcadusExpInstaller.kt`
- **Tests:** `RunnerSettingsTest`
- **Strings:** literals in `RunnerSettingsGroup.kt`
- **Storage:** `options/acadus-runner.xml` (`AcadusRunnerDefaults`: `runner`, `acadusExpExecutablePath`) and `.idea/acadus-runner.xml` (`AcadusRunnerSettings`: `runner`, `acadusExpExecutablePath`)
- **Keys:** `AcadusRunnerDefaults.runner` string `acadus-exp`; `.acadusExpExecutablePath` string empty; `AcadusRunnerSettings.runner` string empty; `.acadusExpExecutablePath` string empty
- **Proposed VS Code keys:** `acadus.runner.default` (application), `acadus.runner.kind` (resource, empty means default), `acadus.runner.acadusExpExecutable` (machine-overridable, restricted in untrusted workspaces); commands "Acadus: Detect acadus-exp" and "Acadus: Install acadus-exp" replace the two links, and the detected path with its source and version is shown in the Overview view and in the Settings description of the key
- **VS Code:** one executable key replaces the pair; layering gives the same precedence (workspace over user)
- **Acceptance:** `RunnerSettingsTest` cases ported: default runner is `acadus-exp`; a project inherits the default until it sets its own; an unknown name falls back; a configured executable that does not exist is reported and never replaced by another; only the explicit action switches to the built-in runner; install runs `uv tool install` with the repository URL and a failed install shows the output
- **Owner:** C5
- **Plan status:** Same

### SET-05 AI rewrite settings
- **Feature:** Group "AI Rewrite". "Backend" combo (`CLAUDE_CLI`, `HTTP`, `NONE`) with the comment "Recommended: Claude CLI, uses the claude CLI already on this machine. HTTP calls an OpenAI-compatible endpoint. NONE only substitutes values, no rewriting." Rows shown only for `HTTP`: "Endpoint" (comment: Base URL, e.g. https://openrouter.ai/api/v1 or https://api.openai.com/v1), "Model" (comment: Model id, e.g. openai/gpt-4o-mini or gpt-4o), "API Key" (password field, comment "Stored in the system keychain."), and a "Test connection" button. Shown for `CLAUDE_CLI`: "Claude CLI model" (comment "Model alias or id. Defaults to claude-sonnet-5."); the Claude CLI path and Validate rows are hidden in the combined page (`showClaudeCliPath = false`), since the Agents group has them with a Check button. The setup wizard shows the same group with the path and Validate rows. A `provider` in a conf file wins over the backend setting.
  - Test connection: needs base URL, model and key, else the warning "Please fill in the base URL, model, and API key first." (dialog title "Acadus: test connection"). It POSTs `{"model":...,"messages":[{"role":"user","content":"ping"}],"max_tokens":1}` to `<base>/chat/completions` with `Authorization: Bearer <key>` (10 s connect, 15 s read) and shows "OK: HTTP <code>" for 200 to 299, else an error dialog "Error: HTTP <code>" or "Error: <message>". Resolution is the same as a rewrite's: conf file value, then the typed value, then the bundled default; the key typed in the field wins over the stored key.
  - The API key field is filled on open with the currently resolved key (environment variable, user conf file or password safe), and Apply stores it in the password safe only when the field text changed and a project is open.
- **Kotlin:** `settings/AiRewriteSettingsGroup.kt`, `settings/AcadusConfigurable.kt` (`testConnection`, `testRequest`), `adapters/AiRewriteService.kt`, `ui/AcadusSetupWizardDialog.kt`
- **Tests:** `AcadusConfigLayeringTest`, `AiRewriteFallbackTest`
- **Strings:** `settings.aiBackend`, `settings.aiBackend.none`, `settings.aiBackend.jetbrainsAi`, `settings.aiBackend.http`, `settings.httpEndpoint`, `settings.httpModel`; the rest are literals
- **Storage:** `AcadusSettings` plus password safe key `acadus.ai.apiKey`
- **Keys:** `aiBackend`, `httpEndpointBaseUrl`, `httpModelName`, `claudeCliModel` (and `claudeCliExecutablePath`, SET-06)
- **Proposed VS Code keys:** `acadus.ai.backend`, `acadus.ai.http.baseUrl`, `acadus.ai.http.model`, `acadus.ai.claudeCli.model`; commands "Acadus: Set AI API Key" (input box with `password: true`, stores in `SecretStorage`, empty clears) and "Acadus: Test AI Connection". The key is never shown back, which differs from the IDE field that prefills the resolved key.
- **VS Code:** `JETBRAINS_AI` is not offered; an old value reads as the default
- **Acceptance:** with backend `http` and no endpoint, a rewrite falls back to substitution with a notification; Test AI Connection with a local fake server shows `OK: HTTP 200` and with a 401 shows the error; the key never appears in settings JSON or logs
- **Owner:** C4
- **Plan status:** Same

### SET-06 Agents settings (engines, roles)
- **Feature:** Group "Agents": "Default engine" combo (installed engines plus the saved one if no longer installed, comment `agent.settings.defaultEngineComment`); one row per installed engine, with a text field for the program path on `claude-cli` (bound to `claudeCliExecutablePath`) and `codex-cli` (`codexExecutablePath`), a label comment for `openai-compatible` (`agent.settings.openaiComment`) and a "Check" button whose result label turns red when the engine is unavailable; then one row per role (`rewrite`, `citation-check`, `template-migration`, `plan`, `implement`, `health-check`) with an engine combo (first item "Default engine" meaning blank, then the installed engines, plus a saved engine that is no longer installed) and a model text field. Saving drops roles with neither engine nor model. A blank default engine saves as `claude-cli`; a blank codex path saves as `codex`. Engine resolution per role: conf file `acadus.agents.roles.<role>.engine`, row, the AI rewrite backend (for `rewrite` only), conf file default engine, settings default engine; model: conf file, row, and for `rewrite` on `claude-cli` the Claude CLI model setting.
- **Kotlin:** `settings/AgentRolesSettingsGroup.kt`, `agents/AgentRoleResolver.kt`, `agents/AgentJob.kt` (`AgentRole.ALL`), `settings/AcadusConfigurable.kt`
- **Tests:** `AgentSettingsPanelTest`, `AgentRoleConfigFileTest`, `AgentServiceTest`
- **Strings:** `agent.settings.group`, `agent.settings.defaultEngine`, `agent.settings.defaultEngineComment`, `agent.settings.useDefault`, `agent.settings.enginesComment`, `agent.settings.claudePathComment`, `agent.settings.codexPathComment`, `agent.settings.openaiComment`, `agent.settings.check`, `agent.settings.checking`, `agent.settings.rolesComment`; errors `agent.error.unknownEngine`, `agent.error.engineUnavailable`, `agent.error.engineNotInstalled`
- **Storage:** `AcadusSettings.agentDefaultEngine`, `agentRoles`, `claudeCliExecutablePath`, `codexExecutablePath`
- **Keys:** see SET-02
- **Proposed VS Code keys:** `acadus.agents.defaultEngine`, `acadus.agents.roles` (one object: role name to `{engine, model}`), `acadus.agents.claudeCli.executablePath`, `acadus.agents.codex.executablePath`; the roles table is edited in the settings JSON, and the command "Acadus: Configure Agent Roles" opens a quick pick per role as a friendlier path
- **VS Code:** if the optional `vscode.lm` engine is added (plan, "New, optional"), it appears as one more engine id in the same pickers
- **Acceptance:** the three `AgentSettingsPanelTest` cases hold for the VS Code form (installed engines are offered, a saved engine that is not installed stays selectable and shown, the two CLI engines have path settings); a role row overrides the default engine; a conf file value overrides the row
- **Owner:** C4
- **Plan status:** Same

### SET-07 Engine Check buttons
- **Feature:** "Check" next to each engine runs the engine's own test off the UI thread and shows the result text next to the button, red when unavailable, changing no setting. `claude-cli`: a real headless call with the path as typed (up to about a minute). `codex-cli`: `codex --version` and `codex login status` with the path as typed. `openai-compatible`: a `GET` of `<endpoint>/models` with the key, using the endpoint and key as typed (typed key, else the resolved key). Label text while running: "Checking...".
- **Kotlin:** `settings/AcadusConfigurable.kt` (`checkEngine`), `settings/AgentRolesSettingsGroup.kt`, `agents/AgentEngine.kt` (`AgentEngines.check`), `agents/openai/OpenAiCompatibleEngine.kt` (`checkConnection`), `agents/codexcli/CodexCliEngine.kt`, `agents/claudecli/ClaudeCliEngine.kt`
- **Tests:** `ClaudeCliEngineTest`, `CodexCliEngineTest`, `OpenAiCompatibleEngineTest`, `AgentSettingsPanelTest`
- **Strings:** `agent.settings.check`, `agent.settings.checking`
- **Storage:** none
- **Keys:** none
- **Proposed VS Code keys:** none; command "Acadus: Check Agent Engine" (quick pick of engines) shows the result in a notification and the Output channel; the same call also backs `acadus_check_environment`
- **VS Code:** the path used is the saved setting (VS Code settings are saved on edit), so "as typed" collapses to "as saved"
- **Acceptance:** Check on `codex-cli` with a fake program reports its version and login state; Check on an unreachable endpoint reports the failure and leaves settings unchanged
- **Owner:** C4
- **Plan status:** Same

### SET-08 Implementation settings
- **Feature:** Group "Implementation": "Worktree folder" (per project; comment "Where each implement job gets its own git worktree, outside the project. Empty means <project parent>/.acadus-worktrees/<project>/."), "Time limit (minutes)" (integer 1 to 1440), "Cost limit (USD)" (text, comment "Passed to engines that can enforce a cost cap. Other engines are limited by the time limit."; a non-number or a value not above 0 saves as 10.0), and three checkboxes for the MCP servers the agent may use: the IDE's Acadus tools ("when the IDE's MCP server is running"), "acadus-kb, read-only: reading the idea and its grounding", "acadus-exp, to run the smoke configuration". The preparation fails when the worktree folder lies inside the project or cannot be created.
- **Kotlin:** `settings/ImplementationSettingsGroup.kt`, `implementation/ImplementationService.kt`
- **Tests:** `ImplementationFlowTest`
- **Strings:** literals
- **Storage:** `AcadusSettings` (`implementTimeoutMinutes`, `implementMaxCostUsd`, `implementMcpIde`, `implementMcpKb`, `implementMcpExp`), `AcadusProjectSettings.implementationWorktreeRoot`
- **Keys:** see SET-02 and SET-03
- **Proposed VS Code keys:** `acadus.implementation.worktreeRoot`, `.timeoutMinutes`, `.maxCostUsd`, `.mcp.ide`, `.mcp.kb`, `.mcp.exp`; the `mcp.ide` description says "the extension's Acadus tools (when the extension's MCP server is running)"
- **VS Code:** the settings editor enforces the integer range; the cost fallback (invalid or 0 becomes 10) is applied at read time
- **Acceptance:** a worktree folder inside the project is refused with the message naming it; an empty folder setting uses `<project parent>/.acadus-worktrees/<project>/`
- **Owner:** C8
- **Plan status:** Same

### SET-09 LaTeX settings
- **Feature:** Group "LaTeX": an "Engine" combo (`LATEXMK`, `PDFLATEX`, `XELATEX`, `LUALATEX`) with buttons "Validate" (checks the engine is on `PATH`; info dialog "Found: <detail>" or warning "Not found on PATH. <detail>", title "Acadus: LaTeX toolchain check") and "Download / Install" (opens the official TeX distribution page for the OS), comment "Validate checks that the selected engine is on PATH. Install opens the official download page for this platform if nothing is found."; "Root document" (comment: Leave empty for auto-detection (% !TEX root or \documentclass)); "Generated values file path"; "PDF sync" (comment "OFF: never, NOTIFY: show balloon, AUTO: compile automatically"). The notification offering "Always compile automatically" sets PDF sync to `AUTO`. The same engine row is used in the setup wizard.
- **Kotlin:** `settings/LaTeXEngineRow.kt`, `settings/AcadusConfigurable.kt` (`validateLatexEngine`), `engine/latex/LaTeXToolchainCheck.kt`, `engine/latex/LaTeXPdfSyncService.kt`
- **Tests:** `LaTeXCompilationTest`, `LaTeXProjectServiceTest`
- **Strings:** `settings.latex.group`, `settings.latex.engine`, `settings.latex.rootDocument`, `settings.latex.rootDocumentHint`, `settings.latex.generatedValues`
- **Storage:** `AcadusSettings.latexEngine`; `AcadusProjectSettings.latexRootDocument`, `generatedValuesPath`, `latexPdfSync`
- **Keys:** see SET-02 and SET-03
- **Proposed VS Code keys:** `acadus.latex.engine`, `acadus.latex.rootDocument`, `acadus.latex.generatedValuesPath`, `acadus.latex.pdfSync`; commands "Acadus: Validate LaTeX Engine" and "Acadus: Install LaTeX"
- **VS Code:** the description of `generatedValuesPath` repeats the rule that `acadus.sty` loads only `acadus-values.tex` and any other path needs a manual `\input`
- **Acceptance:** Validate with `pdflatex` missing from `PATH` shows the not-found message and offers the install page; a root document that does not exist falls back to detection; choosing "Always compile automatically" in the notification sets `acadus.latex.pdfSync` to `auto`
- **Owner:** C3
- **Plan status:** Same

### SET-10 Citation checking (ARS) settings
- **Feature:** Collapsible group "Citation Checking (ARS)": "Citation checking (ARS)" combo (`OFF`, `CLAUDE_CLI`, `LOCAL_SCRIPTS`), "Claude Code executable path", "ARS checkout path", and the licence notice `settings.arsLicenseNotice`. `isConfigured` is true for `CLAUDE_CLI` when the path is non-blank and for `LOCAL_SCRIPTS` when the checkout path is non-blank. `LOCAL_SCRIPTS` runs `python3 <checkout>/scripts/verify_passport.py [--json] <bib>` with a 120 second limit.
- **Kotlin:** `settings/AcadusConfigurable.kt`, `adapters/ArsAdapter.kt`
- **Tests:** `ArsAdapterTest`, `CheckCitationsActionTest`
- **Strings:** `settings.arsMode`, `settings.arsMode.off`, `settings.arsMode.claudeCli`, `settings.arsMode.localScripts`, `settings.arsExecutablePath`, `settings.arsCheckoutPath`, `settings.arsLicenseNotice`
- **Storage:** `AcadusSettings.arsMode`, `arsExecutablePath`, `arsCheckoutPath`
- **Keys:** see SET-02
- **Proposed VS Code keys:** `acadus.citations.mode`, `acadus.citations.claudeExecutablePath`, `acadus.citations.arsCheckoutPath`; the licence notice is the `markdownDescription` of `acadus.citations.mode`
- **VS Code:** the two path settings are `machine` scope and restricted in untrusted workspaces
- **Acceptance:** with mode `off` the Check Citations command reports that checking is not configured; `local-scripts` with an empty checkout path reports the same
- **Owner:** C7
- **Plan status:** Same

### SET-11 Overleaf settings
- **Feature:** Collapsible group "Overleaf Sync": "Overleaf git URL" (comment: paste the git URL from the project menu, just the project id, or `https://git@git.overleaf.com/<project id>`; Apply normalizes it to `https://git.overleaf.com/<project id>`), "Git token" (password field, comment "Stored in system keychain, never written to a project file."), "Auto-pull interval (minutes, 0 = manual only)" (0 to 1440, takes effect the next time the project opens), "Sync now" button (pulls and opens conflict review; with no URL the warning "Enter an Overleaf git URL first." is shown). The token field shows the stored token for the URL, else the account-wide default token. Apply stores the token keyed by the URL only when the field text changed and the URL is non-blank; an empty field clears it.
- **Kotlin:** `settings/AcadusConfigurable.kt`, `settings/OverleafCredentials.kt`, `adapters/OverleafUrlNormalizer.kt`, `startup/OverleafAutoPullScheduler.kt`, `ui/OverleafConnectPanel.kt`
- **Tests:** `OverleafUrlNormalizerTest`, `OverleafSyncAdapterTest`
- **Strings:** `settings.overleaf.group`, `settings.overleaf.remoteUrl`, `settings.overleaf.token`, `settings.overleaf.autoPull`
- **Storage:** `AcadusProjectSettings.overleafRemoteUrl`, `overleafAutoPullMinutes`, `overleafLastSyncedCommit`; password safe `acadus.overleaf.token:<url>` and `acadus.overleaf.token:default`
- **Keys:** see SET-03
- **Proposed VS Code keys:** `acadus.overleaf.remoteUrl`, `acadus.overleaf.autoPullMinutes`; commands "Acadus: Set Overleaf Token" (per URL, with an option to also store the account default) and "Acadus: Sync Overleaf Now" (the existing Pull command); the URL is normalized when read, so a pasted form in settings JSON also works
- **VS Code:** the token is never shown back; the auto-pull interval is read when the workspace opens and on settings change (a small improvement that does not conflict with "takes effect on next open")
- **Acceptance:** `https://git@git.overleaf.com/abc123`, `abc123` and `https://git.overleaf.com/abc123` all become `https://git.overleaf.com/abc123`; a project with interval 5 pulls about every five minutes; clearing the token removes the secret
- **Owner:** C7
- **Plan status:** Same

### SET-12 Zotero settings
- **Feature:** Collapsible group "Zotero Library": "Local API base URL" (comment: reachable while Zotero is running with Settings > Advanced > "Allow other applications" enabled), a note that the personal library and every group library are discovered automatically, "Additional group ids" (comma-separated fallback), ".bib file path" (relative to the root document's folder, else the manuscript root, else the project root; Acadus only touches entries it added), and a "Test connection" button (info dialog with the detail on success, warning dialog on failure, title "Acadus: Zotero connection").
- **Kotlin:** `settings/AcadusConfigurable.kt`, `adapters/ZoteroAdapter.kt`
- **Tests:** `ZoteroAdapterTest`, `BibSyncServiceTest`
- **Strings:** `settings.zotero.group`, `settings.zotero.localApiBaseUrl`, `settings.zotero.additionalGroupIds`, `settings.zotero.bibPath`
- **Storage:** `AcadusProjectSettings.zoteroLocalApiBaseUrl`, `zoteroAdditionalGroupIds`, `zoteroBibPath`
- **Keys:** see SET-03
- **Proposed VS Code keys:** `acadus.zotero.localApiBaseUrl`, `acadus.zotero.additionalGroupIds`, `acadus.zotero.bibPath`; command "Acadus: Test Zotero Connection"
- **VS Code:** the base URL is restricted to loopback addresses in the description only; the code accepts what Kotlin accepts
- **Acceptance:** with Zotero closed the test reports it cannot connect and says how to enable the local API; with it running it lists the libraries it found
- **Owner:** C7
- **Plan status:** Same

### SET-13 Knowledge base application settings
- **Feature:** Collapsible group "Literature Knowledge Base", top rows: a comment explaining that the knowledge base lives in `acadus.knowledge-base.path` (default `literature/`) and is on once `acadus-kb.toml` exists; "acadus-kb executable:" (bare name looked up on `PATH` and in `~/.local/bin`); "Budget per sync or add (USD):" with validation on apply, error "Enter an amount above 0.", comment "Each sync or add started from the IDE or by an agent stops starting model calls at this amount." Agents can lower the budget for a run and never raise it; the MCP tool reports it read-only.
- **Kotlin:** `settings/AcadusConfigurable.kt`, `adapters/kb/AcadusKbCli.kt`, `mcp/KnowledgeBaseToolset.kt`
- **Tests:** `AcadusKbCliTest`, `KnowledgeBaseOpsTest`
- **Strings:** literals
- **Storage:** `AcadusSettings.acadusKbExecutablePath`, `knowledgeBaseBudgetUsd`
- **Keys:** see SET-02
- **Proposed VS Code keys:** `acadus.knowledgeBase.executablePath` (machine, restricted), `acadus.knowledgeBase.budgetUsd` (application, `exclusiveMinimum` 0)
- **VS Code:** the schema validation replaces the apply-time error; a value that reaches the code as 0 or negative resolves to 5
- **Acceptance:** a budget of 0 shows the settings editor's validation message; an agent asking for a larger budget than the setting gets the setting's value (`KnowledgeBaseOps.budget` takes the smaller of the two)
- **Owner:** C6
- **Plan status:** Same

### SET-14 Knowledge base project connection
- **Feature:** Shown only with a project open. "External knowledge base:" (absolute path, for you only; empty uses the in-project folder), "Connection:" combo (Local folder, Command (Docker, SSH), Server), "Command prefix:" (program and arguments, parsed with quotes and no shell, for example `docker exec -i roham-kb`), "Knowledge base there:" (the folder as that command sees it, for example `/kb`), "Server address:", "Knowledge base on the server:" (the slug). Apply validation: a command connection needs a non-empty prefix ("A command connection needs the command prefix, for example docker exec -i NAME."), a server connection needs a valid address and a slug ("A server connection needs the knowledge base's slug."), and any non-blank address must pass `KbServers.problem` (plain `http` only for `localhost`); errors are `ConfigurationException`s titled "Literature Knowledge Base". The stored address is normalized.
- **Kotlin:** `settings/AcadusConfigurable.kt` (`knowledgeBaseConnectionRows`, `validateKbConnection`), `engine/kb/KbConnection.kt`, `adapters/kb/KbServers.kt`
- **Tests:** `KbServersTest`, `KnowledgeBaseServiceTest`
- **Strings:** literals
- **Storage:** `AcadusProjectSettings` (`knowledgeBaseExternalPath`, `knowledgeBaseConnection`, `knowledgeBaseCommand`, `knowledgeBaseRemoteRoot`, `knowledgeBaseServerUrl`, `knowledgeBaseServerSlug`)
- **Keys:** see SET-03
- **Proposed VS Code keys:** `acadus.knowledgeBase.externalPath`, `.connection`, `.command`, `.remoteRoot`, `.serverUrl`, `.serverSlug`. Scope `machine-overridable` for the path and command (they are machine-specific), `resource` for the rest. Validation moves to the actions that use the connection (a diagnostic on the Knowledge Base view and a message when Open or Sync runs), since the settings editor cannot reject cross-field combinations.
- **VS Code:** the command prefix is parsed with the same quote rules and never run through a shell
- **Acceptance:** `connection = command` with an empty prefix makes Open Knowledge Base report the required prefix; `http://kb.example.org` is rejected and `http://localhost:8421` accepted; the server address is stored without a trailing slash
- **Owner:** C6
- **Plan status:** Same

### SET-15 Knowledge base server sign-in controls
- **Feature:** Rows "Access token:" (password field that is never prefilled; an empty field keeps the stored token, typed text replaces it; placeholder "A token is stored; type to replace it" when one exists), buttons "Test connection" (calls `/api/me` with the typed token or the stored one, shows "Signed in as <email>; <n> knowledge base(s) readable." or the problem, and fills the readable list; with no token: "No access token is stored for <server>. Enter one and test again."), "Sign out" (confirm "Remove the stored access token for <url> from the keychain? Your subscriptions stay in acadus-kb.toml, and pulling them needs a token again."; removes the token and the server entry), a status label (red text "The server rejected the stored token (expired or revoked). Enter a new one." when `rejected`), the list "Shared knowledge bases:" (items "<name> (<slug>, <role>)", checked when subscribed), and buttons "Refresh List" and "Update Subscriptions". Update Subscriptions refuses while settings are modified ("Apply your changes first; subscriptions use the saved server address and token.") or without a saved server ("Enter and apply the server address first."), subscribes the checked ones, unsubscribes the unchecked ones that were subscribed, and reports "Subscribed to N knowledge base(s), unsubscribed from M. Pull them with Tools > Acadus > Literature Knowledge Base > Pull Subscribed Knowledge Bases." (needs a local folder connection and acadus-kb 2.0.0 or later).
- **Kotlin:** `settings/AcadusConfigurable.kt`, `settings/KbServerCredentials.kt`, `engine/kb/KbServerSession.kt`, `adapters/kb/KbServerClient.kt`, `engine/kb/KnowledgeBaseService.kt`
- **Tests:** `KbServerClientTest`, `KnowledgeBaseServerTest`, `KbServersTest`
- **Strings:** literals
- **Storage:** password safe `acadus.kb.pat:<server>`; `KbServerSettings` entries (SET-16)
- **Keys:** none
- **Proposed VS Code keys:** none; commands "Acadus: Knowledge Base: Sign In" (token input box), "Sign Out", "Test Server Connection", "Manage Shared Knowledge Bases" (a multi-select quick pick preselecting the subscribed ones), with the same texts; `SecretStorage` key `acadus.kb.pat:<server>`
- **VS Code:** the token never reaches a setting, a log or an argument (`ACADUS_PAT_<HOST>` environment variable for the child process)
- **Acceptance:** sign in with a fake server returning 200 then 401: the status shows the rejection and the token stays until replaced or removed; sign out clears the secret; subscription changes write and remove `[[upstreams]]` blocks
- **Owner:** C6
- **Plan status:** Same

### SET-16 Signed-in server list (`KbServerEntry`)
- **Feature:** `knowledgeBaseServers` holds `{url, email, rejected, checkedAt}` for every server the user signed in to: address and account name only. `signedIn` records a success and clears an earlier rejection; `remember(newToken = true)` clears `rejected` and `email`; `markRejected` sets the flag on a 401 and keeps the token; `forget` removes the entry. Addresses compare after normalization.
- **Kotlin:** `settings/KbServerCredentials.kt` (`KbServerSettings`, `KbServerEntry`), `adapters/kb/KbServers.kt`
- **Tests:** `KbServersTest`, `KnowledgeBaseServerTest`
- **Strings:** none
- **Storage:** `AcadusSettings.knowledgeBaseServers`
- **Keys:** `url` string, `email` string, `rejected` boolean false, `checkedAt` string (ISO instant)
- **Proposed VS Code keys:** none; `globalState` key `acadus.kb.servers` (array of the same objects)
- **VS Code:** global, not a setting, since it holds an account name
- **Acceptance:** a 401 sets `rejected`; a new token clears it
- **Owner:** C6
- **Plan status:** Same

### SET-17 Flags and bookkeeping state
- **Feature:** Booleans and strings that are state, not preferences: the first-run wizard flag (`setupWizardShown`, set before the dialog opens, so closing it still counts), the init-prompt and values-file-prompt dismissals, the onboarding checklist progress (`onboardingPropagated` set after the first propagation or the Get Started step, `onboardingApproved` after the first approved rewrite or `acadus_apply_rewrite`, `onboardingCompiled` after the first successful compile, `onboardingDismissed` by the dismiss link, which hides the Get Started panel), the TeXiFy suggestion dismissal, `overleafLastSyncedCommit`, `knowledgeBaseAgentsConnectedPath` and `...Version`, and `paperTemplate`. The MCP `acadus_status` reports the three onboarding booleans as `regenerated`, `rewriteApproved` and `pdfCompiled`.
- **Kotlin:** `settings/AcadusProjectSettings.kt`, `settings/AcadusSettings.kt`, `startup/AcadusStartupActivity.kt`, `ui/GetStartedPanel.kt`, `ui/RewriteApprovalFlow.kt`, `engine/latex/LaTeXPdfSyncService.kt`, `mcp/ProvenanceToolset.kt`
- **Tests:** `GetStartedPanelTest`
- **Strings:** notification literals in `AcadusStartupActivity.kt` ("This looks like a research project. Set up Acadus?", "Acadus values file not generated yet", "Install TeXiFy IDEA for full LaTeX support")
- **Storage:** see SET-03
- **Keys:** see SET-03
- **Proposed VS Code keys:** `workspaceState` keys `acadus.onboarding.dismissed|propagated|approved|compiled`, `acadus.dismissed.init`, `acadus.dismissed.missingValuesFile`, `acadus.overleaf.lastSyncedCommit`, `acadus.kb.agentsConnected`, `acadus.paperTemplate`; `globalState` key `acadus.setupWalkthroughShown` for the one-time walkthrough open
- **VS Code:** the TeXiFy suggestion has no counterpart; the wizard flag becomes the one-time opening of the Get Started walkthrough
- **Acceptance:** dismissing the init prompt in a workspace suppresses it there only; after the first compile the Get Started "compile" step is checked and stays checked after reload
- **Owner:** E1
- **Plan status:** Changed

### SET-18 Last target per producer
- **Feature:** `AcadusWorkspaceSettings.lastTargets` maps a producer id to the target name chosen last; a blank target removes the entry. The picker preselects it. Kept out of git.
- **Kotlin:** `settings/RunnerSettings.kt`, `ui/TargetPicker.kt`
- **Tests:** `RunnerSettingsTest` (`testTheLastTargetPerProducerIsRememberedInTheWorkspaceFile`)
- **Strings:** none
- **Storage:** `.idea/workspace.xml`
- **Keys:** `lastTargets` map of string to string, empty
- **Proposed VS Code keys:** `workspaceState` key `acadus.lastTargets`
- **VS Code:** same semantics
- **Acceptance:** pick `cluster` for producer `train`, reload the window: the picker preselects `cluster`; choose the implicit local target: the entry is removed
- **Owner:** C5
- **Plan status:** Same

### SET-19 Secrets
- **Feature:** Four secrets, all via the password safe in the plugin: the HTTP API key, the Overleaf token per remote URL, the Overleaf account default token, and the acadus-kb access token per server. The API key is also read from `ACADUS_API_KEY`, `OPENAI_API_KEY` and `acadus.ai.http.api-key` in `~/.acadus/acadus.conf`, in that order, before the password safe. `acadus_set_secret` stores or clears `ai_api_key`, `overleaf_token` (needs a connected remote) and `overleaf_account_token`, and cannot read them. `acadus_get_settings` reports presence only (`aiApiKey`, `overleafToken`, `overleafAccountToken`).
- **Kotlin:** `settings/AcadusConfig.kt`, `settings/OverleafCredentials.kt`, `settings/KbServerCredentials.kt`, `mcp/SettingsToolset.kt`
- **Tests:** `AcadusConfigLayeringTest`, `KbServersTest`
- **Strings:** the missing-key message in `OpenAiCompatibleEngine.kt`
- **Storage:** password safe, service `Acadus`, keys `acadus.ai.apiKey`, `acadus.overleaf.token:<url>`, `acadus.overleaf.token:default`, `acadus.kb.pat:<server>`
- **Keys:** none
- **Proposed VS Code keys:** `SecretStorage` keys with the same strings
- **VS Code:** secrets of the Kotlin plugin are not migrated (D1); the user enters them again
- **Acceptance:** the resolution order above holds in a vitest with a fake secret store; presence flags are reported without values
- **Owner:** E1
- **Plan status:** Same

### SET-20 HOCON keys `acadus.ai.*`
- **Feature:** Shared file configuration for rewrites and the HTTP engine. `provider` (`http`, `claude-cli`, `none`) is only an explicit override: the bundled default `http` is never used as an effective provider, since `rewriteBackend` consults `aiProviderOverride()` and otherwise the Settings value. `context` (`sentence` default, `paragraph`). The rest are read through `layered` (explicit file value, then the Settings value, then the bundled default) for `http.base-url`, `http.model`, `claude-cli.executable-path`, `claude-cli.model`, and directly for the numeric keys.
- **Kotlin:** `settings/AcadusConfig.kt`, `agents/AgentRoleResolver.kt`, `adapters/AiRewriteService.kt`, `agents/openai/OpenAiCompatibleEngine.kt`
- **Tests:** `AcadusConfigLayeringTest`, `AiRewriteFallbackTest`
- **Strings:** none
- **Storage:** `.acadus/acadus.conf`, `~/.acadus/acadus.conf`, `reference.conf`
- **Keys:**

| Key | Type | Bundled default | Layer notes |
|---|---|---|---|
| `acadus.ai.provider` | string | `http` (unused as effective) | explicit override only |
| `acadus.ai.context` | string | `sentence` | |
| `acadus.ai.http.base-url` | string | empty | layered with Settings |
| `acadus.ai.http.model` | string | `openai/gpt-4o-mini` | layered with Settings |
| `acadus.ai.http.api-key` | string | none | user file only; removed from the project layer |
| `acadus.ai.http.temperature` | double | 0.2 | |
| `acadus.ai.http.max-tokens` | int | 400 | |
| `acadus.ai.http.request-timeout-seconds` | int | 60 | |
| `acadus.ai.claude-cli.executable-path` | string | `claude` | layered with Settings |
| `acadus.ai.claude-cli.model` | string | empty | layered with Settings |
| `acadus.ai.claude-cli.request-timeout-seconds` | int | 60 | |

- **Proposed VS Code keys:** none; the keys stay in the files
- **VS Code:** same HOCON layering through the C4 reader
- **Acceptance:** the three `AcadusConfigLayeringTest` cases: the Settings endpoint wins over the bundled default, no endpoint exists when nothing is configured, an explicit file value wins over Settings
- **Owner:** C4
- **Plan status:** Same

### SET-21 HOCON keys `acadus.agents.*`
- **Feature:** `acadus.agents.default-engine` and `acadus.agents.roles.<role>.engine` and `.model` override the Settings default engine and the role table. Blank values are ignored. No bundled default exists on purpose.
- **Kotlin:** `settings/AcadusConfig.kt` (`agentRoleOverride`, `agentDefaultEngineOverride`), `agents/AgentRoleResolver.kt`
- **Tests:** `AgentRoleConfigFileTest`
- **Strings:** none
- **Storage:** the two conf files
- **Keys:** `acadus.agents.default-engine` string, `acadus.agents.roles.<role>.engine` string, `acadus.agents.roles.<role>.model` string; none has a default
- **Proposed VS Code keys:** none
- **VS Code:** same
- **Acceptance:** the four `AgentRoleConfigFileTest` cases: nothing is overridden without a file, file engine and model win over the row, the file default engine wins over the Settings default, a blank file value is ignored
- **Owner:** C4
- **Plan status:** Same

### SET-22 HOCON key `acadus.knowledge-base.path`
- **Feature:** Project-relative folder of the knowledge base, default `literature`; an absolute value is used as is; blank falls back to `literature`. The per-user external path setting wins over it.
- **Kotlin:** `settings/AcadusConfig.kt` (`knowledgeBasePath`), `engine/kb/KnowledgeBaseService.kt`
- **Tests:** `KnowledgeBaseServiceTest`
- **Strings:** none
- **Storage:** `.acadus/acadus.conf`
- **Keys:** `acadus.knowledge-base.path` string `literature`
- **Proposed VS Code keys:** none
- **VS Code:** same
- **Acceptance:** with the key set to `refs/kb` the KB root is `<project>/refs/kb`; with an external path setting the external path wins
- **Owner:** C6
- **Plan status:** Same

### SET-23 Config layering, caching and the API key rule
- **Feature:** Effective config is `project file`, then `user file`, then `reference.conf`, resolved. The "override only" view (project plus user, without the bundled file) tells an explicit choice from a bundled default. The cache is rebuilt when either file's modification time changes, and `invalidate()` (called after `acadus_update_setting` of an IDE-scope key and by the KB link) drops the effective cache. A parse failure of a layer yields an empty layer without a message. `acadus.ai.http.api-key` is stripped from the project layer, with the warning notification; resolution of the key ignores the project file entirely.
- **Kotlin:** `settings/AcadusConfig.kt`, `startup/AcadusVfsListener.kt` (conf file changes trigger a graph rebuild decision)
- **Tests:** `AcadusConfigLayeringTest`
- **Strings:** the warning title "Acadus: api-key found in .acadus/acadus.conf" and its body are literals
- **Storage:** none
- **Keys:** none
- **Proposed VS Code keys:** none
- **VS Code:** a file watcher on both conf files replaces the mtime check; the warning is a `showWarningMessage`
- **Acceptance:** edit `~/.acadus/acadus.conf` while the window is open: the next rewrite uses the new value without a reload; a malformed file behaves as absent
- **Owner:** C4
- **Plan status:** Same

### SET-24 Skill Registry page
- **Feature:** Sub-page Settings > Tools > Acadus > Skill Registry, the dialog "Acadus: Skill Registry" (modal off, one Close button) opened by `Acadus.OpenSkillRegistry` and by the Overview's AI agents line, and the registry panel itself: a search field filtering on display name and summary, a list marked "<name>  ✓ installed" in bold when installed, a detail pane (name, summary, attribution "Adapted with attribution from <source>, licensed under <licence>." or "Authored by the Acadus team.", and status "Installed at .claude/skills/<id>/SKILL.md." or "Not installed in this project yet."), a button "Add to Project" or "Remove from Project", and "View Source" (opens the source URL, disabled when there is none). Installs act at once, so the page has no Apply or Reset; `reset()` reloads from disk. With no open project the page shows `settings.skillRegistry.noProject` ("Open a project to browse the Skill Registry."). It uses the first open project, not the one the settings opened from.
- **Kotlin:** `settings/AcadusSkillRegistryConfigurable.kt`, `ui/SkillRegistryPanel.kt`, `ui/SkillRegistryDialog.kt`, `engine/SkillRegistryService.kt`, `actions/OpenSkillRegistryAction.kt`
- **Tests:** `SkillRegistryServiceTest`
- **Strings:** `toolWindow.skillRegistry`, `action.openSkillRegistry`, `settings.skillRegistry.displayName`, `settings.skillRegistry.noProject`
- **Storage:** `.claude/skills/<id>/SKILL.md` (DSK-32)
- **Keys:** none
- **Proposed VS Code keys:** none
- **VS Code:** a webview (E5 form) opened by `acadus.openSkillRegistry`, and a link in the Overview; the multi-root case uses the active workspace folder
- **Acceptance:** search "latex" lists LaTeX Writing Advice; Add to Project creates the file and flips the button to Remove; Remove deletes the folder
- **Owner:** C7
- **Plan status:** Same

### SET-25 Settings page structure
- **Feature:** One page, Settings > Tools > Acadus (help topic `settings-reference`), opened from the project it belongs to. Order of groups: a header comment ("Settings for this project and, where marked, for every project.") with a link "Every setting, explained"; Manuscript (root directory); Implementation; Execution (timeout, regenerate on save with comment "Only fires for producers whose last run took under N seconds.", max run time for auto-regen); Runner; AI Rewrite; Agents; LaTeX; Citation Checking (ARS, collapsible); Overleaf Sync (collapsible); Zotero Library (collapsible); Literature Knowledge Base (collapsible). `isModified` also counts the typed API key, Overleaf token and KB token. Apply writes both levels at once: the app component from the shared fields, the project components from the project fields. The default project (Settings for New Projects) has no project fields, since its state would be copied into every new project, Overleaf remote included.
- **Kotlin:** `settings/AcadusConfigurable.kt`, `settings/AcadusWebHelpProvider.kt`
- **Tests:** `AgentSettingsPanelTest`
- **Strings:** `settings.displayName`, `settings.manuscriptRoot`, `settings.executionTimeout`
- **Storage:** see SET-02, SET-03
- **Keys:** none
- **Proposed VS Code keys:** none; `contributes.configuration` with one section titled "Acadus" per group (order 1 to 11) and `markdownDescription` carrying the comments above; the help link is the header of the first section
- **VS Code:** the native Settings editor has no Apply or Reset, so every change is saved at once; group order is set by the `order` property of each configuration section
- **Acceptance:** `@ext:jetbrains-research.acadus` in the Settings editor lists 11 sections in the order above; the Execution timeout shows the range 1 to 3600
- **Owner:** E1
- **Plan status:** Changed

### SET-26 Settings for new projects and per-project fields
- **Feature:** Opened from "Settings for New Projects", the page saves application-level fields only and hides the "Runner for this project" combo, the KB project rows and the project part of every group's save. The Overleaf and Zotero groups still render but nothing is saved from them.
- **Kotlin:** `settings/AcadusConfigurable.kt`
- **Tests:** none
- **Strings:** none
- **Storage:** n/a
- **Keys:** none
- **Proposed VS Code keys:** none
- **VS Code:** user settings are the "new projects" defaults by construction; the resource-scoped keys can be set in user settings and apply to every workspace until overridden
- **Acceptance:** a resource-scoped key set in user settings applies in a fresh workspace
- **Owner:** E1
- **Plan status:** Changed

### SET-27 Settings visible to agents (`acadus_get_settings`, `acadus_update_setting`)
- **Feature:** One table of settings with scope `ide` (IDE-wide) or `project`, type, value, allowed values and writability. Writable `ide` keys: `aiBackend`, `httpEndpointBaseUrl`, `httpModelName`, `claudeCliExecutablePath`, `claudeCliModel`, `codexExecutablePath`, `arsMode`, `arsExecutablePath`, `arsCheckoutPath`, `latexEngine`, `executionTimeoutSeconds` (1 to 3600), `autoRegenOnSave`, `autoRegenMaxSeconds` (1 to 300), `agentDefaultEngine`, `acadusKbExecutablePath`, and `agentEngine.<role>` and `agentModel.<role>` for each of the six roles. Writable `project` keys: `manuscriptRoot` (a missing trailing `/` is added), `latexRootDocument`, `generatedValuesPath`, `latexPdfSync`, `overleafAutoPullMinutes` (0 to 1440), `zoteroLocalApiBaseUrl`, `zoteroAdditionalGroupIds`, `zoteroBibPath`. Read-only: `paperTemplate`, `overleafRemoteUrl`, `overleafLastSyncedCommit`, `knowledgeBaseBudgetUsd`, `knowledgeBaseExternalPath`, `knowledgeBaseConnection`, `knowledgeBaseServerUrl`. Keys that choose a program (`claudeCliExecutablePath`, `codexExecutablePath`, `arsExecutablePath`, `arsCheckoutPath`, `acadusKbExecutablePath`, every `agentEngine.<role>`) need the user's confirmation unless MCP brave mode is on. The runner keys and the implementation keys are not in the table. Enum values are the upper-case Kotlin names and compare case-insensitively; booleans must be `true` or `false`; integers are range-checked with the messages "Setting '<key>' takes an integer from A to B, not '<value>'."
- **Kotlin:** `mcp/SettingsToolset.kt`
- **Tests:** `AcadusMcpOpsTest`, `McpBraveModeTest`
- **Strings:** literals in `SettingsToolset.kt`
- **Storage:** as the individual keys
- **Keys:** the MCP key to VS Code key map: `aiBackend` to `acadus.ai.backend`, `httpEndpointBaseUrl` to `acadus.ai.http.baseUrl`, `httpModelName` to `acadus.ai.http.model`, `claudeCliExecutablePath` to `acadus.agents.claudeCli.executablePath`, `claudeCliModel` to `acadus.ai.claudeCli.model`, `codexExecutablePath` to `acadus.agents.codex.executablePath`, `arsMode` to `acadus.citations.mode`, `arsExecutablePath` to `acadus.citations.claudeExecutablePath`, `arsCheckoutPath` to `acadus.citations.arsCheckoutPath`, `latexEngine` to `acadus.latex.engine`, `executionTimeoutSeconds` to `acadus.execution.timeoutSeconds`, `autoRegenOnSave` to `acadus.autoRegen.onSave`, `autoRegenMaxSeconds` to `acadus.autoRegen.maxSeconds`, `agentDefaultEngine` to `acadus.agents.defaultEngine`, `acadusKbExecutablePath` to `acadus.knowledgeBase.executablePath`, `agentEngine.<role>` and `agentModel.<role>` to `acadus.agents.roles`, `manuscriptRoot` to `acadus.manuscript.root`, `latexRootDocument` to `acadus.latex.rootDocument`, `generatedValuesPath` to `acadus.latex.generatedValuesPath`, `latexPdfSync` to `acadus.latex.pdfSync`, `overleafAutoPullMinutes` to `acadus.overleaf.autoPullMinutes`, `zoteroLocalApiBaseUrl` to `acadus.zotero.localApiBaseUrl`, `zoteroAdditionalGroupIds` to `acadus.zotero.additionalGroupIds`, `zoteroBibPath` to `acadus.zotero.bibPath`
- **Proposed VS Code keys:** as mapped; the MCP tool keeps its Kotlin key names and enum spellings so agents and snapshot tests see no change (the registration test of E7 compares names and schemas), and writes through `WorkspaceConfiguration.update` to the target given by the key's scope
- **VS Code:** an `ide` key writes to user settings, a `project` key to the folder's settings; a write that the workspace overrides reports the effective value
- **Acceptance:** `acadus_update_setting` with `latexEngine = xelatex` changes `acadus.latex.engine` to `xelatex` and the result echoes `XELATEX`; setting `claudeCliExecutablePath` asks for confirmation unless brave mode is on
- **Owner:** E7
- **Plan status:** Same

### SET-28 Re-entry list for a project that only has `.idea` settings
- **Feature:** A project opened in VS Code that was configured in PyCharm starts from defaults, because `.idea/acadus.xml`, `.idea/acadus-runner.xml`, `.idea/workspace.xml` and the IDE `options/` files are not read (D1). The user has to set again, if they differ from the defaults: `acadus.manuscript.root`, `acadus.latex.rootDocument`, `acadus.latex.generatedValuesPath`, `acadus.latex.pdfSync`, `acadus.latex.engine`, `acadus.runner.kind` and `acadus.runner.default`, `acadus.runner.acadusExpExecutable`, `acadus.ai.backend` with its endpoint, model and key, the agent engines and roles, `acadus.citations.*`, `acadus.overleaf.remoteUrl` with its token, `acadus.zotero.*`, `acadus.knowledgeBase.*` with its token, `acadus.implementation.*`. State that is rebuilt and needs no re-entry: onboarding progress, dismissals, last targets, the paper template (detected from files), the Overleaf base commit (see Unclear in `on-disk.md`). Everything under `.acadus/` and `acadus.conf` carries over without action, including `acadus.knowledge-base.path` and the `acadus.ai.*` and `acadus.agents.*` keys, which are the same HOCON.
- **Kotlin:** none (new behaviour)
- **Tests:** none
- **Strings:** none
- **Storage:** n/a
- **Keys:** the list above
- **Proposed VS Code keys:** as listed; the Get Started walkthrough gets a step "Review settings" that opens the Settings editor filtered to `@ext:jetbrains-research.acadus`; when the extension finds `.idea/acadus.xml` it may mention once, without reading it, that PyCharm settings are not imported
- **VS Code:** the extension does not parse the XML even to detect differences
- **Acceptance:** opening iris-classification shows no error and no import prompt; the walkthrough lists the review step
- **Owner:** E1
- **Plan status:** Changed

### SET-29 First-run setup wizard writes
- **Feature:** The wizard (shown once per install, after project open, never in headless or test mode) has a welcome card and a configure card. On Finish it writes `aiBackend`, `httpEndpointBaseUrl`, `httpModelName`, `claudeCliExecutablePath`, `claudeCliModel`, `latexEngine` into the application settings, stores the API key in the password safe when typed, and stores the Overleaf token as the account-wide default token when typed. The wizard's own behaviour is described in `setup.md`.
- **Kotlin:** `ui/AcadusSetupWizardDialog.kt`, `startup/AcadusStartupActivity.kt`
- **Tests:** none
- **Strings:** literals
- **Storage:** `AcadusSettings`, password safe
- **Keys:** `setupWizardShown` (SET-17)
- **Proposed VS Code keys:** the walkthrough steps write `acadus.ai.backend`, `acadus.ai.http.*`, `acadus.agents.claudeCli.executablePath`, `acadus.ai.claudeCli.model`, `acadus.latex.engine` through commands and store the key and token in `SecretStorage`
- **VS Code:** each step is optional and skippable; nothing opens a modal
- **Acceptance:** completing the AI step with backend `none` sets `acadus.ai.backend` to `none`; the key typed in the HTTP step lands in `SecretStorage` only
- **Owner:** E1
- **Plan status:** Changed

## VS Code settings contribution draft

All keys are under the `acadus.` prefix. Scope abbreviations: A application, M machine, MO machine-overridable, R resource. "Restricted" means listed in `capabilities.untrustedWorkspaces.restrictedConfigurations`.

| Key | Type | Default | Scope | Restricted | Source |
|---|---|---|---|---|---|
| `acadus.execution.timeoutSeconds` | integer 1 to 3600 | 300 | A | no | SET-02 |
| `acadus.autoRegen.onSave` | boolean | false | A | no | SET-02 |
| `acadus.autoRegen.maxSeconds` | integer 1 to 300 | 30 | A | no | SET-02 |
| `acadus.runner.default` | enum `acadus-exp`, `built-in` | `acadus-exp` | A | no | SET-04 |
| `acadus.runner.kind` | enum empty, `acadus-exp`, `built-in` | empty | R | no | SET-04 |
| `acadus.runner.acadusExpExecutable` | string | empty | MO | yes | SET-04 |
| `acadus.ai.backend` | enum `claude-cli`, `http`, `none` | `claude-cli` | A | no | SET-05 |
| `acadus.ai.http.baseUrl` | string | empty | A | no | SET-05 |
| `acadus.ai.http.model` | string | empty | A | no | SET-05 |
| `acadus.ai.claudeCli.model` | string | `claude-sonnet-5` | A | no | SET-05 |
| `acadus.agents.defaultEngine` | enum `claude-cli`, `codex-cli`, `openai-compatible` | `claude-cli` | A | no | SET-06 |
| `acadus.agents.roles` | object | `{}` | A | no | SET-06 |
| `acadus.agents.claudeCli.executablePath` | string | `claude` | M | yes | SET-06 |
| `acadus.agents.codex.executablePath` | string | `codex` | M | yes | SET-06 |
| `acadus.implementation.worktreeRoot` | string | empty | MO | yes | SET-08 |
| `acadus.implementation.timeoutMinutes` | integer 1 to 1440 | 60 | A | no | SET-08 |
| `acadus.implementation.maxCostUsd` | number above 0 | 10 | A | no | SET-08 |
| `acadus.implementation.mcp.ide` | boolean | true | A | no | SET-08 |
| `acadus.implementation.mcp.kb` | boolean | true | A | no | SET-08 |
| `acadus.implementation.mcp.exp` | boolean | true | A | no | SET-08 |
| `acadus.manuscript.root` | string | `paper/` | R | no | SET-03 |
| `acadus.latex.engine` | enum `latexmk`, `pdflatex`, `xelatex`, `lualatex` | `latexmk` | A | no | SET-09 |
| `acadus.latex.rootDocument` | string | empty | R | no | SET-09 |
| `acadus.latex.generatedValuesPath` | string | `acadus-values.tex` | R | no | SET-09 |
| `acadus.latex.pdfSync` | enum `off`, `notify`, `auto` | `notify` | R | no | SET-09 |
| `acadus.citations.mode` | enum `claude-cli`, `local-scripts`, `off` | `claude-cli` | A | no | SET-10 |
| `acadus.citations.claudeExecutablePath` | string | `claude` | M | yes | SET-10 |
| `acadus.citations.arsCheckoutPath` | string | empty | M | yes | SET-10 |
| `acadus.overleaf.remoteUrl` | string | empty | R | no | SET-11 |
| `acadus.overleaf.autoPullMinutes` | integer 0 to 1440 | 0 | R | no | SET-11 |
| `acadus.zotero.localApiBaseUrl` | string | `http://127.0.0.1:23119` | R | no | SET-12 |
| `acadus.zotero.additionalGroupIds` | string | empty | R | no | SET-12 |
| `acadus.zotero.bibPath` | string | `references.bib` | R | no | SET-12 |
| `acadus.knowledgeBase.executablePath` | string | `acadus-kb` | M | yes | SET-13 |
| `acadus.knowledgeBase.budgetUsd` | number above 0 | 5 | A | no | SET-13 |
| `acadus.knowledgeBase.connection` | enum `folder`, `command`, `server` | `folder` | R | no | SET-14 |
| `acadus.knowledgeBase.externalPath` | string | empty | MO | no | SET-14 |
| `acadus.knowledgeBase.command` | string | empty | MO | yes | SET-14 |
| `acadus.knowledgeBase.remoteRoot` | string | empty | R | no | SET-14 |
| `acadus.knowledgeBase.serverUrl` | string | empty | R | no | SET-14 |
| `acadus.knowledgeBase.serverSlug` | string | empty | R | no | SET-14 |
| `acadus.mcp.braveMode` | boolean | false | M | no | AGT-25 |

A `properties` object for `contributes.configuration` (descriptions shortened; the full text is each item's Feature field):

```json
{
  "acadus.execution.timeoutSeconds": { "type": "integer", "default": 300, "minimum": 1, "maximum": 3600, "scope": "application", "markdownDescription": "Longest a producer run, smoke run or LaTeX compile may take, in seconds. For acadus-exp it applies to runs on a target that runs on this machine." },
  "acadus.autoRegen.onSave": { "type": "boolean", "default": false, "scope": "application", "markdownDescription": "Regenerate fast producers when their inputs are saved." },
  "acadus.autoRegen.maxSeconds": { "type": "integer", "default": 30, "minimum": 1, "maximum": 300, "scope": "application", "markdownDescription": "Only auto-regenerate producers whose last run took at most this many seconds." },
  "acadus.runner.default": { "type": "string", "enum": ["acadus-exp", "built-in"], "default": "acadus-exp", "scope": "application", "markdownDescription": "The runner of every workspace that does not choose its own." },
  "acadus.runner.kind": { "type": "string", "enum": ["", "acadus-exp", "built-in"], "enumDescriptions": ["Use the default runner", "Run producers through acadus-exp", "Run Python scripts on this machine with the built-in runner"], "default": "", "scope": "resource", "markdownDescription": "The runner for this workspace. Nothing switches it automatically." },
  "acadus.runner.acadusExpExecutable": { "type": "string", "default": "", "scope": "machine-overridable", "markdownDescription": "A path or a bare name. Empty looks on PATH, in `~/.local/bin` and in the project's `.venv/bin`." },
  "acadus.ai.backend": { "type": "string", "enum": ["claude-cli", "http", "none"], "default": "claude-cli", "scope": "application", "markdownDescription": "Backend that proposes prose rewrites. A `provider` in `.acadus/acadus.conf` wins over this setting." },
  "acadus.ai.http.baseUrl": { "type": "string", "default": "", "scope": "application", "markdownDescription": "Base URL of an OpenAI-compatible endpoint, for example `https://openrouter.ai/api/v1`." },
  "acadus.ai.http.model": { "type": "string", "default": "", "scope": "application", "markdownDescription": "Model id for the HTTP backend, for example `openai/gpt-4o-mini`." },
  "acadus.ai.claudeCli.model": { "type": "string", "default": "claude-sonnet-5", "scope": "application", "markdownDescription": "Model alias or id passed to `claude --model`." },
  "acadus.agents.defaultEngine": { "type": "string", "enum": ["claude-cli", "codex-cli", "openai-compatible"], "default": "claude-cli", "scope": "application", "markdownDescription": "The engine of every role that names none. Nothing switches engine automatically." },
  "acadus.agents.roles": { "type": "object", "default": {}, "scope": "application", "properties": {
      "rewrite": { "$ref": "#/definitions/acadusRole" }, "citation-check": { "$ref": "#/definitions/acadusRole" }, "template-migration": { "$ref": "#/definitions/acadusRole" },
      "plan": { "$ref": "#/definitions/acadusRole" }, "implement": { "$ref": "#/definitions/acadusRole" }, "health-check": { "$ref": "#/definitions/acadusRole" } },
    "additionalProperties": false, "markdownDescription": "The engine and model per role. Blank means the default engine and the engine's own model." },
  "acadus.agents.claudeCli.executablePath": { "type": "string", "default": "claude", "scope": "machine", "markdownDescription": "Path to the `claude` program, or `claude` to find it on PATH." },
  "acadus.agents.codex.executablePath": { "type": "string", "default": "codex", "scope": "machine", "markdownDescription": "Path to the `codex` program, or `codex` to find it on PATH." },
  "acadus.implementation.worktreeRoot": { "type": "string", "default": "", "scope": "machine-overridable", "markdownDescription": "Where each implement job gets its git worktree, outside the project. Empty means `<project parent>/.acadus-worktrees/<project>/`." },
  "acadus.implementation.timeoutMinutes": { "type": "integer", "default": 60, "minimum": 1, "maximum": 1440, "scope": "application", "markdownDescription": "How long an implement job may run before it is stopped and recorded as failed." },
  "acadus.implementation.maxCostUsd": { "type": "number", "default": 10, "exclusiveMinimum": 0, "scope": "application", "markdownDescription": "Cost cap passed to engines that can enforce one." },
  "acadus.implementation.mcp.ide": { "type": "boolean", "default": true, "scope": "application", "markdownDescription": "Give the implementing agent the extension's Acadus tools (when its MCP server is running)." },
  "acadus.implementation.mcp.kb": { "type": "boolean", "default": true, "scope": "application", "markdownDescription": "Give the implementing agent acadus-kb in read-only mode." },
  "acadus.implementation.mcp.exp": { "type": "boolean", "default": true, "scope": "application", "markdownDescription": "Give the implementing agent acadus-exp, to run the smoke configuration." },
  "acadus.manuscript.root": { "type": "string", "default": "paper/", "scope": "resource", "markdownDescription": "Folder holding the manuscript, relative to the project root." },
  "acadus.latex.engine": { "type": "string", "enum": ["latexmk", "pdflatex", "xelatex", "lualatex"], "default": "latexmk", "scope": "application", "markdownDescription": "LaTeX engine for compiling the manuscript." },
  "acadus.latex.rootDocument": { "type": "string", "default": "", "scope": "resource", "markdownDescription": "Project-relative root `.tex` file. Empty means detection (`% !TEX root`, then `\\documentclass`)." },
  "acadus.latex.generatedValuesPath": { "type": "string", "default": "acadus-values.tex", "scope": "resource", "markdownDescription": "Project-relative path of the generated values file. `acadus.sty` loads only `acadus-values.tex`; any other path needs `\\input{...}` in the preamble." },
  "acadus.latex.pdfSync": { "type": "string", "enum": ["off", "notify", "auto"], "enumDescriptions": ["Never", "Show a notification", "Compile automatically"], "default": "notify", "scope": "resource", "markdownDescription": "What happens to the PDF when propagated values change." },
  "acadus.citations.mode": { "type": "string", "enum": ["claude-cli", "local-scripts", "off"], "default": "claude-cli", "scope": "application", "markdownDescription": "How citations are checked. ARS (academic-research-skills) is licensed CC-BY-NC-4.0, for internal noncommercial use only." },
  "acadus.citations.claudeExecutablePath": { "type": "string", "default": "claude", "scope": "machine", "markdownDescription": "The `claude` program the citation check uses in `claude-cli` mode." },
  "acadus.citations.arsCheckoutPath": { "type": "string", "default": "", "scope": "machine", "markdownDescription": "ARS checkout whose scripts `local-scripts` mode runs." },
  "acadus.overleaf.remoteUrl": { "type": "string", "default": "", "scope": "resource", "markdownDescription": "Git URL of the connected Overleaf project. Set by Connect to Overleaf. The token is in the secret store." },
  "acadus.overleaf.autoPullMinutes": { "type": "integer", "default": 0, "minimum": 0, "maximum": 1440, "scope": "resource", "markdownDescription": "Pull from Overleaf every N minutes. 0 means manual only." },
  "acadus.zotero.localApiBaseUrl": { "type": "string", "default": "http://127.0.0.1:23119", "scope": "resource", "markdownDescription": "Local API of the Zotero desktop client (needs Settings > Advanced > Allow other applications)." },
  "acadus.zotero.additionalGroupIds": { "type": "string", "default": "", "scope": "resource", "markdownDescription": "Comma-separated group ids, only for a group that does not show up on its own." },
  "acadus.zotero.bibPath": { "type": "string", "default": "references.bib", "scope": "resource", "markdownDescription": "The `.bib` file tracked references are written to, relative to the root document's folder." },
  "acadus.knowledgeBase.executablePath": { "type": "string", "default": "acadus-kb", "scope": "machine", "markdownDescription": "The acadus-kb CLI. A bare name is looked up on PATH and in `~/.local/bin`." },
  "acadus.knowledgeBase.budgetUsd": { "type": "number", "default": 5, "exclusiveMinimum": 0, "scope": "application", "markdownDescription": "Most one knowledge base sync or add may spend on model calls, in USD. Agents can lower it for a run, never raise it." },
  "acadus.knowledgeBase.connection": { "type": "string", "enum": ["folder", "command", "server"], "default": "folder", "scope": "resource", "markdownDescription": "How this workspace reaches its knowledge base." },
  "acadus.knowledgeBase.externalPath": { "type": "string", "default": "", "scope": "machine-overridable", "markdownDescription": "Absolute path of a knowledge base outside the project, for you only." },
  "acadus.knowledgeBase.command": { "type": "string", "default": "", "scope": "machine-overridable", "markdownDescription": "Command connection: the program and arguments that run a command there, such as `docker exec -i NAME`. No shell runs it." },
  "acadus.knowledgeBase.remoteRoot": { "type": "string", "default": "", "scope": "resource", "markdownDescription": "Command connection: the knowledge base folder as that command sees it." },
  "acadus.knowledgeBase.serverUrl": { "type": "string", "default": "", "scope": "resource", "markdownDescription": "An acadus-kb org server such as `https://kb.example.org`. Plain `http` only for `localhost`." },
  "acadus.knowledgeBase.serverSlug": { "type": "string", "default": "", "scope": "resource", "markdownDescription": "Server connection: the knowledge base's slug, the last part of `<server>/kb/<slug>`." },
  "acadus.mcp.braveMode": { "type": "boolean", "default": false, "scope": "machine", "markdownDescription": "Run Acadus agent tools that execute code or publish without asking first. Only your user settings count: a value in `.vscode/settings.json` is ignored." }
}
```

The `acadusRole` definition is `{"type": "object", "properties": {"engine": {"type": "string"}, "model": {"type": "string"}}, "additionalProperties": false}`; `contributes.configuration` has no `definitions`, so the final file inlines it per role.

## Unclear behaviour

- `settings/AcadusSettings.kt` and `settings/AcadusProjectSettings.kt`: `compileAfterPropagate` is copied by `ensureSeeded` but nothing reads it (`LaTeXPdfSyncService` states that the PDF sync mode replaced it). The bundle key `settings.latex.compileAfterPropagate` is unused. Treated as dead and dropped from the VS Code form.
- `settings/AcadusConfigurable.kt` (`apply`): the AI API key is stored only when a project is open (`if (project != null)`), although the key itself is application-wide. In Settings for New Projects, a typed key is silently discarded and `apiKeyChanged` is reset.
- `settings/AcadusConfigurable.kt` (`loadFromSettings`): the API key field is prefilled with the resolved key, which can come from an environment variable or from `~/.acadus/acadus.conf`. Apply then stores that prefilled text into the password safe only if the text changed, so the prefill is not copied anywhere. The key is visible on screen. The VS Code form never shows a key; this is a deliberate difference.
- `settings/AcadusConfigurable.kt` (`apply`): `agentDefaultEngine` and `codexExecutablePath` are saved with a blank fallback, but `claudeCliExecutablePath`, `httpEndpointBaseUrl` and `arsExecutablePath` are saved as typed, including blank. What the code does with a blank `claudeCliExecutablePath` (the engine treats blank as `claude` in `KnowledgeBaseService`, but other callers were not checked) is not pinned down.
- `settings/AcadusConfigurable.kt`: `arsExecutablePath` and `claudeCliExecutablePath` are separate settings. `docs/settings.md` calls the first "Claude Code executable path" and says the ARS check uses it; the Agents group shows only the second. Which program the `citation-check` role runs when the two differ was not traced (`ArsAdapter.checkViaCli` passes `arsExecutablePath`).
- `settings/AcadusSettings.kt` (`AiBackend.JETBRAINS_AI`): kept for old files, hidden in the UI, and `AgentRoleResolver.legacyEngine` maps it to no engine. A project with that stored value silently gets the default engine for `rewrite`.
- `settings/AcadusSkillRegistryConfigurable.kt`: the Skill Registry page uses `ProjectManager.getInstance().openProjects.firstOrNull()`, not the project the settings dialog belongs to, so with several windows open it may act on another window's project.
- `settings/AcadusConfigurable.kt`: the Overleaf group's token is stored per remote URL only when the URL is non-blank. A token typed with an empty URL is dropped without a message.
- `settings/AcadusConfig.kt`: `invalidate()` clears `cachedConfig` but not `cachedOverrideConfig`; both are rebuilt together on the next access since `cachedConfig == null` triggers `buildConfig`, so the behaviour is correct, but the intent of the second cache field is only visible by reading `ensureConfigCached`.
- `mcp/SettingsToolset.kt`: the runner settings, the implementation settings and `executionTimeoutSeconds` for acadus-exp have no entry in `acadus_get_settings` apart from the listed keys, so an agent cannot read or change the runner. Whether that is intended is not stated; the port keeps the table as it is.
- Project-level values in `.vscode/settings.json` can be committed. `acadus.knowledgeBase.externalPath`, `.command` and `acadus.implementation.worktreeRoot` hold machine-specific values, and VS Code has no per-user per-workspace settings store besides `workspaceState`. The draft uses `machine-overridable` for them, which still allows a committed workspace value. The lead may prefer `workspaceState` plus a command; this needs a decision.
- Settings sync: `application` and `machine` scopes sync differently under Settings Sync (`machine` settings are not synced by default). Whether the Acadus executable paths should sync across a user's machines was not decided in the plan.
