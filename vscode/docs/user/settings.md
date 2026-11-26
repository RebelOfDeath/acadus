# Settings

Acadus keeps its settings in VS Code. Open the Settings editor (**Preferences: Open Settings (UI)**) and
search for `acadus`, or run **Acadus: Open Acadus Settings…**, which opens the editor filtered to
`@ext:JetBrains-Research.acadus`. The settings appear in groups in the order of this page. Every
change is saved at once; there is no Apply button.

Each setting has a scope, which decides where VS Code lets you set it:

| Scope | Where it can be set | Used for |
|-------|---------------------|----------|
| User (`application`) | User settings only | Choices that follow you across projects: engines, models, the LaTeX engine, limits |
| Workspace folder (`resource`) | User, workspace and folder settings; the folder wins | Choices that belong to one project: the manuscript root, the Overleaf URL, the knowledge base connection |
| Machine-overridable | User settings, or the workspace to override | Paths of programs and folders that differ per machine |

A user value of a workspace-folder setting is the default of every project until the project sets its own.
Project values go to the folder's `.vscode/settings.json`, which you can commit or leave out. Settings a
workspace cannot set (user scope) are ignored in `.vscode/settings.json`.

In a workspace you have not trusted, Acadus starts no programs and ignores the settings that choose
which program to run: `acadus.runner.acadusExpExecutable`, `acadus.agents.claudeCli.executablePath`,
`acadus.agents.codex.executablePath`, `acadus.citations.claudeExecutablePath`,
`acadus.citations.arsCheckoutPath`, `acadus.knowledgeBase.executablePath`,
`acadus.knowledgeBase.command` and `acadus.implementation.worktreeRoot`. Trust the workspace
(**Workspaces: Manage Workspace Trust**) to use them.

Secrets are not settings. The AI endpoint's API key, the Overleaf token and the acadus-kb access token
are kept in VS Code's secret storage (the system keychain). **Acadus: Set AI Rewrite API Key…**,
**Acadus: Connect to Overleaf…** and **Acadus: Sign In to Knowledge Base Server…** ask for them. A
secret is never written to a settings file, a log or a command line.

The `.acadus/acadus.conf` file (see [AI rewrites](ai-rewrites.md)) can override the AI and agent settings
for a project, and `~/.acadus/acadus.conf` can set them for your user; both are shared with the PyCharm
plugin. AI agents read and change these settings with the `acadus_get_settings` and
`acadus_update_setting` MCP tools, and store secrets with `acadus_set_secret`, which cannot read them
back (see [Agents](agents.md)).

If you used Acadus in PyCharm, **Acadus: Import Settings from PyCharm…** copies that project's settings
into VS Code; see [Coming from PyCharm](coming-from-pycharm.md).

## Manuscript

| Setting | Description |
|---------|-------------|
| `acadus.manuscript.root` | Folder holding the manuscript, default `paper/`. It is the Overleaf sync root, the template migration target and the folder that gets the **Acadus** submenu in the Explorer. Bindings are found in every `.tex` file in the project. Workspace-folder scope |

The venue template a project was scaffolded with is not a setting. Initialization and **Acadus: Change
Paper Template…** record it in VS Code's workspace state, and a project without that record is recognised
from the class file in the manuscript folder.

## Implementation

The settings of [Implementation](implementation.md) jobs.

| Setting | Description |
|---------|-------------|
| `acadus.implementation.worktreeRoot` | Where each implement job gets its git worktree (`<folder>/<plan id>`). Empty means `<project parent>/.acadus-worktrees/<project>/`. It must be outside the project and is created when missing. Machine-overridable |
| `acadus.implementation.timeoutMinutes` | How long an implement job may run before it is stopped and recorded as failed, 1 to 1440, default 60. User scope |
| `acadus.implementation.maxCostUsd` | Cost limit passed to engines that can enforce one (`claude-cli` does), default 10. User scope |
| `acadus.implementation.mcp.ide` | Give the agent the Acadus tools of the extension's MCP server, when it is running. Default on |
| `acadus.implementation.mcp.kb` | Give the agent acadus-kb, started with `serve mcp --read-only`. Default on |
| `acadus.implementation.mcp.exp` | Give the agent `acadus-exp serve mcp` for the worktree, to run the smoke configuration. Default on |

