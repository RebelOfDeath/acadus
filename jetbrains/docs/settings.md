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
| **Execution timeout** | Maximum seconds a producer run or LaTeX compile may take, 1 to 3600 (default 300) |
| **Auto-regen on save** | Regenerate fast producers when their inputs are saved (opt-in, default off) |
| **Max run time for auto-regen (s)** | Only auto-regen producers whose last run took at most this long, 1 to 300 (default 30) |
| **Backend** (AI rewrite) | `None` (textual substitution), **Claude Code CLI** (default), or `HTTP endpoint` (OpenAI-compatible) |
| **Claude CLI path** | Path to the `claude` executable, or just `claude` to resolve it from PATH (default). Also used by **Change Paper Template…**. **Validate** runs a real headless prompt |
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

### Agents

Every call to a model or an agent is a job that has a **role**. **Settings > Tools > Acadus > Agents**
holds one row per role with the **engine** that runs it and the **model** it uses, and a **default engine**
for roles whose row names none. A blank field means "not chosen": the default engine, and the engine's own
model. Today there is one engine, `claude-cli` (the Claude Code CLI, using the path from the Claude CLI
path setting).

| Role | Used by |
|------|---------|
| `rewrite` | Prose rewrites when a bound value changes ([AI rewrites](ai-rewrites.md)) |
| `citation-check` | **Check Citations (ARS)** in `CLAUDE_CLI` mode. Needs an engine that runs Claude Code skills |
| `template-migration` | **Change Paper Template…**, which edits a copy of the manuscript |
| `plan`, `implement` | Reserved for the implementation flow |
| `health-check` | Reserved |

Nothing switches engine on its own. If the configured engine is not installed or cannot start, the job fails
with a message that names the engine and points here, and the feature reports it (rewrites fall back to plain
substitution, as before).

Settings from before roles existed keep working. With no `rewrite` row, the role follows the AI rewrite
backend (Claude Code CLI maps to `claude-cli`) and uses the Claude CLI model setting. A `rewrite` row wins
over both, and applies when the backend is Claude Code CLI. A `.acadus/acadus.conf` file can set
`acadus.agents.default-engine` and `acadus.agents.roles.<role>.engine` and `.model`, and wins over the table.

Each job leaves a record in `.acadus/agent-jobs/<job id>.json` (not committed): the role, engine, model, prompt
template and version, status, timings, token use and cost when the engine reports them, and any error. It holds
no prompt text, reply, or key. AI agents read and change the rows with `acadus_get_settings` and
`acadus_update_setting` (`agentDefaultEngine`, `agentEngine.<role>`, `agentModel.<role>`).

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
