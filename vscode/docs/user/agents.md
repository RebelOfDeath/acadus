# Agents

Acadus runs an MCP server of its own inside the VS Code window, so an AI agent connected to it
(Claude Code, GitHub Copilot's agent mode, Codex) can do everything you do from the Acadus commands,
sidebar views and settings: inspect provenance, declare artifacts, regenerate stale results, review
prose rewrites, compile the manuscript, sync with Overleaf, manage references, and change settings.
VS Code has no MCP server of its own to extend, which is why Acadus brings one.

The tools all start with `acadus_` and act on the project open in the window. The server is
part of the extension, so there is nothing to install or start. It listens on `127.0.0.1` only,
speaks stateless Streamable HTTP at `/mcp`, and requires a bearer token on every request. Each
VS Code window has its own server. In a remote window (SSH, a dev container, Codespaces) the
extension runs on the remote machine, and so do the server and the agents that use it.

Initializing a project also gives agents the conventions: an `acadus` skill in
`.claude/skills/acadus/` and a section in `CLAUDE.md`, plus a style skill per venue
template ([Templates](templates.md)) and, with a knowledge base, the `acadus-kb` skill.

## Connecting an agent

1. Run **Acadus: Connect Agents** from the Command Palette, or use the **Connect agents** link of the
   **AI agents** block in the Overview. Then choose the agents. For Claude Code, Acadus writes
   the server into the local scope of this project in Claude Code's own configuration file
   (`~/.claude.json`, or `.claude.json` in `CLAUDE_CONFIG_DIR`), so the token is on no command line and
   nothing is written to a committed `.mcp.json`. The server sets `ACADUS_MCP_URL` and
   `ACADUS_MCP_TOKEN` in the integrated terminals of the window when it starts.
2. In the agent, list its MCP tools: the `acadus_*` tools should be among them. In Claude Code,
   `/mcp` shows the connected servers.
3. GitHub Copilot and the other agents of VS Code need no step: Acadus registers its server with
   VS Code, which lists it under **MCP: List Servers** (the Overview's **Show MCP servers** link
   opens that list). VS Code may ask once whether to trust the server.
4. For Codex, tick Codex in the Connect Agents picker. Acadus runs `codex mcp remove acadus` and then
   `codex mcp add acadus --url <url> --bearer-token-env-var ACADUS_MCP_TOKEN` for you, and Codex keeps
   the entry for all projects. Codex reads the token from `ACADUS_MCP_TOKEN`, so start it in an
   integrated terminal of the window or set the variable where you start it.

The port is kept for the workspace across window reloads, and the token is kept in VS Code's secret
storage, so a connected agent keeps working after a reload. Claude Code's local-scope entry holds the
token itself, since a `${VARIABLE}` reference fails when Claude Code starts outside a VS Code
terminal, so treat the entry like a password.
**Acadus: Rotate MCP Token** creates a new token; the old one answers 401 from then on, so run
**Acadus: Connect Agents** again afterwards to write the new one. The server needs VS Code 1.101 or later.

Long operations (running producers, compiling, template migration, citation checks) wait until
they finish, which can take minutes. A cancellable progress notification titled "Acadus: ..." shows
what the agent started, and cancelling the call stops the work. If your client gives up on long tool
calls, raise its tool timeout (Claude Code reads the `MCP_TOOL_TIMEOUT` environment variable, in
milliseconds).

In a workspace with several Acadus folders, each tool takes an optional `projectPath`, an absolute path of a workspace
folder or of any path inside it. With one folder it is not needed. With several and none given, the call
uses the folder that contains the file open in the active editor, and fails with an error that lists the
folders when there is none.

## What the agent can do

| Area | Tools |
|---|---|
| Overview | `acadus_status`, `acadus_list_artifacts`, `acadus_list_producers`, `acadus_explain_freshness`, `acadus_list_bindings`, `acadus_verify_values`, `acadus_list_runs`, `acadus_read_run_log` |
| Manifest | `acadus_detect_artifacts`, `acadus_declare_artifact`, `acadus_register_producer` |
| Regeneration | `acadus_regenerate`, `acadus_regenerate_all_stale`, `acadus_propagate_from_outputs`, `acadus_list_pending_rewrites`, `acadus_apply_rewrite`, `acadus_discard_rewrite` |
| Runner and targets | `acadus_targets`, `acadus_check_target` |
| Manuscript | `acadus_compile_manuscript`, `acadus_bind_figure` |
| Settings | `acadus_get_settings`, `acadus_update_setting`, `acadus_set_secret`, `acadus_check_environment` |
| Agent jobs | `acadus_agent_jobs`, `acadus_agent_engines` |
| Overleaf | `acadus_overleaf_connect`, `acadus_overleaf_pull`, `acadus_overleaf_push`, `acadus_overleaf_show_conflict`, `acadus_overleaf_resolve_conflicts` |
| References | `acadus_zotero_list_libraries`, `acadus_zotero_search`, `acadus_zotero_list_collections`, `acadus_zotero_collection_items`, `acadus_bib_add_references`, `acadus_bib_remove_reference`, `acadus_bib_status`, `acadus_bib_resolve_conflicts`, `acadus_check_citations` |
| Knowledge base | `acadus_kb_status`, `acadus_kb_create`, `acadus_kb_link`, `acadus_kb_connect_agents`, `acadus_kb_open`, `acadus_kb_plan_sync`, `acadus_kb_sync`, `acadus_kb_plan_add`, `acadus_kb_add`, `acadus_kb_pull`, `acadus_kb_contribute` |
| Ideas and results | `acadus_export_run`, `acadus_record_result`, `acadus_idea_trajectory`, `acadus_discuss_result` |
| Experiments | `acadus_experiments`, `acadus_experiment_status`, `acadus_experiment_compare`, `acadus_run_experiment`, `acadus_cancel_experiment`, `acadus_record_experiment_result` |
| Plans and implementations | `acadus_plan_idea`, `acadus_plans`, `acadus_approve_plan`, `acadus_implement_plan`, `acadus_implementation_feedback`, `acadus_review_implementation`, `acadus_mark_plan_implemented` |
| Project setup | `acadus_list_templates`, `acadus_initialize_project`, `acadus_prepare_template_migration`, `acadus_apply_template_migration`, `acadus_discard_template_migration`, `acadus_list_skills`, `acadus_install_skill` |

`acadus_status` is the entry point: it reports whether the project is initialized, what is
stale, what is broken, and suggests the next tool to call.

`acadus_update_setting` takes the plugin's key names (`latexEngine`, `agentEngine.rewrite`) and maps them to
the `acadus.*` settings. Keys that the plugin calls IDE-wide change user settings; project keys change the
workspace settings. A key the tools do not change is read-only: the paper template, the Overleaf remote and last synced commit, and the knowledge base budget, external path, connection and server address.

## Agent jobs and engines

Every model or agent call Acadus makes is a job with a role (see [Settings](settings.md#agents)). Two read-only
tools show what ran and what could run:

- `acadus_agent_jobs` lists the records in `.acadus/agent-jobs/`, newest first, with the role, engine, model,
  status (`succeeded`, `failed`, `timed_out`, `cancelled` or `invalid_output`), start and end times, duration,
  permission profile, token use and cost when the engine reported them, the changed files when known, and the
  error. It takes `role`, `status` and `limit` (1 to 200, default 20). The count of records that matched is
  `matching`, before the limit, and `unreadable` counts files that were not valid records.
- `acadus_agent_engines` lists the installed engines (`claude-cli`, `codex-cli`, `openai-compatible`, and
  `vscode-lm` while VS Code offers a language model) with what each
  can do, the default engine, and the engine and model each role runs on now. With `check` set it also runs each
  engine's own check and reports whether it is usable; `engine` limits the list and the check to one engine. The
  `claude-cli` check makes a real headless call, so leave `check` off when you only need the list.

Neither tool changes a setting or an engine. Use `acadus_update_setting` for that, which asks the user first when the
setting chooses a program to run.

The job records in `.acadus/agent-jobs/` are the same files PyCharm writes: each IDE lists the other's.
You pick the engine and model per role in the setting `acadus.agents.roles`, and the engine of every role that names none
in `acadus.agents.defaultEngine` (`claude-cli` unless you change it). Nothing switches engine on its own: an engine that is
missing fails the job with a message that names it. **Acadus: Check Agent Engine…** runs one engine's own check (the program's version and login, or a request
to the endpoint) and shows the result without changing a setting.

### VS Code language models

The `vscode-lm` engine runs completion jobs on the language models VS Code offers, such as GitHub Copilot's. It
is registered while VS Code offers at least one model, and it is never the default engine. Choose it for a role in
`acadus.agents.roles`. The setting has user scope only, so put it in your user settings; a copy in
`.vscode/settings.json` is ignored.

```json
"acadus.agents.roles": {
  "rewrite": { "engine": "vscode-lm", "model": "gpt-4o" },
  "plan": { "engine": "vscode-lm" }
}
```

`model` is a model id or family; blank uses the first model VS Code lists. The first request shows VS Code's own
consent prompt for the model. The engine answers completions and structured output only: it runs no agent loop, edits no
files and calls no tools. A job that needs more (the `implement`, `template-migration` and `citation-check` roles) is refused with
a message that names the engine and the role, so keep those roles on `claude-cli` or `codex-cli`. A JSON Schema reaches the model as an
instruction to answer in JSON, and Acadus validates the reply. While VS Code offers no language model, a job that names the engine fails with "The agent engine "vscode-lm" is
not available: no language model is available (sign in to GitHub Copilot or install an extension that provides one)",
and nothing falls back to another engine. The job record says `engine: vscode-lm`.

## The literature knowledge base

A project's [knowledge base](knowledge-base.md) has its own MCP server, `acadus-kb`, which
`acadus_kb_connect_agents` registers with Claude Code for that project only. Its tools (`search`,
`get`, `neighbors`, `challenges`, `contradictions`, `timeline`, `queue`, `sql`, `mark`, `propose`)
answer questions about the papers; the `acadus_kb_*` tools here do what needs the editor: setting the
knowledge base up, showing a paper or the Review page to you in its editor tab, syncing or
adding papers, and working with shared knowledge bases. Syncing and adding spend money on model
calls, so they ask you first unless brave mode is on, run under the budget from the settings
(`acadus.knowledgeBase.budgetUsd`),
and an agent can lower that budget for a run but never raise it. Call `acadus_kb_plan_sync` or
`acadus_kb_plan_add` first for the estimate.

When the project's personal knowledge base subscribes to shared ones on an org server
([Knowledge base](knowledge-base.md#subscribing-to-shared-knowledge-bases)):

- `acadus_kb_status` reports the `connection` (`folder`, `command`, or `server`), the `upstreams`
  with their last pull and whether each is stale, and the `server` (its address, whether a token
  is stored, whether the server refused it, the account). It never includes the token.
- `acadus_kb_pull` runs `acadus-kb pull` for one subscription or all of them. It costs nothing, asks
  you first (it reaches the network), and passes the stored token to that one process through its
  environment. A subscription the server refused comes back as `stale` and stays readable.
- `acadus_kb_contribute` runs `acadus-kb contribute paper|concept <id> --to <subscription>`, which
  files the record for review by the shared knowledge base's maintainers. It asks you first. When
  the installed acadus-kb has no `contribute` command, the result has `supported: false` and says
  so, and nothing is sent. Personal reading state and notes are left out unless `teamNotes` is set
  for a paper.
- `acadus_kb_open` takes a `subscription` name to show a subscribed knowledge base's hosted page
  in its own tab.

Agents never see the access token, and the tools cannot set the connection or the server: those
are yours, in the settings and in **Acadus: Sign In to Knowledge Base Server…**.

## Ideas and results

When the project's knowledge base has the `ideation` extension ([Ideas and results](ideation.md)):

- `acadus_export_run(runId, format)` writes `.acadus/exports/<run id>.json` for a finished, failed, or
  cancelled run, in the `acadus-run/2` format (`format: "acadus-run/1"` for an acadus-kb that does not
  read `/2` yet), and returns its path, size, commit, artifacts, and the idea versions the
  run record carries (the producer's `tests` as the manifest had them when the run started). `runId` comes from `acadus_list_runs`. A run from before runs kept a
  fingerprint, one that is still running, or one with a path outside the project, is refused with the reason.
- `acadus_record_result(runId, outcome, statement, tests)` exports the run and runs
  `acadus-kb ideation result add` on the project's knowledge base. `outcome` is `supports`,
  `contradicts`, `mixed`, or `inconclusive`, and `tests` is `<idea id>@<version>` or `acadus-kb:<kb id>/<idea id>@<version>` (leave it empty when
  the run's record names exactly one). It asks you first, naming the idea version and saying a status proposal will follow, since it writes into the knowledge base, and
  returns the result id and acadus-kb's answer, including the status proposal it filed. It works
  with a knowledge base in a local folder. For a command or server connection, or an acadus-kb
  without `ideation`, `supported` is `false` and the message says why. The agent should ask you for
  the outcome and the statement, and never changes an idea's status: acadus-kb only proposes it.

## Experiments

With the acadus-exp runner ([Experiments](experiments.md)):

- `acadus_experiments()` lists the experiments with their state and the counts of planned, finished, running,
  pending, failed, cancelled, and lost runs. An invalid file is listed with `valid: false` and its problems.
- `acadus_experiment_status(experimentId)` returns the state, whether the driver is alive, why the last invocation
  stopped, and each planned run with its configuration, seed, run id, state, and on a Slurm target the job id and the
  scheduler state and detail.
- `acadus_experiment_compare(experimentId)` returns, for each configuration and metric, the mean, the standard
  deviation (`null` for one run), the minimum, the maximum, `n`, and the run counts. `hasValues` is `false` when no
  finished run produced a number.
- `acadus_run_experiment(experimentId, target, rerun)` starts the experiment in a background driver and returns the
  first state; poll `acadus_experiment_status`. It runs project code, so it asks you first and shows the plan (how
  many runs will start).
- `acadus_cancel_experiment(experimentId)` cancels it.
- `acadus_record_experiment_result(experimentId, outcome, statement, tests)` records the experiment as one result
  citing every finished run, as `acadus_record_result` does for one run: it asks you first, naming the idea version and
  the number of runs, and needs a knowledge base in a local folder with `ideation`. For an acadus-kb that does not read
  the bundle or `acadus-run/2`, `experimentIncluded` is `false` and `attempts` lists what was tried. The agent should
  ask you for the outcome and the statement. Its answer, like that of `acadus_record_result`, says in `next` how to continue
  with `acadus_discuss_result`.
- `acadus_idea_trajectory(ideaId, kinds, version, limit, open)` returns the timeline of an idea, joining acadus-kb with the
  project's plans, implementation records, experiments, and runs (see [Ideas and results](ideation.md#the-idea-trajectory)).
  It only reads.
- `acadus_discuss_result(resultId, send, session)` starts an ideation session about a result and opens it. Starting costs
  nothing. Sending the result as the first turn calls a model, so it asks you again, with the estimate, and only sends on a yes.

## Runners and targets

`acadus_regenerate` and `acadus_regenerate_all_stale` run producers through the runner in the project's
settings, acadus-exp by default (see [Running producers](running.md)), and each run in the report says which
`runner` ran it, its `runId`, its `state`, and a `failureCode` when it did not start (`acadus-exp-missing`,
`unknown-target`, `not-supported`, and the codes acadus-exp reports). With acadus-exp, `acadus_regenerate`
takes an optional `target` and `params` (parameter name to value), and `acadus_regenerate_all_stale` takes a
`target`; with the built-in runner passing either is an error and nothing runs. A producer that runs a
command (manifest version 2) only runs with acadus-exp. A run on a remote target can take long, and the call
waits for it. When acadus-exp is the runner and missing, the report says so; no tool switches the runner.

`acadus_targets` lists the targets with the host, scheduler, and environment kinds, whether each is valid,
and the default. `acadus_check_target` runs acadus-exp's checks of one target and returns each as `ok`,
`warning`, or `failed`; it may connect to the target's host, so Acadus asks first. `acadus_list_producers`
shows each producer's `runKind`, default `target`, and parameter names.

## Plans and implementations

[Implementation](implementation.md) describes the flow. The tools:

- `acadus_plan_idea(ideaId)` drafts `.acadus/plans/<plan id>.md` for an idea with a `plan` job (it uses the plan role's model, so it costs money) and returns the plan.
- `acadus_plans(status)` lists plans with their idea version, status, smoke configuration, and acceptance criteria.
- `acadus_approve_plan(planId)` approves a draft. It asks you first, unless brave mode is on.
- `acadus_implement_plan(planId, commitPlan)` creates the branch `acadus/<plan id>` in a worktree, writes the implementation record, runs the `implement` job, checks the definition of done, and returns the record's state and checks with the agent's summary. It asks you first, unless brave mode is on. Nothing is pushed or merged.
- `acadus_implementation_feedback(planId, confirm)` drafts proposals from the summary. Without `confirm: true` it files nothing and returns the drafts, so show them to the user. With it, Acadus asks first unless brave mode is on, and the proposals go to acadus-kb for a person to accept or drop.
- `acadus_review_implementation(planId)` returns the branch, base and tip commits, whether it is merged, the commits, and the changed files. Read only.
- `acadus_mark_plan_implemented(planId, force)` sets a plan to `implemented` once its branch is merged.

An agent that runs inside the implement job gets the extension's Acadus tools only when the setting `acadus.implementation.mcp.ide` allows it and the server is running. Do not call `acadus_implement_plan` from inside an implement job.

## Reviews become separate calls

Wherever the extension would open a review editor or a form, the tools split the step in two, so the agent (or
you, through the agent) makes the decision explicitly:

- **Prose rewrites.** Regenerating returns proposed rewrites with ids. Nothing is written until
  `acadus_apply_rewrite` (optionally with the agent's own edited text) or `acadus_discard_rewrite`.
  A rewrite whose passage changed in the meantime is skipped, with the reason. Rewrites proposed through the tools
  stay in the tool session and do not appear in the review editor.
- **Overleaf conflicts.** Pull and push report conflicting files.
  `acadus_overleaf_show_conflict` shows both sides; `acadus_overleaf_resolve_conflicts` keeps the
  local file, takes Overleaf's, deletes it, or writes merged content. A push with unresolved
  conflicts pushes nothing.
- **Template migration.** `acadus_prepare_template_migration` reconciles a shadow copy and lists
  each changed file with its current and proposed path, so the agent can diff them. Apply accepts
  all content changes, or a chosen subset; discard leaves the manuscript untouched.
- **Bibliography conflicts.** `acadus_bib_status` lists tracked entries edited or deleted outside
  Acadus; `acadus_bib_resolve_conflicts` settles them.

Pending rewrites, conflicts and migrations live in memory and are lost when the window reloads
(the extension host restarts). Regenerating, pulling or preparing again recreates them.

## Safety

- **Access.** The server answers only on `127.0.0.1`, only with the bearer token, and refuses any request that carries an
  `Origin` header (a web page cannot reach it) or a `Host` other than the machine's own. The token is a random value kept in VS Code's
  secret storage. Jobs that Acadus starts itself, such as an implement job, get the token through the child process's environment, never
  in a command line.
- **Confirmation.** Tools that run code, spend money, write into the knowledge base or publish outside the project
  ask you in a modal first: regenerating producers, checking a target, pushing to Overleaf, running an experiment,
  preparing a template migration (it runs Claude Code), approving or implementing a plan, filing proposals,
  recording a result, starting or sending an ideation session, and creating, linking, connecting, pulling,
  contributing, syncing or adding in the knowledge base. `acadus_update_setting` asks when the setting chooses a
  program to run: the paths of the Claude CLI, Codex, the citation check, the ARS checkout and acadus-kb, the
  default engine, and the engine of each role. Declining fails the call with "The user declined: ...". If the client gives up while the modal is
  open, a later Allow does not run the action. The prompt is skipped when brave mode is on. Brave mode is the setting `acadus.mcp.braveMode`, which is off by
  default and counts only in your user settings (a value in `.vscode/settings.json` is ignored, so a repository cannot switch it on).
- **Secrets.** `acadus_set_secret` stores the AI API key and Overleaf tokens in VS Code's secret
  storage. No tool returns them; `acadus_get_settings` only says whether each one is set.
- **Paths.** File arguments are resolved inside the project, except the folder that `acadus_kb_link` points at,
  and Overleaf conflict resolutions inside the sync root; anything else that would escape the project is refused.

## Not exposed

- Settings with no effect or that are UI bookkeeping (onboarding flags, dismissed hints).
- SyncTeX navigation and the PDF viewer, which only make sense on screen.
- `args`, `env` and `cwd` of a producer: edit `.acadus/manifest.yaml` directly
  (see [Manifest](manifest.md)). Likewise, AI options beyond the settings
  live in `.acadus/acadus.conf` (see [AI rewrites](ai-rewrites.md)).

## Differences from PyCharm

- Acadus runs its own MCP server in the extension host (stateless Streamable HTTP on `127.0.0.1`, bearer token, one per window). PyCharm adds the tools to the IDE's built-in server, which has its own settings page and **brave mode** switch. There is no MCP Server plugin to enable.
- **Acadus: Connect Agents** registers the server with Claude Code and **Acadus: Rotate MCP Token** replaces the token. Copilot and the other agents of VS Code find the server through VS Code, with no step. PyCharm writes client configuration from the IDE's own settings page.
- The tool names, inputs, and descriptions are the same 76 as in PyCharm.
- Brave mode is the Acadus user setting `acadus.mcp.braveMode`. The prompts are Acadus's own modals.
- Calls that take a project use an optional `projectPath` when several Acadus folders are open. PyCharm takes the project from the client.
- `acadus_set_secret` answers "Stored <name> in VS Code's secret storage."
- The `acadus-ide` server given to an implement job is the extension's own, with its token in the job's environment.
- New: the `vscode-lm` engine runs completion jobs on VS Code's language models (Copilot, for example), chosen per role and never the default.
- New: in an untrusted workspace Acadus starts no programs, so jobs and tools that run programs fail until you trust the workspace.

See also: [Settings](settings.md), [Concepts](concepts.md), and acadus-kb's own
[MCP server](https://didactic-adventure-wn74pkr.pages.github.io/mcp.html) and
[agents](https://didactic-adventure-wn74pkr.pages.github.io/agents.html) pages.