The `plan` and `implement` roles pick their engine and model in `acadus.agents.roles`.

## Execution

| Setting | Description |
|---------|-------------|
| `acadus.execution.timeoutSeconds` | Longest a producer run, smoke run or LaTeX compile may take, 1 to 3600, default 300. For acadus-exp it applies to runs on a target that runs on this machine |
| `acadus.autoRegen.onSave` | Regenerate fast producers when their inputs are saved. Opt-in, default off <!-- verify: E2 --> |
| `acadus.autoRegen.maxSeconds` | Only auto-regenerate producers whose last run took at most this long, 1 to 300, default 30 |

## Runner

`acadus.runner.*` chooses what runs producers; see [Running producers](running.md).

| Setting | Description |
|---------|-------------|
| `acadus.runner.default` | `acadus-exp` (default) or `built-in`. Used by every project that does not choose its own. User scope |
| `acadus.runner.kind` | `acadus-exp`, `built-in`, or empty to use the default. Workspace-folder scope. The command **Acadus: Use the Built-in Runner** writes this value |
| `acadus.runner.acadusExpExecutable` | A path or a bare name. Empty looks on `PATH`, in `~/.local/bin` and in the project's `.venv/bin`. A path that does not run is never replaced by another executable. Machine-overridable |

**Acadus: Detect acadus-exp** lists every executable it finds, with the place it was found (configured
path, `PATH`, `uv tool`, project venv) and its version. **Acadus: Install acadus-exp** runs
`uv tool install git+https://github.com/JetBrains-Research/acadus-exp.git` when `uv` is available and
shows the command with a **Copy command** button when it is not.

The target last used for each producer is kept in VS Code's workspace state, which is not shared. Nothing
switches the runner on its own: with acadus-exp selected and missing, runs stop with a message that
offers to install it or to switch to the built-in runner for this project.

## AI Rewrite

