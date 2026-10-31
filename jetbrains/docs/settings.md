# Settings

Open **Settings > Tools > Acadus** to configure the plugin. The page belongs to the project it was
opened from, and project-level fields are saved to that project. Opened from **Settings for New
Projects**, only the application-level fields are saved. The manuscript root, root document and
generated values path entered here also seed projects that haven't been configured yet.

The **Skill Registry** sub-page (**Settings > Tools > Acadus > Skill Registry**, also **Tools > Acadus >
Open Skill Registry…** and the **AI agents** line of the tool window's Overview) installs curated agent skills into `.claude/skills/`.

AI agents read and change these settings with the `acadus_get_settings` and
`acadus_update_setting` MCP tools, and store secrets with `acadus_set_secret`, which can't read
them back (see [Agents](agents.md)).

## Application-level settings

These apply to all projects (stored in the IDE's own `acadus.xml`, not per-project).

| Setting | Description |
|---------|-------------|
| **Execution timeout** | Maximum seconds a producer run or LaTeX compile may take, 1 to 3600 (default 300). For acadus-exp it applies to runs on a target that runs on this machine |
| **Default runner** (Runner) | `acadus-exp` (default) or `built-in`; used by every project that does not choose its own |
| **Auto-regen on save** | Regenerate fast producers when their inputs are saved (opt-in, default off) |
| **Max run time for auto-regen (s)** | Only auto-regen producers whose last run took at most this long, 1 to 300 (default 30) |
| **Backend** (AI rewrite) | `None` (textual substitution), **Claude Code CLI** (default), or `HTTP endpoint` (OpenAI-compatible). Both model backends run as `rewrite` jobs; see [Agents](#agents) |
| **Claude CLI path** | Path to the `claude` executable, or just `claude` to resolve it from PATH (default). Shown in the Agents group, on the `claude-cli` engine's row. Also used by **Change Paper Template…** |
| **Codex CLI path** | Path to the `codex` executable, or just `codex` (default). Shown on the `codex-cli` engine's row |
| **Claude CLI model** | Model name passed to `claude --model` (default `claude-sonnet-5`) |
| **Endpoint** | Base URL for the OpenAI-compatible API (shown only when the backend is `HTTP endpoint`) |
| **Model** | Model name passed to the HTTP API (HTTP only) |
| **API Key** | Stored in the IDE password safe; never written to disk (HTTP only) |
| **LaTeX engine** | `LATEXMK` (default), `PDFLATEX`, `XELATEX`, or `LUALATEX`, with **Validate** (checks the engine is on PATH) and **Download / Install** (opens the official TeX distribution page) buttons |
| **Citation checking (ARS)** | `CLAUDE_CLI` (default), `LOCAL_SCRIPTS`, or `OFF`. See [References](references.md#checking-citations) |
| **Claude Code executable path** | The `claude` binary the citation check uses in `CLAUDE_CLI` mode (default `claude`) |
| **ARS checkout path** | ARS repository whose scripts `LOCAL_SCRIPTS` mode runs |
| **acadus-kb executable** (Knowledge base) | The acadus-kb CLI; a bare name (default `acadus-kb`) is looked up on PATH and in `~/.local/bin` |
| **Budget per sync or add (USD)** (Knowledge base) | The most one knowledge base sync or add may spend on model calls (default 5). Agents can lower it for a run, never raise it |

### Runner

**Settings > Tools > Acadus > Runner** chooses what runs producers; see [Running producers](running.md).

| Setting | Description |
|---------|-------------|
| **Runner for this project** | `Use the default`, `acadus-exp`, or `built-in`. Saved in the project's `.idea/acadus-runner.xml` |
| **Default runner** | The runner of every project that uses the default (IDE-wide, default `acadus-exp`) |
| **acadus-exp executable** | A path or a bare name. Empty looks on `PATH`, in `~/.local/bin`, and in the project's `.venv/bin`; the page shows what it found and the version. A path that does not run is never replaced by another executable |
| **Install acadus-exp** | Runs `uv tool install git+https://github.com/JetBrains-Research/acadus-exp.git` when `uv` is available, else shows the command |

The target last used for each producer is kept in the workspace file (`.idea/workspace.xml`), which is not
shared. Nothing switches the runner on its own: with acadus-exp selected and missing, runs stop with a message
that offers to install it or to switch to the built-in runner.

### Agents

Every call to a model or an agent is a job that has a **role**. **Settings > Tools > Acadus > Agents**
has three parts: the **default engine**, the **engines** (the program path of each CLI engine and a **Check**
button), and one row per role with the **engine** and the **model** it uses. Engines are picked from the
installed ones. A blank role engine means the default engine, and a blank model means the engine's own model.
Nothing switches engine on its own.

| Engine | Runs | Needs | Program setting |
|--------|------|-------|-----------------|
| `claude-cli` | The Claude Code CLI (`claude -p`): completion and agentic jobs, MCP servers, Claude Code skills | A Claude Code login | **Claude CLI path** |
| `codex-cli` | The OpenAI Codex CLI (`codex exec --json`): completion and agentic jobs, MCP servers, streamed events | A Codex login (`codex login`), codex-cli 0.157 or later | **Codex CLI path** |
| `openai-compatible` | Any OpenAI chat-completions endpoint: completion jobs only, JSON Schema replies | An endpoint, a model and an API key (the AI Rewrite HTTP settings) | none |

**Check** runs the engine's own test and shows the result next to the button, and changes nothing. For
`claude-cli` it makes a real headless call. For `codex-cli` it reads `codex --version` and
`codex login status`. For `openai-compatible` it sends a `GET` to the endpoint's `/models` with the key, using the
endpoint and key as typed.

| Role | Used by |
|------|---------|
| `rewrite` | Prose rewrites when a bound value changes ([AI rewrites](ai-rewrites.md)). Any engine that does completions |
| `citation-check` | **Check Citations (ARS)** in `CLAUDE_CLI` mode. Needs an engine that runs Claude Code skills, so `claude-cli` |
| `template-migration` | **Change Paper Template…**, which edits a copy of the manuscript. Needs an agentic engine (`claude-cli` or `codex-cli`) |
| `plan`, `implement` | Reserved for the implementation flow |
| `health-check` | Reserved |

A job that an engine cannot satisfy (an agentic job on `openai-compatible`, a skills job on `codex-cli`) fails
before it starts, with a message that names the engine and what it lacks. If the configured engine is not
installed or cannot start, the job fails with a message that names the engine and points here, and the
feature reports it (rewrites fall back to plain substitution, as before).

Settings from before roles existed keep working. With no `rewrite` row, the role follows the AI rewrite
backend (Claude Code CLI maps to `claude-cli`, HTTP endpoint to `openai-compatible`) and uses the Claude CLI
model setting or the HTTP model setting. A `rewrite` row wins over both. A `.acadus/acadus.conf` file can set
`acadus.agents.default-engine` and `acadus.agents.roles.<role>.engine` and `.model`, and wins over the table.

#### Permission profiles

Every job has a profile, and each engine turns it into its own limits.

| Profile | `claude-cli` | `codex-cli` |
|---------|--------------|-------------|
| Read only | Denies the tools `Edit`, `Write`, `NotebookEdit` and `Bash` (`--disallowedTools`). The CLI's headless default adds no approval | `--sandbox read-only` |
| Edit workspace | `--permission-mode bypassPermissions` with `Bash` denied: the agent edits files and cannot run commands | `--sandbox workspace-write`: writes stay in the workspace and there is no network. Commands run inside that sandbox, since Codex cannot deny the shell separately |
| Edit and run | `--permission-mode bypassPermissions`, nothing denied | `--sandbox danger-full-access` |

`codex exec` never asks for approval, so the sandbox is its whole limit. A job may allow a tool by name
(`Bash(git status)` for `claude-cli`) to lift the rule of the same name; `codex-cli` ignores allowed tools and
fails a job that has denied tools under any profile above read only, since it cannot enforce them. Completion jobs
run with no tools: `--tools ""` on `claude-cli`, and the read-only sandbox with the shell tool and web search off on
`codex-cli`. The `openai-compatible` engine has no tools to limit. The ARS citation check needs `Read`, `Grep`,
`Glob` and the web tools, so it runs read only without an allow list.

#### The OpenAI-compatible engine

It reads the endpoint, model, temperature and request timeout from the AI Rewrite HTTP settings (and
`acadus.ai.http.*` in a `.acadus/acadus.conf` file) and the key from the same places as before. A model chosen on a
role row wins over the model setting. A job with a JSON Schema asks for `response_format` of type `json_schema`.
When the endpoint answers 400 and names the format, the engine asks for `json_object`, and then for plain text
with the schema in the system prompt; the reply is checked against the schema in every case, and the format that
worked is remembered for that endpoint and model until the IDE closes. A 400 that demands `max_completion_tokens`
or rejects `temperature` is repaired the same way. A 429 or 5xx reply is retried twice. No message, event or job
record holds the key or more of the endpoint than its scheme, host and port, since a gateway can put a secret in
the URL path.

Each job leaves a record in `.acadus/agent-jobs/<job id>.json` (not committed): the role, engine, model, prompt
template and version, status, timings, token use and cost when the engine reports them, and any error. It holds
no prompt text, reply, or key. AI agents read the records with `acadus_agent_jobs`, the engines with
`acadus_agent_engines`, and change the settings with `acadus_get_settings` and `acadus_update_setting`
(`agentDefaultEngine`, `agentEngine.<role>`, `agentModel.<role>`, `claudeCliExecutablePath`, `codexExecutablePath`).

### Implementation

The settings of [Implementation](implementation.md) jobs, under **Settings > Tools > Acadus > Implementation**.

| Setting | Description |
|---------|-------------|
| **Worktree folder** | Where each implement job gets its git worktree (`<folder>/<plan id>`). Per project. Empty means `<project parent>/.acadus-worktrees/<project>/`. It must be outside the project and is created when missing |
| **Time limit (minutes)** | How long an implement job may run before it is stopped and recorded as failed. Default 60 |
| **Cost limit (USD)** | Passed to engines that can enforce a cost cap (`claude-cli` does). Default 10 |
| **MCP servers** | Which servers the agent may use: the IDE's Acadus tools (when the IDE's MCP server is running), acadus-kb (started with `serve mcp --read-only`, which offers only tools that neither write nor cost money, for every engine; an older acadus-kb without that mode goes only to `claude-cli`, with its write tools denied, since other engines cannot deny tools by name), and `acadus-exp serve mcp` for the worktree |

The `plan` and `implement` roles pick their engine and model in the Agents table.

## Project-level settings (`.idea/acadus.xml`)

| Setting | Description |
|---------|-------------|
| **Manuscript root** | Folder holding the manuscript (default `paper/`): the Overleaf sync root, the template migration target, and the folder that gets the **Acadus** context menu. Bindings are found in every `.tex` file in the project |
| **Paper template** | Which bundled venue template (see [Templates](templates.md)) this project was scaffolded with, or last migrated to. Set by initialization and **Change Paper Template…**, not a Settings field |
| **Root document** (LaTeX) | Project-relative root `.tex` file. When set (and the file exists) it is the document Acadus compiles and checks, ahead of any detected one; a file's own `% !TEX root` comment still decides which root that file belongs to |
| **Generated values file path** (LaTeX) | Project-relative path of the generated values file, default `acadus-values.tex`. `acadus.sty` only loads a file of that name, from the document's folder or one level up, so with any other path add `\input{<path>}` to the preamble yourself |
| **PDF sync** (LaTeX) | `OFF`, `NOTIFY` (default), or `AUTO` |
| **Overleaf git URL** | The connected Overleaf project's git URL, normalized to `https://git.overleaf.com/<project id>` |
| **Git token** (Overleaf) | Stored in the system keychain per remote URL, never written to a project file; saved only when a remote URL is set |
| **Auto-pull interval (minutes, 0 = manual only)** | 0 to 1440; 0 disables periodic background pulling. Takes effect the next time the project opens |
| **Local API base URL** (Zotero) | Base URL of the desktop client's local API (default `http://127.0.0.1:23119`) |
| **Additional group ids** (Zotero) | Comma-separated fallback for a group library that doesn't show up via automatic discovery; usually left blank |
| **.bib file path** (Zotero) | Where tracked references are propagated, relative to the LaTeX root document's directory (falling back to the manuscript root, then the project root, if no root document exists yet); default `references.bib` |
| **Worktree folder** (Implementation) | See [Implementation](#implementation) above; stored per project |
| **External knowledge base** | Absolute path of a knowledge base outside the project, for you only; empty uses the in-project folder, `acadus.knowledge-base.path` in `.acadus/acadus.conf` (default `literature`). See [Knowledge base](knowledge-base.md) |
| **Connection** (Knowledge base) | How the project reaches its knowledge base: **Local folder** (default), **Command (Docker, SSH)**, or **Server**. See [Ways to reach a knowledge base](knowledge-base.md#ways-to-reach-a-knowledge-base) |
| **Command prefix** (Knowledge base) | Command connection: the program and arguments that run a command there, such as `docker exec -i roham-kb` or `ssh lab-box`; the acadus-kb arguments are appended. Quotes group an argument with spaces; no shell runs it |
| **Knowledge base there** (Knowledge base) | Command connection: the knowledge base folder as that command sees it, such as `/kb` |
| **Server address** (Knowledge base) | An acadus-kb org server, such as `https://kb.example.org`; plain `http` only for `localhost`. Used by a server connection and for subscribing to shared knowledge bases |
| **Access token** (Knowledge base) | A personal access token from the server's My tokens page, kept in the system keychain under the key `acadus.kb.pat:<server address>`. Empty keeps the stored one; typing replaces it. Never written to a project file, logged, or put on a command line |
| **Knowledge base on the server** (Knowledge base) | Server connection: the knowledge base's slug, the last part of `<server>/kb/<slug>` |
| **Test connection**, **Sign out** (Knowledge base) | **Test connection** calls the server's `/api/me` and shows the account and the knowledge bases the token can read. **Sign out** removes the stored token |
| **Shared knowledge bases** (Knowledge base) | The knowledge bases the token can read, with **Refresh List** and **Update Subscriptions**. Checked ones are written as `[[upstreams]]` in the personal knowledge base's `acadus-kb.toml` (needs a local folder connection and acadus-kb 2.0.0 or later). Apply other changes first: the button uses the saved address and token |

See [Overleaf](overleaf.md) for the Overleaf settings, [References](references.md)
for the Zotero settings, and [AI rewrites](ai-rewrites.md) for the HOCON layer that can override
the AI backend settings above.
