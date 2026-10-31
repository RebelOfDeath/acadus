# Agents

Acadus adds its actions to the MCP server built into the IDE, so an AI agent connected to the
IDE (Claude Code, for example) can do everything you do from the Acadus menus, tool window and
settings: inspect provenance, declare artifacts, regenerate stale results, review prose rewrites,
compile the manuscript, sync with Overleaf, manage references, and change settings.

There is no separate server to run. The tools appear next to the IDE's own MCP tools, all
prefixed `acadus_`, and act on the project open in the IDE.

Initializing a project also gives agents the conventions: an `acadus` skill in
`.claude/skills/acadus/` and a section in `CLAUDE.md`, plus a style skill per venue
template ([Templates](templates.md)) and, with a knowledge base, the `acadus-kb` skill.

## Connecting an agent

1. Make sure the bundled **MCP Server** plugin is enabled (Settings > Plugins). Acadus registers
   its tools only when it is.
2. Enable the server in **Settings > Tools > MCP Server**. The same page can write the client
   configuration for Claude Code and other agents.
3. In the agent, list its MCP tools: the `acadus_*` tools should be among them. In Claude Code,
   `/mcp` shows the connected servers.

Long operations (running producers, compiling, template migration, citation checks) wait until
they finish, which can take minutes. If your client gives up on long tool calls, raise its tool
timeout (Claude Code reads the `MCP_TOOL_TIMEOUT` environment variable, in milliseconds).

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
| Ideas and results | `acadus_export_run`, `acadus_record_result` |
| Project setup | `acadus_list_templates`, `acadus_initialize_project`, `acadus_prepare_template_migration`, `acadus_apply_template_migration`, `acadus_discard_template_migration`, `acadus_list_skills`, `acadus_install_skill` |

`acadus_status` is the entry point: it reports whether the project is initialized, what is
stale, what is broken, and suggests the next tool to call.

## Agent jobs and engines