| Setting | Description |
|---------|-------------|
| `acadus.ai.backend` | `claude-cli` (default), `http` (an OpenAI-compatible endpoint) or `none` (textual substitution only). A `provider` in `.acadus/acadus.conf` wins. Both model backends run as `rewrite` jobs; see [Agents](#agents) |
| `acadus.ai.http.baseUrl` | Base URL of the OpenAI-compatible API, for example `https://openrouter.ai/api/v1` |
| `acadus.ai.http.model` | Model id for the HTTP backend |
| `acadus.ai.claudeCli.model` | Model alias or id passed to `claude --model`, default `claude-sonnet-5` |

The API key is stored with **Acadus: Set AI Rewrite API Key…**. It is also read from `ACADUS_API_KEY`,
`OPENAI_API_KEY` and `acadus.ai.http.api-key` in `~/.acadus/acadus.conf`, in that order, before the secret
storage. **Acadus: Test AI Rewrite Connection** sends one token to the configured endpoint and shows
`OK: HTTP 200`, `Error: HTTP 401` or the reason.

## Agents

Every call to a model or an agent is a job that has a **role**. The agent settings have three parts:
the default engine, the engines (the program path of each CLI engine and a check command), and one entry
per role with the engine and the model it uses. A blank role engine means the default engine, and a
blank model means the engine's own model. Nothing switches engine on its own.

| Setting | Description |
|---------|-------------|
| `acadus.agents.defaultEngine` | `claude-cli` (default), `codex-cli` or `openai-compatible`. User scope |
| `acadus.agents.roles` | An object with one entry per role, each with `engine` and `model`, for example `{ "rewrite": { "engine": "openai-compatible", "model": "gpt-4o-mini" } }`. A role entry accepts any installed engine name, including `vscode-lm`. User scope |
| `acadus.agents.claudeCli.executablePath` | Path to the `claude` program, or `claude` to find it on `PATH` (default). Also used by **Acadus: Change Paper Template…**. Machine-overridable |
| `acadus.agents.codex.executablePath` | Path to the `codex` program, or `codex` (default). Machine-overridable |

| Engine | Runs | Needs | Program setting |
|--------|------|-------|-----------------|
| `claude-cli` | The Claude Code CLI (`claude -p`): completion and agentic jobs, MCP servers, Claude Code skills | A Claude Code login | `acadus.agents.claudeCli.executablePath` |
| `codex-cli` | The OpenAI Codex CLI (`codex exec --json`): completion and agentic jobs, MCP servers, streamed events | A Codex login (`codex login`), codex-cli 0.157 or later | `acadus.agents.codex.executablePath` |
| `openai-compatible` | Any OpenAI chat-completions endpoint: completion jobs only, JSON Schema replies | An endpoint, a model and an API key (the AI Rewrite settings) | none |
| `vscode-lm` | The language models of VS Code (for example GitHub Copilot): completion jobs only | A language model offered by an installed extension. VS Code asks for your consent on first use | none |

The `vscode-lm` engine appears only while VS Code offers at least one language model, is never the
default, and refuses jobs that need tools or file access with a message that names the engine. It is
new in VS Code; the PyCharm plugin has no counterpart.

**Acadus: Check Agent Engine…** runs the engine's own test and shows the result in a notification. For
`claude-cli` it makes a real headless call. For `codex-cli` it reads `codex --version` and
`codex login status`. For `openai-compatible` it sends a `GET` to the endpoint's `/models` with the key.
The check changes nothing.

| Role | Used by |
|------|---------|
| `rewrite` | Prose rewrites when a bound value changes ([AI rewrites](ai-rewrites.md)). Any engine that does completions |
| `citation-check` | **Acadus: Check Citations (ARS)** in `claude-cli` mode. Needs an engine that runs Claude Code skills, so `claude-cli` |
| `template-migration` | **Acadus: Change Paper Template…**, which edits a copy of the manuscript. Needs an agentic engine (`claude-cli` or `codex-cli`) |
| `plan`, `implement` | The implementation flow |
| `health-check` | Reserved |

A job that an engine cannot satisfy (an agentic job on `openai-compatible`, a skills job on `codex-cli`)
fails before it starts, with a message that names the engine and what it lacks. If the configured engine
is not installed or cannot start, the job fails with a message that names the engine and points here, and
the feature reports it (rewrites fall back to plain substitution).

With no `rewrite` role entry, the role follows the AI rewrite backend (`claude-cli` maps to `claude-cli`,
`http` to `openai-compatible`) and uses the Claude CLI model or the HTTP model setting. A `rewrite` entry
wins over both. A `.acadus/acadus.conf` file can set `acadus.agents.default-engine` and
`acadus.agents.roles.<role>.engine` and `.model`, and wins over the settings.

### Permission profiles

Every job has a profile, and each engine turns it into its own limits.

| Profile | `claude-cli` | `codex-cli` |
|---------|--------------|-------------|
| Read only | Denies the tools `Edit`, `Write`, `NotebookEdit` and `Bash` (`--disallowedTools`) | `--sandbox read-only` |
| Edit workspace | `--permission-mode bypassPermissions` with `Bash` denied: the agent edits files and cannot run commands | `--sandbox workspace-write`: writes stay in the workspace and there is no network. Commands run inside that sandbox, since Codex cannot deny the shell separately |
| Edit and run | `--permission-mode bypassPermissions`, nothing denied | `--sandbox danger-full-access` |

`codex exec` never asks for approval, so the sandbox is its whole limit. A job may allow a tool by name
(`Bash(git status)` for `claude-cli`) to lift the rule of the same name; `codex-cli` ignores allowed tools and
fails a job that has denied tools under any profile above read only, since it cannot enforce them. Completion
jobs run with no tools. The ARS citation check needs `Read`, `Grep`, `Glob` and the web tools, so it runs
read only without an allow list.

### The OpenAI-compatible engine

It reads the endpoint, model, temperature and request timeout from the AI Rewrite settings (and
`acadus.ai.http.*` in a `.acadus/acadus.conf` file) and the key from the places listed above. A model chosen
on a role entry wins over the model setting. A job with a JSON Schema asks for `response_format` of type
`json_schema`. When the endpoint answers 400 and names the format, the engine asks for `json_object`, and then
for plain text with the schema in the system prompt; the reply is checked against the schema in every case, and
the format that worked is remembered for that endpoint and model until VS Code closes. A 400 that demands
`max_completion_tokens` or rejects `temperature` is repaired the same way. A 429 or 5xx reply is retried twice.
No message, event or job record holds the key or more of the endpoint than its scheme, host and port.

Each job leaves a record in `.acadus/agent-jobs/<job id>.json` (not committed): the role, engine, model, prompt
template and version, status, timings, token use and cost when the engine reports them, and any error. It holds
no prompt text, reply or key. AI agents read the records with `acadus_agent_jobs`, the engines with
`acadus_agent_engines`, and change the settings with `acadus_get_settings` and `acadus_update_setting`
(`agentDefaultEngine`, `agentEngine.<role>`, `agentModel.<role>`, `claudeCliExecutablePath`,
`codexExecutablePath`). <!-- verify: E7 -->

## LaTeX

| Setting | Description |
|---------|-------------|
| `acadus.latex.engine` | `latexmk` (default), `pdflatex`, `xelatex` or `lualatex`. User scope |
| `acadus.latex.rootDocument` | Project-relative root `.tex` file. When set (and the file exists) it is the document Acadus compiles and checks, ahead of any detected one; a file's own `% !TEX root` comment still decides which root that file belongs to |
| `acadus.latex.generatedValuesPath` | Project-relative path of the generated values file, default `acadus-values.tex`. `acadus.sty` loads only a file of that name, from the document's folder or one level up, so with any other path add `\input{<path>}` to the preamble yourself |
| `acadus.latex.pdfSync` | `notify` (default), `auto` or `off`. See [Manuscript](manuscript.md#compiling) |

**Acadus: Validate LaTeX Toolchain** runs `<engine> --version` and shows what it found; when the engine is
missing, its notification offers **Install LaTeX…**, which opens the page for your system (MacTeX on macOS,
MiKTeX on Windows, TeX Live elsewhere).

## Citation Checking

| Setting | Description |
|---------|-------------|
| `acadus.citations.mode` | `claude-cli` (default), `local-scripts` or `off`. See [References](references.md#checking-citations). User scope |
| `acadus.citations.claudeExecutablePath` | The `claude` program the citation check uses in `claude-cli` mode, default `claude`. Machine-overridable |
| `acadus.citations.arsCheckoutPath` | The ARS repository whose scripts `local-scripts` mode runs. Machine-overridable |

## Overleaf Sync

| Setting | Description |
|---------|-------------|
| `acadus.overleaf.remoteUrl` | The connected Overleaf project's git URL, normalised to `https://git.overleaf.com/<project id>` when it is an Overleaf form. Set by **Acadus: Connect to Overleaf…**, which stores the token in the secret storage per remote URL |
| `acadus.overleaf.autoPullMinutes` | Pull every N minutes, 0 to 1440; 0 means manual only. A change takes effect without reopening the folder |

See [Overleaf](overleaf.md).

## Zotero Library

| Setting | Description |
|---------|-------------|
| `acadus.zotero.localApiBaseUrl` | Base URL of the desktop client's local API, default `http://127.0.0.1:23119`. It needs **Allow other applications** in Zotero's Settings > Advanced |
| `acadus.zotero.additionalGroupIds` | Comma-separated fallback for a group library that does not show up through automatic discovery; usually blank |
| `acadus.zotero.bibPath` | Where tracked references are written, relative to the root document's directory (falling back to the manuscript root, then the project root), default `references.bib` |

**Acadus: Test Zotero Connection** shows whether Zotero answers. See [References](references.md).

## Literature Knowledge Base

| Setting | Description |
|---------|-------------|
| `acadus.knowledgeBase.executablePath` | The acadus-kb CLI. A bare name (default `acadus-kb`) is looked up on `PATH` and in `~/.local/bin`. Machine-overridable |
| `acadus.knowledgeBase.budgetUsd` | The most one knowledge base sync or add may spend on model calls, default 5. Agents can lower it for a run, never raise it. User scope |
| `acadus.knowledgeBase.connection` | How the project reaches its knowledge base: `folder` (default), `command` (Docker, SSH) or `server`. See [Ways to reach a knowledge base](knowledge-base.md#ways-to-reach-a-knowledge-base) |
| `acadus.knowledgeBase.externalPath` | Absolute path of a knowledge base outside the project, for you only. Empty uses the in-project folder, `acadus.knowledge-base.path` in `.acadus/acadus.conf` (default `literature`). Machine-overridable |
| `acadus.knowledgeBase.command` | Command connection: the program and arguments that run a command there, such as `docker exec -i roham-kb` or `ssh lab-box`; the acadus-kb arguments are appended. Quotes group an argument with spaces; no shell runs it. Machine-overridable |
| `acadus.knowledgeBase.remoteRoot` | Command connection: the knowledge base folder as that command sees it, such as `/kb` |
| `acadus.knowledgeBase.serverUrl` | An acadus-kb org server, such as `https://kb.example.org`; plain `http` only for `localhost` |
| `acadus.knowledgeBase.serverSlug` | Server connection: the knowledge base's slug, the last part of `<server>/kb/<slug>` |

The access token of a server is entered with **Acadus: Sign In to Knowledge Base Server…** (it tests the
token and shows the account), removed with **Acadus: Sign Out of Knowledge Base Server…**, and kept in the
secret storage under `acadus.kb.pat:<server address>`. **Acadus: Update Knowledge Base Subscriptions…**
offers the knowledge bases the token can read as a multi-select; the checked ones are written as
`[[upstreams]]` in the personal knowledge base's `acadus-kb.toml` (a local folder connection and acadus-kb
2.0.0 or later). <!-- verify: E6 -->

## Agent Tools

| Setting | Description |
|---------|-------------|
| `acadus.mcp.braveMode` | Run Acadus agent tools that execute code or publish without asking first (brave mode). Off by default. Only your user settings count: a value in `.vscode/settings.json` or a folder is ignored, so a repository cannot switch it on |

With brave mode off, the tools that run code or publish ask you in a modal first. The setting is read at every
confirmation, so a change applies to the next tool call. See [Agents](agents.md#safety).

## Editor

| Setting | Description |
|---------|-------------|
| `acadus.editor.codeLens` | Which bindings in `.tex` files get a CodeLens with Regenerate, Explain Freshness and Go to Producer: `attention` (default) for a stale or superseded binding and every figure comment, `all` for every binding the manifest declares, `off` for none |

## PDF Viewer

| Setting | Description |
|---------|-------------|
| `acadus.pdf.followCaret` | Scroll the PDF preview to the caret line of the `.tex` editor (forward SyncTeX) after the caret rests for 200 ms. On by default |
| `acadus.pdf.openPreviewAutomatically` | Open the PDF preview beside the first `.tex` editor of a session. Off by default |

## Differences from PyCharm

- The settings live in VS Code (`acadus.*`), in user settings, `.vscode/settings.json` and workspace state.
  PyCharm keeps them in `.idea/acadus.xml`, `.idea/acadus-runner.xml` and the IDE's `options/` folder. Acadus
  never writes `.idea`, and reads it only when you run **Acadus: Import Settings from PyCharm…**.
- The plugin copied four application values into a project the first time the project was opened. VS Code
  has no such step: a user value is the default of every project until the project sets its own, and a
  later change of the user value reaches projects that have not set one.
- Executable paths are machine-overridable and are ignored in an untrusted workspace. PyCharm has no
  workspace trust.
- The plugin's **Test connection**, **Validate**, **Check** and **Download / Install** buttons are
  commands in the Command Palette, with their results shown in notifications.
- The plugin's setting for compiling after propagation is gone. It was unused in the plugin, and the PDF
  sync setting covers the cases.
- Secrets of the PyCharm password safe cannot be read from VS Code. Enter the AI key, the Overleaf token
  and the knowledge base token again.
- The target last used for each producer, the onboarding flags and the dismissed prompts are workspace
  state per folder, kept by VS Code outside the project.
