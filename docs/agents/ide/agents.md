---
title: Agent jobs
order: 240
description: How the JetBrains plugin and the VS Code extension run models and agents as jobs, with roles, engines, permission profiles, job records, prompt templates, and the agent files they write into a project.
section: IDE plugins
---

Every call the IDE makes to a model or an agent is a job. A prose rewrite, a template migration, a plan for an idea and an implementation are all jobs, and all of them go through one layer that picks the engine and model, applies a permission profile and limits, runs the job and writes a record. The layer is the same in PyCharm (`agents/` in the Kotlin plugin) and VS Code (`vscode/packages/core/src/agents`), and the job records are the same files, so each IDE lists the other's.

This page covers jobs the IDE starts itself. The tools an external agent calls into the IDE are in [MCP tools](mcp-tools.md). The keys and defaults of the settings are in [Settings](settings.md).

## Roles

A role names the feature that submits a job. The role selects the engine and model through the settings. There are five.

| Role | Submitted by | Kind | Permission profile | Workspace | Limits |
|---|---|---|---|---|---|
| `rewrite` | [Suggested wording](../manuscript/text-rules.md#suggested-wording) for broken claims, and paragraph rewrites after a run ([Rewrites](../manuscript/rewrites.md)) | completion, no tools | none (no tools) | none | the AI timeout setting, `maxOutputTokens` from the AI configuration |
| `template-migration` | **Change Paper Template** and `acadus_prepare_template_migration` ([LaTeX and templates](../manuscript/latex-and-templates.md)) | agentic | edit workspace | a shadow copy of the manuscript | 300 seconds |
| `plan` | **Plan from Idea** and `acadus_plan_idea` ([Implementation plans](implementation-plans.md)) | completion, JSON Schema reply | read only | none | 10 minutes |
| `implement` | **Implement Plan** and `acadus_implement_plan` | agentic | edit and run | a git worktree on branch `acadus/<plan id>` | time limit and cost cap from the implementation settings |
| `text-check` | **Check Text** and `acadus_check_text` ([Text rules](../manuscript/text-rules.md#check-text)) | completion | read only | none | 300 seconds per call |
| `health-check` | reserved, no feature submits it | | | | |

A job has a `kind`. A `completion` job gets one answer and no tools. An `agentic` job runs a tool loop in a workspace folder.

## Engines

An engine turns a job into a program run or an HTTP request. An engine declares capabilities, and a job is refused before it starts when the engine lacks one that the job needs.

| Engine | Runs | Capabilities | Needs |
|---|---|---|---|
| `claude-cli` | The Claude Code CLI, `claude -p` | completion, agentic, MCP servers, Claude Code skills | A Claude Code login. The program path is the Claude CLI path setting (`claude` by default) |
| `codex-cli` | The OpenAI Codex CLI, `codex exec --json` | completion, agentic, MCP servers, streaming events | A Codex login (`codex login`) and codex-cli 0.157 or later. The program path is the Codex path setting (`codex` by default) |
| `openai-compatible` | Any OpenAI chat-completions endpoint | completion, structured output | An endpoint, a model and an API key from the AI rewrite HTTP settings |
| `vscode-lm` (VS Code only) | A language model that VS Code offers, such as GitHub Copilot's | completion, structured output | At least one model offered by VS Code |

The default engine is `claude-cli`. Nothing switches engine on its own. A job that names a missing or unusable engine fails with a message that names the engine and the role and points at the setting.

### Resolution of engine and model

For each job the layer resolves the engine, first match wins:

1. `acadus.agents.roles.<role>.engine` in `.acadus/acadus.conf`.
2. The role's row in the settings (PyCharm: **Settings > Tools > Acadus > Agents**; VS Code: the setting `acadus.agents.roles`).
3. For `rewrite` only, the AI rewrite backend from before roles existed: Claude Code CLI maps to `claude-cli` and HTTP endpoint to `openai-compatible`.
4. `acadus.agents.default-engine` in `.acadus/acadus.conf`.
5. The default engine setting (`acadus.agents.defaultEngine` in VS Code).

The model is resolved the same way: the `model` key in `.acadus/acadus.conf`, then the role's row, then, for `rewrite` on `claude-cli`, the Claude CLI model of the AI rewrite settings. A model on the job itself wins over all of these. A blank model means the engine's own default. `vscode-lm` takes a model id or family, and blank uses the first model VS Code lists.

### How `claude-cli` runs a job

The engine builds `claude -p <prompt> --output-format json --strict-mcp-config --no-session-persistence` and adds:

- `--system-prompt` for the system prompt and `--model` for the resolved model.
- `--tools ""` for a completion job, so it uses no tools.
- For a completion job, `--safe-mode`, or `--bare` when `ANTHROPIC_API_KEY` is set. Either keeps the hooks, plugins, skills and `CLAUDE.md` of the user out of the call, which would add tokens to it. `--bare` cannot use a Claude login, so it needs the key. Agentic jobs keep the user's setup.
- `--effort` for the job's effort: `low` for a paragraph rewrite, `medium` for **Check Text** and suggested wording.
- `--json-schema` for a completion job with a schema. The reply is then read from `structured_output`.
- `--permission-mode bypassPermissions` for an agentic job whose profile is edit workspace or edit and run. Such jobs rely on their workspace being a copy or a branch. A read-only agentic job adds no permission flag.
- `--disallowedTools` from the profile (below) and from the job's denied tools, and `--allowedTools` from the job's allowed tools. A deny rule holds in every permission mode. A job lifts a profile rule by allowing a tool of that name, so allowing `Bash(git status)` leaves `Bash` usable for that pattern.
- `--mcp-config` with a JSON document `{"mcpServers": {...}}` for the job's MCP servers. `--strict-mcp-config` keeps every other server out.
- `--max-turns` and `--max-budget-usd` for the job's limits. A completion job without a limit gets 1 turn, or 4 with a schema. The timeout is applied by the layer, not the CLI.
- The workspace as the working directory of the process.

`--output-format json` returns only a final envelope, so the engine emits its text and usage once, when the job ends. It reads `is_error`, `result`, `num_turns`, `total_cost_usd` and the token usage from it. When a Claude Code release does not know one of `--safe-mode`, `--bare`, `--effort` and `--json-schema`, the job runs again without them, and later jobs with the same executable leave them out. Its check runs `claude --version` and then a real headless call ("Reply with the single word OK and nothing else.", 60 second limit).

### How `codex-cli` runs a job

The engine runs `codex exec --json --ephemeral --skip-git-repo-check --color never` with the prompt on standard input (`-`), so a long prompt is not in the process list. It adds `--model`, `--sandbox` for the profile, and `-C` for the workspace. Codex has no system prompt flag, so the system prompt goes first in the same text. A job with a JSON Schema gets an instruction to answer in JSON, because `--output-schema` accepts only OpenAI strict schemas. The layer validates the reply. A completion job, and a job with no workspace, runs in a fresh empty directory that is deleted when the job ends. A completion job runs in the read-only sandbox with the shell tool and web search switched off. MCP servers are passed as `-c mcp_servers.<name>...` overrides, and servers in the user's own `config.toml` stay available. Events are read as they arrive.

Codex runs `exec` without asking for approval, so the sandbox is the whole limit. The engine refuses (job status `failed`) a job above read only that has denied tools, because Codex cannot deny a tool by name: "codex-cli limits a job with a sandbox only and cannot deny tools by name, so it does not run a job with denied tools (...). Use another engine or drop the rule." It also refuses an MCP server whose name has characters other than letters, digits, `-` and `_`. Allowed tools are ignored. Skills are a Claude Code feature, so a job that needs them fails with the layer's missing-capability message. The check runs `codex --version` and `codex login status`; a release without that subcommand counts as available with "login not checked".

### The OpenAI-compatible engine

It reads the endpoint, model, temperature and request timeout from the AI rewrite HTTP settings (and `acadus.ai.http.*` in `.acadus/acadus.conf`). The key comes from the environment variables `ACADUS_API_KEY` or `OPENAI_API_KEY`, or from the secret store. A model on a role row wins over the model setting. A job with a JSON Schema asks for `response_format` of type `json_schema`. When the endpoint answers 400 and names the format, the engine asks for `json_object`, then for plain text with the schema in the system prompt. The reply is checked against the schema in every case. The format that worked is remembered for that endpoint and model until the IDE closes. A 400 that demands `max_completion_tokens` or rejects `temperature` is repaired the same way. A 429 or 5xx reply is retried twice. No message, event or job record holds the key or more of the endpoint than its scheme, host and port, because a gateway can put a secret in the URL path. The check sends `GET <endpoint>/models` with the key.

### The `vscode-lm` engine (VS Code)

It runs completion jobs on the language models VS Code offers. It is registered while VS Code offers at least one model, and it is never the default engine. Choose it per role in the user setting `acadus.agents.roles`, which has user scope only, so a copy in `.vscode/settings.json` is ignored:

```json
"acadus.agents.roles": {
  "rewrite": { "engine": "vscode-lm", "model": "gpt-4o" },
  "plan": { "engine": "vscode-lm" }
}
```

The first request shows VS Code's own consent prompt for the model. The engine answers completions and structured output only. It runs no agent loop, edits no files and calls no tools. `implement` and `template-migration` jobs are refused with a message that names the engine and the role. A JSON Schema reaches the model as an instruction to answer in JSON, and Acadus validates the reply. While VS Code offers no model, a job that names the engine fails with `The agent engine "vscode-lm" is not available: no language model is available (sign in to GitHub Copilot or install an extension that provides one)`, and nothing falls back.

### Checking an engine

A check never changes a setting. In PyCharm the **Check** button of an engine row in **Settings > Tools > Acadus > Agents** runs it and shows the result, and it can check a program path that is not saved yet. In VS Code run **Acadus: Check Agent Engine...** (`acadus.agents.checkEngine`). An agent calls `acadus_agent_engines` with `check` true. The checks are listed under each engine above.

## Permission profiles

Each job has a profile and each engine turns it into its own limits.

| Profile (record value) | `claude-cli` | `codex-cli` |
|---|---|---|
| Read only (`read-only`) | Denies `Edit`, `Write`, `NotebookEdit` and `Bash` through `--disallowedTools`. The CLI's headless default adds no approval | `--sandbox read-only` |
| Edit workspace (`edit-workspace`) | `--permission-mode bypassPermissions` with `Bash` denied. The agent edits files and cannot run commands | `--sandbox workspace-write`. Writes stay in the workspace and there is no network. Commands run inside that sandbox |
| Edit and run (`edit-and-run`) | `--permission-mode bypassPermissions`, nothing denied | `--sandbox danger-full-access` |

The `openai-compatible` and `vscode-lm` engines have no tools to limit. Because `edit-and-run` is unrestricted, an `implement` job runs in a separate git worktree and Acadus never pushes or merges. Check the diff before you merge ([Implementation plans](implementation-plans.md#review-and-merge)).

## Job lifecycle

1. The caller builds a job: role, kind, prompt, optional system prompt, workspace, permissions, MCP servers, output type (text or JSON Schema), limits, required capabilities, optional model, prompt template reference.
2. The layer resolves the engine and model, and fails the job when the engine is not installed or lacks a needed capability. It also fails a job whose schema is not valid JSON.
3. The engine starts the process or request and returns a handle. A failure to start comes back as a handle whose result is `failed`.
4. The layer waits. The caller's cancellation cancels the job (status `cancelled`) and the limit's timeout cancels it (status `timed_out`).
5. For a schema job whose engine succeeded, the layer extracts one JSON value from the reply and validates it against a subset of JSON Schema. A reply that fails is `invalid_output`.
6. The layer writes the record. Nothing throws to the caller.

| Status | Meaning |
|---|---|
| `succeeded` | The job ended and the reply is valid |
| `failed` | The engine could not run the job, exited with an error, or refused it. `error` says why |
| `timed_out` | The time limit passed |
| `cancelled` | The user or the calling tool cancelled it |
| `invalid_output` | The engine succeeded but the reply was not JSON or did not match the schema |

A job that cannot start because the engine is missing carries a message of the form `The agent engine "<engine>" for the "<role>" role is not installed. Installed engines: <list>.`, `The agent engine "<engine>" is not available: <reason>. Change the engine for the "<role>" role ...` or `The agent engine "<engine>" cannot run this <role> job: it lacks <capabilities>. Choose another engine for the "<role>" role ...`. Features degrade as before when a rewrite job fails: the text is replaced without a model rewrite.

## Job records

Each job leaves `.acadus/agent-jobs/<job id>.json`, written through a temporary file so a reader never sees half a record. The folder is local and not committed. The job id is `<role>-<yyyyMMdd'T'HHmmss>-<6 hex characters>`. The record follows `acadus-agent-job/1`.

| Field | Meaning |
|---|---|
| `schema` | `acadus-agent-job/1` |
| `id`, `role`, `kind`, `engine`, `model` | Identity and what ran. `kind` is `completion` or `agentic` |
| `promptTemplateId`, `promptTemplateVersion` | The shipped prompt template, when the job used one |
| `permissionProfile` | `read-only`, `edit-workspace` or `edit-and-run` |
| `workspace` | The working directory of an agentic job |
| `mcpServers` | Names of the MCP servers the job could use |
| `status` | One of the five statuses above |
| `startedAt`, `finishedAt`, `durationMs` | Timing (ISO instants and milliseconds) |
| `inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheCreationTokens`, `costUsd`, `turns` | Usage, when the engine reported it. `inputTokens` leaves out the tokens read from and written to the prompt cache, which have their own fields |
| `changedFiles` | Paths relative to the workspace, or absent when the engine cannot tell |
| `transcript` | Where the engine kept a transcript (a file or a session id), if it kept one |
| `error` | The error text of a job that did not succeed, with the API key replaced by `***` |

A record holds no prompt text, reply, MCP server environment, key or token, because prompts can quote the manuscript. `acadus_agent_jobs` lists the records with filters and `acadus_agent_engines` lists the engines and the role table (see [MCP tools](mcp-tools.md#agent-jobs-and-engines)).

An implement job also leaves `.acadus/agent-jobs/<job id>.summary.json` (`summary`, `deviations`, `assumptions_changed`, `hard`, `revised_statement`) next to its record, so feedback proposals can be drafted later.

## Prompt templates

Prompts that ship with the IDEs are versioned templates. A template `<id>` lives at `prompts/<id>/v<N>.txt` among the plugin resources and `prompts/index.properties` names the current version of each. A released version never changes, so a record that names `rewrite.system` version 1 says exactly what the model was told. Placeholders are `{{name}}`. Values are inserted as they are and never searched again for placeholders, and a placeholder without a value is an error, so no prompt leaves with a hole in it.

| Template id | Used by |
|---|---|
| `rewrite.system` | `rewrite` jobs |
| `template-migration.reconcile` | `template-migration` jobs |
| `text-check.system` | `text-check` jobs |
| `text-wording.system` | `rewrite` jobs that suggest wording for broken claims |
| `plan` | `plan` jobs (user prompt) |
| `implement` | `implement` jobs (system prompt, see [Implementation plans](implementation-plans.md#what-the-agent-is-told)) |

All of them are at version 1.

## MCP servers given to a job

A job lists the MCP servers it may use. For an `implement` job, three switches choose them (settings `acadus.implementation.mcp.ide`, `.kb` and `.exp` in VS Code, the MCP servers row of **Settings > Tools > Acadus > Implementation** in PyCharm, all on by default):

| Server name | What it is | How it is started |
|---|---|---|
| `acadus-ide` | The IDE's Acadus tools ([MCP tools](mcp-tools.md)) | HTTP. PyCharm passes the IDE server's URL without credentials. VS Code passes its own server with the token in the job's environment, never on a command line. Left out without an error when the server is not running |
| `acadus-kb` | The project's knowledge base | `acadus-kb --kb <folder> serve mcp --read-only`, which has no tool that writes or costs money. When the installed acadus-kb lacks `--read-only`, only an engine that can deny tools by name (`claude-cli`) gets the server, with the write tools denied (`mark`, `propose`, `idea_suggest`, `idea_ground`, `idea_edit`, `idea_contribute`, `session_new`, `session_say`, `session_recap`, `result_record`, `transcript_extract`). Other engines get no knowledge base server and the result carries a warning |
| `acadus-exp` | The experiment runner for the worktree | `acadus-exp --project <worktree> serve mcp` |

## Files the IDE writes for agents

Initializing a project (**Initialize Research Project**, or `acadus_initialize_project`) and setting up a knowledge base write the conventions that let an agent work in the project. Initialize only adds what is missing and never overwrites an existing file. Connect Agents to Knowledge Base refreshes the `acadus-kb` skill.

| File | Written by | Content |
|---|---|---|
| `.claude/skills/acadus/SKILL.md` | Initialize | The skill that teaches an agent the manifest schema and the binding syntax (`\acadusvalue{id}`, `% acadus:figure id=...`) so edits keep provenance coherent. It reads "Read this before editing manifest.yaml, .tex bindings, or generated files in an Acadus-enabled research project" |
| `CLAUDE.md` section `## Acadus` | Initialize | Points the agent at the `acadus` skill. Appended once, after a blank line, when the text is not already there |
| `.claude/skills/style-<template id>/SKILL.md` and a `CLAUDE.md` section | Initialize with a venue template, and a template migration | The do's and don'ts of the venue ([LaTeX and templates](../manuscript/latex-and-templates.md)) |
| `.claude/skills/acadus-kb/SKILL.md` | Knowledge base setup, link, and Connect Agents to Knowledge Base | Tells an agent which tool answers what and how to cite claims as `[[<paper_id>#cN]]` |
| `CLAUDE.md` section `## Literature knowledge base` | Same | Points at the `acadus-kb` skill |
| `acadus-kb` MCP server at Claude Code's local scope | Same | Private to the user and this project directory, with the absolute knowledge base path, so it is never committed. Made by `acadus-kb agent install claude --scope local --name acadus-kb` |
| `.claude/skills/<id>/` | The skill registry (**Open Skill Registry** or `acadus_install_skill`) | The registry offers `latex-advice`, a third-party guide, and the skills of the Claude Code plugin: `figure-options`, `tikz-diagrams`, `slides`, `plain-writing`, `style-counts` and `citations`. Each is installed with its scripts and other files. With the [Claude Code plugin](../integrations/claude-code-plugin.md) you have these already, so a copy in the project is for people and agents without it |

For a knowledge base reached through a **server** connection the IDE registers the hosted endpoint instead: `claude mcp add --scope local --transport http acadus-kb <server>/kb/<slug>/mcp --header 'Authorization: Bearer ${ACADUS_PAT_<HOST>}'`, so the header holds a variable name and Claude Code fills in the token from its environment. For a **command** connection Connect Agents fails and names the terminal command (`acadus-kb agent install claude --docker <container>` for a container). Codex keeps its MCP servers user-wide only, so the IDE does not register the knowledge base with it. See [Knowledge base](knowledge-base.md).

In VS Code the Acadus server entry for Claude Code or Codex is written by **Acadus: Connect Agents**, which is a separate command from **Connect Agents to Knowledge Base**. See [MCP tools](mcp-tools.md#how-the-server-starts-and-how-an-agent-connects).

## Reviewing what an agent changed

Agents never apply their changes without a person's decision.

- **Implementation.** The agent works in its own worktree on branch `acadus/<plan id>`. Review the diff against the base commit, then merge with git or a pull request ([Implementation plans](implementation-plans.md#review-and-merge)).
- **Prose rewrites.** A rewrite job proposes new text. The IDE shows a review (PyCharm dialog, VS Code review editor) and nothing is written until you approve it. Agents use `acadus_apply_rewrite` and `acadus_discard_rewrite`.
- **Template migration.** The agent edits a shadow copy. The IDE shows the changed files and applies only the ones you accept. Agents use `acadus_apply_template_migration` or `acadus_discard_template_migration`.
- **Plans.** A plan is a Markdown file in git that a person edits and approves.

## Safety

- The confirmations of agent tools, brave mode and secret handling are in [MCP tools](mcp-tools.md#calling-conventions).
- In an untrusted VS Code workspace Acadus starts no programs, so no job runs.
- Every job runs with the permission profile of its role. No tool lets an agent raise a profile or lift a budget. An agent can lower the budget of a knowledge base sync or add for one run, never raise it.
- The secret store holds the AI API key and Overleaf tokens. Job records and error texts scrub the AI key, and agents never see a knowledge base access token.