Every model or agent call Acadus makes is a job with a role (see [Settings](settings.md#agents)). Two read-only
tools show what ran and what could run:

- `acadus_agent_jobs` lists the records in `.acadus/agent-jobs/`, newest first, with the role, engine, model,
  status (`succeeded`, `failed`, `timed_out`, `cancelled` or `invalid_output`), start and end times, duration,
  permission profile, token use and cost when the engine reported them, the changed files when known, and the
  error. It takes `role`, `status` and `limit` (1 to 200, default 20). The count of records that matched is
  `matching`, before the limit, and `unreadable` counts files that were not valid records.
- `acadus_agent_engines` lists the installed engines (`claude-cli`, `codex-cli`, `openai-compatible`) with what each
  can do, the default engine, and the engine and model each role runs on now. With `check` set it also runs each
  engine's own check and reports whether it is usable; `engine` limits the list and the check to one engine. The
  `claude-cli` check makes a real headless call, so leave `check` off when you only need the list.

Neither tool changes a setting or an engine. Use `acadus_update_setting` for that, which asks the user first when the
setting chooses a program to run.

## The literature knowledge base

A project's [knowledge base](knowledge-base.md) has its own MCP server, `acadus-kb`, which
`acadus_kb_connect_agents` registers with Claude Code for that project only. Its tools (`search`,
`get`, `neighbors`, `challenges`, `contradictions`, `timeline`, `queue`, `sql`, `mark`, `propose`)
answer questions about the papers; the `acadus_kb_*` tools here do what needs the IDE: setting the
knowledge base up, showing a paper or the Review page to you in its editor tab, syncing or
adding papers, and working with shared knowledge bases. Syncing and adding spend money on model
calls, so they ask you first unless MCP brave mode is on, run under the budget from the settings,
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
are yours, in Settings.

The IDE's MCP server serves every open project, and each call acts on one of them: the server
takes it from the client's project path, and asks when several projects are open and the client
named none. So `acadus_kb_*` calls always reach the knowledge base of the project they name.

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
`warning`, or `failed`; it may connect to the target's host, so the IDE asks first. `acadus_list_producers`
shows each producer's `runKind`, default `target`, and parameter names.

## Plans and implementations

[Implementation](implementation.md) describes the flow. The tools:

- `acadus_plan_idea(ideaId)` drafts `.acadus/plans/<plan id>.md` for an idea with a `plan` job (it uses the plan role's model, so it costs money) and returns the plan.
- `acadus_plans(status)` lists plans with their idea version, status, smoke configuration, and acceptance criteria.
- `acadus_approve_plan(planId)` approves a draft. It asks you first, unless MCP brave mode is on.
- `acadus_implement_plan(planId, commitPlan)` creates the branch `acadus/<plan id>` in a worktree, writes the implementation record, runs the `implement` job, checks the definition of done, and returns the record's state and checks with the agent's summary. It asks you first, unless brave mode is on. Nothing is pushed or merged.
- `acadus_implementation_feedback(planId, confirm)` drafts proposals from the summary. Without `confirm: true` it files nothing and returns the drafts, so show them to the user. With it, the IDE asks first unless brave mode is on, and the proposals go to acadus-kb for a person to accept or drop.
- `acadus_review_implementation(planId)` returns the branch, base and tip commits, whether it is merged, the commits, and the changed files. Read only.
- `acadus_mark_plan_implemented(planId, force)` sets a plan to `implemented` once its branch is merged.

An agent that runs inside the implement job gets the IDE's Acadus tools only when **Settings > Tools > Acadus > Implementation** allows it. Do not call `acadus_implement_plan` from inside an implement job.

## Reviews become separate calls

Wherever the IDE would open a review dialog, the tools split the step in two, so the agent (or
you, through the agent) makes the decision explicitly:

- **Prose rewrites.** Regenerating returns proposed rewrites with ids. Nothing is written until
  `acadus_apply_rewrite` (optionally with the agent's own edited text) or `acadus_discard_rewrite`.
  A rewrite whose passage changed in the meantime is skipped, with the reason.
- **Overleaf conflicts.** Pull and push report conflicting files.
  `acadus_overleaf_show_conflict` shows both sides; `acadus_overleaf_resolve_conflicts` keeps the
  local file, takes Overleaf's, deletes it, or writes merged content. A push with unresolved
  conflicts pushes nothing.
- **Template migration.** `acadus_prepare_template_migration` reconciles a shadow copy and lists
  each changed file with its current and proposed path, so the agent can diff them. Apply accepts
  all content changes, or a chosen subset; discard leaves the manuscript untouched.
- **Bibliography conflicts.** `acadus_bib_status` lists tracked entries edited or deleted outside
  Acadus; `acadus_bib_resolve_conflicts` settles them.

Pending rewrites, conflicts and migrations live in memory and are lost when the IDE restarts.
Regenerating, pulling or preparing again recreates them.

## Safety

- **Confirmation.** Tools that run code or publish outside the project ask you in the IDE first:
  regenerating producers, pushing to Overleaf, preparing a template migration (it runs Claude
  Code), and changing the settings that choose which program Acadus runs (the Claude CLI paths
  and the ARS checkout). This is the MCP Server plugin's own prompt, so its **brave mode** setting
  skips it, as it does for the IDE's terminal tool.
- **Secrets.** `acadus_set_secret` stores the AI API key and Overleaf tokens in the IDE password
  safe. No tool returns them; `acadus_get_settings` only says whether each one is set.
- **Paths.** File arguments are resolved inside the project, and Overleaf conflict resolutions
  inside the sync root; anything that would escape them is refused.

## Not exposed

- Settings with no effect or that are UI bookkeeping (onboarding flags, dismissed hints).
- SyncTeX navigation and the PDF viewer, which only make sense on screen.
- `args`, `env` and `cwd` of a producer: edit `.acadus/manifest.yaml` directly
  (see [Manifest](manifest.md)). Likewise, AI options beyond the settings
  live in `.acadus/acadus.conf` (see [AI rewrites](ai-rewrites.md)).

See also: [Settings](settings.md), [Concepts](concepts.md), and acadus-kb's own
[MCP server](https://didactic-adventure-wn74pkr.pages.github.io/mcp.html) and
[agents](https://didactic-adventure-wn74pkr.pages.github.io/agents.html) pages.
