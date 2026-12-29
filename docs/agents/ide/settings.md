---
title: Settings
order: 220
description: Every Acadus setting in PyCharm and VS Code with key, default, scope and meaning, the acadus.conf files, secret storage and environment variables.
section: IDE plugins
---

Acadus has three layers of configuration. IDE settings belong to one IDE (PyCharm or VS Code) and are not shared between them. The files `.acadus/acadus.conf` (project) and `~/.acadus/acadus.conf` (user) are HOCON files that both IDEs read. Secrets live in the IDE's own secret store. This page lists all of them.

## Where settings live

| | PyCharm | VS Code |
|---|---|---|
| Open | **Settings > Tools > Acadus**, or **Tools > Acadus > Open Acadus Settings...**. Opened from **Settings for New Projects**, only the application-level fields are saved | The Settings editor, search `acadus`, or **Acadus: Open Acadus Settings...**, which filters to `@ext:acadus.acadus` |
| Saving | Apply or OK | Every change is saved at once |
| Application level | The IDE's `options/acadus.xml` (state `AcadusSettings`) and `options/acadus-runner.xml` (state `AcadusRunnerDefaults`) | User `settings.json` (settings with scope `application` or `machine`) |
| Project level | `.idea/acadus.xml` (state `AcadusProjectSettings`) and `.idea/acadus-runner.xml` (state `AcadusRunnerSettings`) | The folder's `.vscode/settings.json`, or the workspace file (settings with scope `resource` or `machine-overridable`) |
| Per-user state that is not shared | `.idea/workspace.xml` (last target per producer) | VS Code workspace state and global state, outside the project |
| Secrets | IDE password safe, service name `Acadus` | VS Code secret storage |
| Sub-page | **Skill Registry** (**Settings > Tools > Acadus > Skill Registry**, **Tools > Acadus > Open Skill Registry...**) installs curated agent skills into `.claude/skills/` | **Acadus: Open Skill Registry...** does the same |

The PyCharm page belongs to the project it was opened from, and project-level fields are saved to that project. The manuscript root, root document and generated values path entered at application level seed projects that have not been configured yet (the first time a project reads its settings). VS Code has no seeding step. A user value of a folder-scope setting is the default of every project until the project sets its own, and a later change of the user value reaches projects that have not set one.

Agents read and change settings with the MCP tools `acadus_get_settings`, `acadus_update_setting` and `acadus_set_secret` (see [Settings through MCP](#settings-through-mcp) and [MCP tools](mcp-tools.md)).

### VS Code scopes

| Scope | Where it can be set | Used for |
|---|---|---|
| `application` (User) | User settings only. A value in `.vscode/settings.json` is ignored | Choices that follow you across projects: engines, models, the LaTeX engine, limits |
| `resource` (Folder) | User, workspace and folder settings, the folder wins | Choices that belong to one project: manuscript root, Overleaf URL, knowledge base connection |
| `machine-overridable` | User settings, or the workspace to override | Paths of programs and folders that differ per machine |
| `machine` | User settings only (never the workspace) | `acadus.mcp.braveMode` |

The scope column below uses "IDE" and "project" for PyCharm, and "user", "folder", "machine-overridable" and "machine" for VS Code.

### Workspace trust

PyCharm has no workspace trust. In a VS Code workspace that is not trusted, Acadus reads the project and starts no programs, and it ignores these settings until the workspace is trusted (`capabilities.untrustedWorkspaces.restrictedConfigurations`):

`acadus.runner.acadusExpExecutable`, `acadus.agents.claudeCli.executablePath`, `acadus.agents.codex.executablePath`, `acadus.knowledgeBase.executablePath`, `acadus.knowledgeBase.command`, `acadus.implementation.worktreeRoot`.

Virtual workspaces are not supported.

## Secrets

Secrets are never settings. They are never written to a settings file, a project file, a log, a job record, an error message or a command line. Processes that need a secret receive it through their environment.

| Secret | Key in the secret store | Set with | Notes |
|---|---|---|---|
| API key of the HTTP endpoint | `acadus.ai.apiKey` | PyCharm: **API Key** field (shown for the HTTP backend). VS Code: **Acadus: Set AI Rewrite API Key...**. MCP: `acadus_set_secret` name `ai_api_key` | Read in this order: environment `ACADUS_API_KEY`, environment `OPENAI_API_KEY`, `acadus.ai.http.api-key` in `~/.acadus/acadus.conf`, the secret store. Never read from the project `acadus.conf`. PyCharm also reads it to remove it from the error text of a failed agent job record, and only then |
| Overleaf git token for one remote | `acadus.overleaf.token:<remote URL>` | PyCharm: **Git token** field or the Connect to Overleaf dialog. VS Code: **Acadus: Connect to Overleaf...** (leave empty to reuse the stored token). MCP: `overleaf_token` | A pasted URL that carries the token (`https://git:<token>@git.overleaf.com/<id>`) works in VS Code; the token is kept and removed from the URL |
| Account-level Overleaf token | `acadus.overleaf.token:default` | PyCharm: **Use this token for my other Overleaf projects too** in the Connect to Overleaf dialog. MCP: `overleaf_account_token` | Offered when connecting a remote that has no token of its own |
| acadus-kb server access token | `acadus.kb.pat:<server address>` | PyCharm: **Access token** field. VS Code: **Acadus: Sign In to Knowledge Base Server...**. | One token per server address (`https://kb.example.org` and `https://kb.example.org/` share one) |

The two IDEs keep their own secrets. The PyCharm password safe cannot be read from VS Code, and **Acadus: Import Settings from PyCharm...** never imports a secret. Enter each one again in VS Code.

## Environment variables

| Variable | Read by | Meaning |
|---|---|---|
| `ACADUS_API_KEY` | Both IDEs | API key of the HTTP endpoint. Highest priority |
| `OPENAI_API_KEY` | Both IDEs | Fallback API key of the HTTP endpoint |
| `ACADUS_OVERLEAF_TOKEN` | Set by Acadus for `git` | Carries the Overleaf token to an inline git credential helper. The helper first clears every configured credential helper. Git runs with `GIT_TERMINAL_PROMPT=0` |
| `ACADUS_PAT_<HOST>` | Set by Acadus for `acadus-kb`, or exported by you | Token of a knowledge base server. `<HOST>` is the server host upper-cased with every character outside `A-Z0-9` replaced by `_`, plus `_<port>` for a non-default port, so `https://kb.example.org` is `ACADUS_PAT_KB_EXAMPLE_ORG`. Acadus writes the name as `token_env` into `[[upstreams]]` of `acadus-kb.toml` |
| `ACADUS_WEB_TOKEN` | Set by VS Code for the knowledge base web server it starts | Bearer token of that local web server |
| `ACADUS_MCP_TOKEN`, `ACADUS_MCP_URL` | VS Code extension | Bearer token and address of the extension's MCP server. Set in integrated terminals of the window and in agent processes. Codex reads the token from `ACADUS_MCP_TOKEN` |
| `ACADUS_PROJECT_ROOT` | VS Code implementation smoke runs | Set to the worktree, so a script that uses `acadus_exp.artifact` writes its record there |
| `MCP_TOOL_TIMEOUT` | Claude Code (the client) | Tool timeout in milliseconds. Raise it for long agent calls |

## The acadus.conf files

Two optional HOCON files configure the AI backend, agent engines and a few project paths. Both IDEs read them, and edits are picked up by file modification time.

| File | Level | Committed |
|---|---|---|
| `.acadus/acadus.conf` | Project | Yes. Holds no secrets |
| `~/.acadus/acadus.conf` | User, this machine | No |
| `reference.conf` (bundled) | Defaults | Part of the plugin |

Precedence, highest first: the project file, the user file, the bundled defaults. For a few keys the IDE setting sits between the files and the bundled default, so a value in a file wins over the IDE setting, and the IDE setting wins over the bundled default (the Rule column says which keys). A file that fails to parse counts as empty and reports nothing. `acadus.ai.http.api-key` is removed from the project file when it is found, and a warning notification titled "Acadus: api-key found in .acadus/acadus.conf" asks you to move it to `~/.acadus/acadus.conf` or to `ACADUS_API_KEY`. The key is only read from the user file.

Initialize writes a project file with the keys commented out:

```
# Acadus project config - commit this file; never put api-key here.
acadus {
  ai {
    # provider = "http"   # uncomment to override the default
    http {
      # base-url = "https://openrouter.ai/api/v1"
      # model = "openai/gpt-4o-mini"
    }
  }
}
```

### Keys

| Key | Default (bundled) | Rule | Meaning |
|---|---|---|---|
| `acadus.ai.provider` | `"http"` in `reference.conf`, but only a value set in a file counts | A file value wins over the IDE **Backend** setting. With no file value the IDE setting applies | `"claude-cli"`, `"http"` or `"none"`. Selects the rewrite backend |
| `acadus.ai.context` | `"sentence"` | Full layered view | `"sentence"` or `"paragraph"`. Controls whether the model gets the surrounding paragraph as read-only context in a rewrite request (see [Rewrites](../manuscript/rewrites.md)) |
| `acadus.ai.http.base-url` | `""` (deliberately blank, so no third party receives prose or a key unless you choose it) | A non-blank file value wins, then the IDE **Endpoint** setting, then the default | Base URL of the OpenAI-compatible API |
| `acadus.ai.http.model` | `"openai/gpt-4o-mini"` | As `base-url`, with the IDE **Model** setting | Model id of the HTTP backend |
| `acadus.ai.http.temperature` | `0.2` | Full layered view | Sampling temperature |
| `acadus.ai.http.max-tokens` | `400` | Full layered view | Output token limit (`max_tokens`, or `max_completion_tokens` for endpoints that require it) |
| `acadus.ai.http.request-timeout-seconds` | `60` | Full layered view | Request timeout of the HTTP engine |
| `acadus.ai.http.api-key` | none | User file only | API key. See [Secrets](#secrets) |
| `acadus.ai.claude-cli.executable-path` | `"claude"` | A non-blank file value wins, then the IDE Claude CLI path setting, then the default | Path to the `claude` program |
| `acadus.ai.claude-cli.model` | `""` (the CLI's own default) | As above, with the IDE **Claude CLI model** setting (default `claude-sonnet-5`) | Model alias or id passed to `claude --model` |
| `acadus.ai.claude-cli.request-timeout-seconds` | `60` | Full layered view | Timeout of a Claude CLI rewrite request |
| `acadus.agents.default-engine` | not set (on purpose) | A file value wins over the IDE default engine setting | Engine of every role that names none |
| `acadus.agents.roles.<role>.engine` | not set | A file value wins over the IDE role table | Engine of that role |
| `acadus.agents.roles.<role>.model` | not set | A file value wins over the IDE role table | Model of that role |
| `acadus.knowledge-base.path` | `"literature"` | Full layered view. A blank value reads as `literature` | Project-relative folder of the knowledge base, which is on when `acadus-kb.toml` exists there. An absolute path set in the IDE (external knowledge base) overrides it for you only |

`<role>` is one of `rewrite`, `template-migration`, `plan`, `implement`, `text-check`, `health-check`. **Change Paper Template...** ignores the `acadus.ai` keys. Its engine and model come from the `template-migration` role.

A project file that selects the Claude Code CLI, and a user file that switches to an HTTP endpoint:

```
acadus {
  ai {
    provider = "claude-cli"
    context = "paragraph"
    claude-cli {
      executable-path = "claude"
      model = "claude-sonnet-5"
      request-timeout-seconds = 60
    }
  }
}
```

```
acadus {
  ai {
    provider = "http"
    http {
      base-url = "https://openrouter.ai/api/v1"
      model = "openai/gpt-4o-mini"
      api-key = "sk-or-..."   # user file only
    }
  }
}
```

Endpoints for the HTTP backend:

| Provider | Base URL |
|---|---|
| OpenRouter | `https://openrouter.ai/api/v1` |
| OpenAI | `https://api.openai.com/v1` |
| A local Ollama | `http://localhost:11434/v1` |

There is no built-in endpoint. With neither the IDE **Endpoint** setting nor `acadus.ai.http.base-url` set, rewrites fall back to plain substitution and a notification says so. A local model needs a non-empty API key all the same (for example `ACADUS_API_KEY=ollama`).

## General

| Setting | PyCharm label | VS Code key | Default | Scope | Meaning |
|---|---|---|---|---|---|
| Manuscript root | **Manuscript root directory** (group **Manuscript**) | `acadus.manuscript.root` | `paper/` | project / folder | Folder holding the manuscript, relative to the project root. It is the Overleaf sync root, the template migration target, and the folder that gets the **Acadus** submenu in the project tree. Bindings are found in every `.tex` file in the project |
| Paper template | none (set by Initialize and **Change Paper Template...**) | none | `plain` | project (`paperTemplate` in `.idea/acadus.xml`) / VS Code workspace state `acadus.paperTemplate` | The venue template the project was scaffolded with. A project that records none is recognized from the class or style file in the manuscript folder |
| Execution timeout | **Execution timeout (seconds)** (group **Execution**) | `acadus.execution.timeoutSeconds` | `300` (1 to 3600) | IDE / user | Longest a producer run, smoke run or LaTeX compile may take. For acadus-exp it applies to runs on a target that runs on this machine |
| Regenerate on save | **Regenerate on save** | `acadus.autoRegen.onSave` | off | IDE / user | Regenerate fast producers when their inputs are saved |
| Auto-regen limit | **Longest last run (seconds)** | `acadus.autoRegen.maxSeconds` | `30` (1 to 300) | IDE / user | Only producers whose last run took at most this long are regenerated on save |
| Find claims | **Find claims in the text** | `acadus.rules.findClaims` | `on-request` (or `automatic`) | IDE / user | When a model reads the text for claims that a [text rule](../manuscript/text-rules.md) can keep true: only when you run **Check Text**, or also after each save of a `.tex` file |
| When a claim breaks | **When new values break a claim** | `acadus.rules.onBroken` | `flag` (or `suggest`) | IDE / user | What happens after a run that breaks a text rule: only show it, or also ask a model for [new wording](../manuscript/text-rules.md#suggested-wording) |

## Runner

Chooses what runs producers (see [Running producers](../manuscript/running-producers.md)).

| Setting | PyCharm label (group **Runner**) | VS Code key | Default | Scope | Meaning |
|---|---|---|---|---|---|
| Runner for this project | **Runner for this project** (`Use the default`, `acadus-exp`, `built-in`) | `acadus.runner.kind` (`""`, `acadus-exp`, `built-in`) | empty, which means the default | project (`.idea/acadus-runner.xml`) / folder | The runner of this project. VS Code writes it with **Acadus: Use the Built-in Runner** |
| Default runner | **Default runner** | `acadus.runner.default` | `acadus-exp` | IDE / user | The runner of every project that does not choose its own |
| acadus-exp executable | **acadus-exp executable** | `acadus.runner.acadusExpExecutable` | empty | project, falling back to the IDE-level value / machine-overridable, restricted | A path or a bare name. Empty looks on `PATH`, in `~/.local/bin` and in the project's `.venv/bin`. A path that does not run is never replaced by another executable |

PyCharm shows what it found next to the field, with links **Detect** and **Install acadus-exp**. VS Code has the commands **Acadus: Detect acadus-exp** (lists every executable found with its place, configured path, `PATH`, `uv tool` or project venv, and its version) and **Acadus: Install acadus-exp**. Both run the install command `uv tool install acadus-exp` when `uv` is available, and otherwise show the command (VS Code with a **Copy command** button).

The target last used for each producer is kept outside the project (PyCharm `.idea/workspace.xml`, VS Code workspace state `acadus.lastTargets`), and is not shared. Nothing switches the runner on its own. With acadus-exp selected and missing, runs stop with a message that offers to install it or to switch to the built-in runner for this project.

## Languages

Register Producer writes a `run:` block for scripts in R, Julia, MATLAB or Octave and Stata (see [Detection in other languages](../manuscript/artifacts-and-bindings.md#detection-in-other-languages)). MATLAB and Octave share the `.m` extension, so one setting decides.

| Setting | PyCharm label | VS Code key | Default | Scope | Meaning |
|---|---|---|---|---|---|
| Run kind of `.m` scripts | the plugin settings, group **Languages** | `acadus.languages.mPreference` (`matlab`, `octave`) | `matlab` | project / folder | The `run:` kind that Register Producer and the agent tools write for a `.m` script. It does not change producers that are already in the manifest |

## AI rewrite

See [Rewrites](../manuscript/rewrites.md) for what a rewrite does. Both model backends run as `rewrite` jobs of the agent layer.

| Setting | PyCharm label (group **AI Rewrite**) | VS Code key | Default | Scope | Meaning |
|---|---|---|---|---|---|
| Backend | **Backend**: `Claude Code CLI`, `OpenAI-compatible HTTP endpoint`, `None (substitute values only)` | `acadus.ai.backend`: `claude-cli`, `http`, `none` | Claude Code CLI | IDE / user | `none` replaces the number and changes nothing else. A `provider` in `acadus.conf` wins |
| Rewrite paragraphs | **Rewrite paragraphs after every regeneration** | `acadus.ai.rewriteOnRegenerate` | off | IDE / user | After every regenerate, one model call for each paragraph that uses a changed value |
| Endpoint | **Endpoint** (HTTP only) | `acadus.ai.http.baseUrl` | empty | IDE / user | Base URL of the OpenAI-compatible API |
| Model | **Model** (HTTP only) | `acadus.ai.http.model` | empty (then `openai/gpt-4o-mini` from the bundled defaults) | IDE / user | Model id for the HTTP backend |
| API key | **API Key** (HTTP only) | secret, see [Secrets](#secrets) | none | secret store | Key of the HTTP endpoint |
| Claude CLI model | **Claude CLI model** (Claude CLI only) | `acadus.ai.claudeCli.model` | `claude-sonnet-5` | IDE / user | Model alias or id passed to `claude --model` |
| Test connection | **Test connection** button | **Acadus: Test AI Rewrite Connection** | | | Sends a minimal request to the endpoint. Shows `OK: HTTP 200`, `Error: HTTP 401` or the reason |

The Claude CLI path is a setting of the Agents group (below).

## Agents

Every call to a model or an agent is a job with a role. The agent settings have a default engine, the engines (the program path of each CLI engine and a check), and one entry per role with the engine and the model it uses. A blank role engine means the default engine and a blank model means the engine's own model. Nothing switches engine on its own.

| Setting | PyCharm label (group **Agents**) | VS Code key | Default | Scope | Meaning |
|---|---|---|---|---|---|
| Default engine | **Default engine** | `acadus.agents.defaultEngine` (`claude-cli`, `codex-cli`, `openai-compatible`) | `claude-cli` | IDE / user | Engine of every role that names none |
| Role table | One row per role with **Engine** and **Model** | `acadus.agents.roles`, an object such as `{ "rewrite": { "engine": "openai-compatible", "model": "gpt-4o-mini" } }` | empty | IDE / user | A role entry accepts any installed engine name, including `vscode-lm` in VS Code |
| Claude CLI path | **Claude CLI path** on the `claude-cli` row | `acadus.agents.claudeCli.executablePath` | `claude` | IDE / machine-overridable, restricted | Path to `claude`, or `claude` to find it on `PATH`. Also used by **Change Paper Template...** |
| Codex CLI path | **Codex CLI path** on the `codex-cli` row | `acadus.agents.codex.executablePath` | `codex` | IDE / machine-overridable, restricted | Path to `codex`, or `codex` |
| Check | **Check** button next to each engine | **Acadus: Check Agent Engine...** | | | Runs the engine's own test and shows the result. Changes nothing |

Engines:

| Engine | Runs | Needs | Program setting |
|---|---|---|---|
| `claude-cli` | The Claude Code CLI (`claude -p`): completion and agentic jobs, MCP servers, Claude Code skills | A Claude Code login | Claude CLI path |
| `codex-cli` | The OpenAI Codex CLI (`codex exec --json`): completion and agentic jobs, MCP servers, streamed events | A Codex login (`codex login`), codex-cli 0.157 or later | Codex CLI path |
| `openai-compatible` | Any OpenAI chat-completions endpoint: completion jobs only, JSON Schema replies | An endpoint, a model and an API key (the AI rewrite HTTP settings) | none |
| `vscode-lm` (VS Code only) | The language models VS Code offers, for example GitHub Copilot: completion jobs only | A language model offered by an installed extension. VS Code asks for consent on first use | none |

The `vscode-lm` engine is registered only while VS Code offers at least one language model. It is never the default, and it refuses jobs that need tools or file access (the `implement` and `template-migration` roles) with a message that names the engine and the role. While no model is available a job that names it fails with "The agent engine "vscode-lm" is not available: no language model is available (sign in to GitHub Copilot or install an extension that provides one)", and nothing falls back to another engine. PyCharm has no counterpart.

What **Check** does for each engine:

| Engine | Check |
|---|---|
| `claude-cli` | Makes a real headless call |
| `codex-cli` | Reads `codex --version` and `codex login status` |
| `openai-compatible` | Sends `GET` to the endpoint's `/models` with the key, using the endpoint and key as typed |

Roles:

| Role | Used by |
|---|---|
| `rewrite` | Suggested wording for broken claims, and paragraph rewrites after a run when they are on ([Rewrites](../manuscript/rewrites.md)). Any engine that does completions |
| `template-migration` | **Change Paper Template...**, which edits a copy of the manuscript. Needs an agentic engine (`claude-cli` or `codex-cli`) |
| `plan` | Drafting an implementation plan from an idea ([Implementation plans](implementation-plans.md)) |
| `implement` | Implementing an approved plan in a git worktree (needs an agentic engine) |
| `text-check` | **Check Text**, which reads the manuscript and proposes [text rules](../manuscript/text-rules.md). Like `rewrite`, it follows the AI rewrite backend and its Claude CLI model when it names none |
| `health-check` | Reserved. No feature uses it |

A job that an engine cannot satisfy (an agentic job on `openai-compatible`) fails before it starts, with a message that names the engine and what it lacks. If the configured engine is not installed or cannot start, the job fails with a message that names the engine and points to these settings, and the feature reports it (rewrites fall back to plain substitution).

Backward compatibility. With no `rewrite` row the role follows the AI rewrite backend (`claude-cli` maps to `claude-cli`, `http` to `openai-compatible`) and uses the Claude CLI model or the HTTP model setting. A `rewrite` row wins over both. `acadus.agents.*` keys in an `acadus.conf` file win over the settings table.

### Permission profiles

Every job has a profile, and each engine turns it into its own limits.

| Profile | `claude-cli` | `codex-cli` |
|---|---|---|
| Read only | Denies the tools `Edit`, `Write`, `NotebookEdit` and `Bash` (`--disallowedTools`). The CLI's headless default adds no approval | `--sandbox read-only` |
| Edit workspace | `--permission-mode bypassPermissions` with `Bash` denied, so the agent edits files and cannot run commands | `--sandbox workspace-write`. Writes stay in the workspace and there is no network. Commands run inside that sandbox, since Codex cannot deny the shell separately |
| Edit and run | `--permission-mode bypassPermissions`, nothing denied | `--sandbox danger-full-access` |

`codex exec` never asks for approval, so the sandbox is its whole limit. A job may allow a tool by name (`Bash(git status)` for `claude-cli`) to lift the rule of the same name. `codex-cli` ignores allowed tools and fails a job that has denied tools under any profile above read only, since it cannot enforce them. Completion jobs run with no tools (`--tools ""` on `claude-cli`; the read-only sandbox with the shell tool and web search off on `codex-cli`). The `openai-compatible` engine has no tools to limit. The template migration job uses the Edit workspace profile in the shadow copy and has a time limit of 5 minutes.

### The OpenAI-compatible engine

It reads the endpoint, model, temperature and request timeout from the AI rewrite HTTP settings (and `acadus.ai.http.*` in an `acadus.conf` file), and the key from the places listed under [Secrets](#secrets). A model on a role entry wins over the model setting.

- A job with a JSON Schema asks for `response_format` of type `json_schema`. When the endpoint answers 400 and names the format, the engine asks for `json_object`, then for plain text with the schema in the system prompt. The reply is checked against the schema in every case. The format that worked is remembered for that endpoint and model until the IDE closes.
- A 400 that demands `max_completion_tokens` or rejects `temperature` is repaired the same way.
- A 429 or 5xx reply is retried twice, after the `Retry-After` seconds when the reply names them (at most 30 seconds).
- No message, event or job record holds the key or more of the endpoint than its scheme, host and port, since a gateway can put a secret in the URL path.

### Job records

Each job leaves a record in `.acadus/agent-jobs/<job id>.json` (not committed): the role, engine, model, prompt template and version, status (`succeeded`, `failed`, `timed_out`, `cancelled` or `invalid_output`), timings, token use and cost when the engine reports them, and any error. A record holds no prompt text, reply or key. Both IDEs list the other's records. Agents read them with `acadus_agent_jobs` and the engines with `acadus_agent_engines` (see [Agents](agents.md)).

## Implementation

Settings of implement jobs (see [Implementation plans](implementation-plans.md)).

| Setting | PyCharm label (group **Implementation**) | VS Code key | Default | Scope | Meaning |
|---|---|---|---|---|---|
| Worktree folder | **Worktree folder** | `acadus.implementation.worktreeRoot` | empty, which means `<project parent>/.acadus-worktrees/<project>/` | project / machine-overridable, restricted | Where each implement job gets its git worktree (`<folder>/<plan id>`). It must be outside the project and is created when missing |
| Time limit | **Time limit (minutes)** | `acadus.implementation.timeoutMinutes` | `60` (1 to 1440) | IDE / user | How long an implement job may run before it is stopped and recorded as failed |
| Cost limit | **Cost limit (USD)** | `acadus.implementation.maxCostUsd` | `10` (above 0) | IDE / user | Passed to engines that can enforce a cost cap (`claude-cli` does). Other engines are limited by the time limit |
| MCP: Acadus tools | **The IDE's Acadus tools (when the IDE's MCP server is running)** | `acadus.implementation.mcp.ide` | on | IDE / user | Give the agent the Acadus tools |
| MCP: acadus-kb | **acadus-kb, read-only: reading the idea and its grounding** | `acadus.implementation.mcp.kb` | on | IDE / user | Give the agent acadus-kb, started with `serve mcp --read-only`, which offers only tools that neither write nor cost money, for every engine. An older acadus-kb without that mode goes only to `claude-cli`, with its write tools denied, since other engines cannot deny tools by name |
| MCP: acadus-exp | **acadus-exp, to run the smoke configuration** | `acadus.implementation.mcp.exp` | on | IDE / user | Give the agent `acadus-exp serve mcp` for the worktree |

The `plan` and `implement` roles pick their engine and model in the Agents settings.

## LaTeX

| Setting | PyCharm label (group **LaTeX**) | VS Code key | Default | Scope | Meaning |
|---|---|---|---|---|---|
| Engine | **Engine** (latexmk, pdfLaTeX, XeLaTeX, LuaLaTeX) with **Check** and **Get LaTeX...** | `acadus.latex.engine` (`latexmk`, `pdflatex`, `xelatex`, `lualatex`) | `latexmk` | IDE / user | The LaTeX engine for compiling the manuscript |
| Root document | **Root document** | `acadus.latex.rootDocument` | empty, which means detection | project / folder | Project-relative root `.tex` file. When set and the file exists it is the document Acadus compiles and checks, ahead of any detected one. A file's own `% !TEX root` comment still decides which root that file belongs to |
| Generated values file path | **Generated values file path** | `acadus.latex.generatedValuesPath` | `acadus-values.tex` | project / folder | Project-relative path of the generated values file. `acadus.sty` loads only a file of that name, from the document's folder or one level up. With any other path add `\input{<path>}` to the preamble yourself |
| PDF sync | **PDF after propagation** (**Leave as is**, **Say it is out of date**, **Compile automatically**; stored as `OFF`, `NOTIFY`, `AUTO`) | `acadus.latex.pdfSync` (`off`, `notify`, `auto`) | `NOTIFY` / `notify` | project / folder | What happens to the PDF when propagated values or sources change. See [LaTeX and templates](../manuscript/latex-and-templates.md#keeping-the-pdf-current) |

**Check** (PyCharm, for the engine shown in the box) and **Acadus: Validate LaTeX Toolchain** (VS Code) run `<engine> --version`. When the engine is missing, **Get LaTeX...** and **Install LaTeX...** (command `Acadus: Install LaTeX Toolchain...`) open the page for the system (MacTeX on macOS, MiKTeX on Windows, TeX Live elsewhere). No setting exists for the `latexmk` or `synctex` paths.

## Diagram editor

| Setting | Default | Scope | Meaning |
|---|---|---|---|
| `acadus.tikz.codeLens` | on | resource | Show **Edit diagram** above each `tikzpicture` |
| `acadus.tikz.snap` | on | window | Snap to the grid and to other elements |
| `acadus.tikz.grid` | on | window | Show the grid on the canvas |
| `acadus.tikz.autoPreview` | on | window | Compile with TeX shortly after each change while the preview is shown |

PyCharm keeps `acadus.tikz.snap`, `acadus.tikz.grid` and `acadus.tikz.autoPreview` for the whole IDE, with no settings page. They are changed in the editor. `acadus_get_settings` does not list these four settings. See [Diagram editor](../diagrams/overview.md).

## Slide editor

| Setting | Default | Scope | Meaning |
|---|---|---|---|
| `acadus.slides.codeLens` | on | resource | Show **Edit slides** above each slide of a Beamer deck |
| `acadus.slides.snap` | on | window | Snap to the margins of the slide and to other elements |
| `acadus.slides.grid` | off | window | Show the grid on the slide |
| `acadus.slides.notes` | on | window | Show the speaker notes below the slide |

PyCharm keeps snap, grid and notes for the whole IDE, with no settings page. They are changed in the editor. `acadus_get_settings` does not list these four settings. The LaTeX engine is `acadus.latex.engine` ([Compiling](../slides/overview.md#compiling)).

## Overleaf

| Setting | PyCharm label (group **Overleaf Sync**) | VS Code key | Default | Scope | Meaning |
|---|---|---|---|---|---|
| Remote URL | **Overleaf git URL** | `acadus.overleaf.remoteUrl` | empty | project / folder | Git URL of the connected Overleaf project, normalized to `https://git.overleaf.com/<project id>`. Accepts the URL from the Overleaf **Git** menu, the bare project id or `https://git@git.overleaf.com/<project id>` |
| Git token | **Git token** | secret `acadus.overleaf.token:<remote URL>` | none | secret store | Saved only when a remote URL is set |
| Auto-pull interval | **Auto-pull interval (minutes, 0 = manual only)** | `acadus.overleaf.autoPullMinutes` | `0` (0 to 1440) | project / folder | Pulls in the background. PyCharm applies a change the next time the project opens and has a **Sync now** button. VS Code restarts the timer on change and the first pull comes one interval later |

The last synced commit is kept in `.idea/acadus.xml` (PyCharm) or workspace state `acadus.overleaf.lastSyncedCommit` (VS Code). See [Overleaf git sync](../manuscript/overleaf-git-sync.md).

## Zotero

| Setting | PyCharm label (group **Zotero Library**) | VS Code key | Default | Scope | Meaning |
|---|---|---|---|---|---|
| Local API base URL | **Local API base URL** | `acadus.zotero.localApiBaseUrl` | `http://127.0.0.1:23119` | project / folder | The desktop client's local API. Needs **Allow other applications on this computer to communicate with Zotero** in Zotero's Settings > Advanced |
| Additional group ids | **Additional group ids** | `acadus.zotero.additionalGroupIds` | empty | project / folder | Comma-separated fallback for a group library that is not found by automatic discovery |
| .bib file path | **.bib file path** | `acadus.zotero.bibPath` | `references.bib` | project / folder | Where tracked references are written, relative to the root document's folder (then the manuscript root, then the project root). Blank reads as `references.bib` |

The PyCharm **Test connection** button and **Acadus: Test Zotero Connection** (VS Code) check the local API. See [References and Zotero](../manuscript/references-and-zotero.md).

## Literature knowledge base

| Setting | PyCharm label (group **Literature Knowledge Base**) | VS Code key | Default | Scope | Meaning |
|---|---|---|---|---|---|
| acadus-kb executable | **acadus-kb executable** | `acadus.knowledgeBase.executablePath` | `acadus-kb` | IDE / machine-overridable, restricted | The acadus-kb CLI. A bare name is looked up on `PATH` and in `~/.local/bin`. Check Citations and the tool `acadus_check_citations` run this program, whatever the connection, and need version 3.0.0 or later ([Check Citations](../manuscript/references-and-zotero.md#check-citations)) |
| Budget | **Budget per sync or add (USD):** | `acadus.knowledgeBase.budgetUsd` | `5` (above 0) | IDE / user | The most one knowledge base sync or add may spend on model calls. Agents can lower it for a run, never raise it |
| External knowledge base | **External knowledge base:** | `acadus.knowledgeBase.externalPath` | empty | project / machine-overridable | Absolute path of a knowledge base outside the project, for you only. Empty uses the in-project folder, `acadus.knowledge-base.path` in `acadus.conf` |
| Connection | **Connection:** `Local folder`, `Command (Docker, SSH)`, `Server` | `acadus.knowledgeBase.connection` (`folder`, `command`, `server`) | `folder` | project / folder | How the project reaches its knowledge base. See [Knowledge base](knowledge-base.md) |
| Command prefix | **Command prefix:** | `acadus.knowledgeBase.command` | empty | project / machine-overridable, restricted | Command connection. The program and arguments that run a command there, such as `docker exec -i roham-kb` or `ssh lab-box`. The acadus-kb arguments are appended. Quotes group an argument with spaces, and no shell runs it |
| Knowledge base there | **Knowledge base there:** | `acadus.knowledgeBase.remoteRoot` | empty | project / folder | Command connection. The knowledge base folder as that command sees it, such as `/kb` |
| Server address | **Server address:** | `acadus.knowledgeBase.serverUrl` | empty | project / folder | An acadus-kb org server such as `https://kb.example.org`. Plain `http` only for `localhost` |
| Access token | **Access token:** | secret `acadus.kb.pat:<server address>` | none | secret store | A personal access token from the server's My tokens page. An empty field keeps the stored one |
| Knowledge base on the server | **Knowledge base on the server:** | `acadus.knowledgeBase.serverSlug` | empty | project / folder | Server connection. The slug, the last part of `<server>/kb/<slug>` |

PyCharm has the buttons **Test connection** (calls the server's `/api/me` and shows the account and the knowledge bases the token can read) and **Sign out** (removes the stored token), and the list **Shared knowledge bases:** with **Refresh List** and **Update Subscriptions**. VS Code has **Acadus: Sign In to Knowledge Base Server...** (tests the token and shows the account), **Acadus: Sign Out of Knowledge Base Server...**, **Acadus: Test Knowledge Base Server Connection**, **Acadus: Refresh Knowledge Base Server List** and **Acadus: Update Knowledge Base Subscriptions...** (a multi-select of the knowledge bases the token can read). The checked knowledge bases are written as `[[upstreams]]` in the personal knowledge base's `acadus-kb.toml` (needs a local folder connection and acadus-kb 2.0.0 or later). In PyCharm, apply other changes first, because the button uses the saved address and token.

The servers a user signed in to (address, account email, whether the server rejected the token, last check) are kept as state, not as secrets (PyCharm application state `knowledgeBaseServers`, VS Code global state `acadus.kb.servers`).

## VS Code only: editor, PDF viewer and agent tools

| Setting | Default | Scope | Meaning |
|---|---|---|---|
| `acadus.editor.codeLens` | `attention` | window | Which bindings in `.tex` files get a CodeLens with Regenerate, Explain Freshness and Go to Producer. `attention` for a stale or superseded binding and every figure comment, `all` for every binding the manifest declares, `off` for none |
| `acadus.pdf.followCaret` | on | window | Scroll the PDF preview to the caret line of the `.tex` editor (forward SyncTeX) after the caret rests for 200 ms |
| `acadus.pdf.openPreviewAutomatically` | off | window | Open the PDF preview beside the first `.tex` editor of a session |
| `acadus.mcp.braveMode` | off | machine | Run Acadus agent tools that execute code or publish without asking first. Only your user settings count. A value in `.vscode/settings.json` or a folder is ignored, so a repository cannot switch it on. The setting is read at every confirmation |

In PyCharm the equivalent of brave mode is the MCP Server plugin's own brave mode setting (**Settings > Tools > MCP Server**). The agents page describes what asks for confirmation (see [Agents](agents.md)).

## State that is not a setting

| State | PyCharm | VS Code |
|---|---|---|
| Venue template of the manuscript | `.idea/acadus.xml` `paperTemplate` | workspace state `acadus.paperTemplate` |
| Dismissed prompts and onboarding progress | `.idea/acadus.xml` (`doNotAskAboutInit`, `missingValuesFileDismissed`, `onboarding*`, `texifySuggestionDismissed`) | workspace state `acadus.dismissed.init`, `acadus.dismissed.missingValuesFile`, `acadus.onboarding.*` |
| Last synced Overleaf commit | `.idea/acadus.xml` | workspace state `acadus.overleaf.lastSyncedCommit` |
| Last target per producer | `.idea/workspace.xml` | workspace state `acadus.lastTargets` |
| Project and acadus-kb version agents were last connected for | `.idea/acadus.xml` | workspace state `acadus.kb.agentsConnected` |
| Setup wizard of earlier versions shown | application state `setupWizardShown`, no longer read | not applicable |
| One-time offer to import PyCharm settings | not applicable | workspace state `acadus.settingsImportOffered` |

## Settings through MCP

`acadus_get_settings` lists every setting below with scope, type, current value, allowed values and whether it is writable, plus the effective AI configuration after `acadus.conf` layering, which secrets are stored (never their values) and the two config files. `acadus_update_setting` changes one key with validation. A setting that chooses a program Acadus runs (marked * below) needs the user's confirmation unless MCP brave mode is on. `acadus_set_secret` stores `ai_api_key`, `overleaf_token` or `overleaf_account_token`, and cannot read them back.

Scope `ide` means the setting of the IDE (PyCharm application level, VS Code user scope) and `project` means this project. Enum values are case-insensitive in PyCharm (`CLAUDE_CLI`, `HTTP`, `NONE`, `LATEXMK` and so on). VS Code uses the lowercase values of the setting.

| MCP key | Scope | Writable | Setting |
|---|---|---|---|
| `aiBackend` | ide | yes | AI rewrite backend |
| `httpEndpointBaseUrl` | ide | yes | HTTP endpoint |
| `httpModelName` | ide | yes | HTTP model |
| `claudeCliExecutablePath` * | ide | yes | Claude CLI path |
| `claudeCliModel` | ide | yes | Claude CLI model |
| `codexExecutablePath` * | ide | yes | Codex CLI path (blank resets to `codex`) |
| `latexEngine` | ide | yes | LaTeX engine |
| `executionTimeoutSeconds` | ide | yes | Execution timeout (1 to 3600) |
| `autoRegenOnSave` | ide | yes | Regenerate on save |
| `autoRegenMaxSeconds` | ide | yes | Auto-regen limit (1 to 300) |
| `rulesFindClaims` | ide | yes | Find claims: `ON_REQUEST` or `AUTOMATIC` |
| `rulesOnBroken` | ide | yes | When a claim breaks: `FLAG` or `SUGGEST` |
| `rewriteOnRegenerate` | ide | yes | Rewrite each paragraph that uses a changed value after every regenerate |
| `agentDefaultEngine` * | ide | yes | Default engine (blank resets to `claude-cli`) |
| `agentEngine.<role>` * | ide | yes | Engine of a role |
| `agentModel.<role>` | ide | yes | Model of a role |
| `acadusKbExecutablePath` * | ide | yes | acadus-kb executable |
| `knowledgeBaseBudgetUsd` | ide | no | Budget. Only the user changes it |
| `manuscriptRoot` | project | yes | Manuscript root (a trailing `/` is added) |
| `latexRootDocument` | project | yes | Root document |
| `generatedValuesPath` | project | yes | Generated values file path |
| `latexPdfSync` | project | yes | PDF sync |
| `paperTemplate` | project | no | Venue template. Change with `acadus_prepare_template_migration` |
| `overleafRemoteUrl` | project | no | Overleaf remote. Set with `acadus_overleaf_connect` |
| `overleafLastSyncedCommit` | project | no | Commit of the last conflict-free sync |
| `overleafAutoPullMinutes` | project | yes | Auto-pull interval (0 to 1440) |
| `zoteroLocalApiBaseUrl` | project | yes | Zotero local API |
| `zoteroAdditionalGroupIds` | project | yes | Zotero group ids |
| `zoteroBibPath` | project | yes | `.bib` file path |
| `knowledgeBaseExternalPath` | project | no | External knowledge base. Set with `acadus_kb_link` |
| `knowledgeBaseConnection` | project | no | Connection. Only the user changes it |
| `knowledgeBaseServerUrl` | project | no | Server address. Only the user changes it |

The settings that have no MCP key (the runner settings, the implementation settings, the Zotero and server fields other than those above, the VS Code editor and PDF settings) are changed in the IDE.
