# Implementation

An idea in the knowledge base can become code on a branch. A person gets a plan, approves it, an agent builds it in its own git worktree, Acadus checks a definition of done, what the work taught goes back to the idea as proposals, and the person reviews the diff and merges. Nothing is pushed or merged for you.

The steps, in order:

1. [Plan from idea](#plans): a `plan` job drafts `.acadus/plans/<id>.md`.
2. [Approve the plan](#approving). Only an approved plan can be implemented.
3. [Implement the plan](#implementing): a branch, a worktree, and an `implement` job.
4. [The definition of done](#the-definition-of-done): three checks, run by Acadus in the worktree.
5. [Feedback into ideation](#feedback-into-ideation): proposals you confirm one by one.
6. [Review and merge](#review-and-merge).

All of it works through the [agent job layer](agents.md#agent-jobs-and-engines), so the engine and model of the `plan` and `implement` roles are the ones in the setting `acadus.agents.roles` (and `acadus.agents.defaultEngine` for a role that names none).

The commands are in the Command Palette as **Acadus: Plan from Idea…**, **Approve Plan…**, **Implement Plan…**, **Review Implementation…**, and **Mark Plan Implemented…**. They appear when the folder has an `.acadus/` directory. The same commands are in the Overview's **...** menu under **Acadus > Implementation**.
<!-- verify: E6 -->

## Requirements

- The project is a git repository with at least one commit, and an Acadus project (it has `.acadus/`). In a remote window the repository, the worktree, and the agent are all on the remote machine.
- A knowledge base with the `ideation` extension, reached as a local folder or through a command ([Knowledge base](knowledge-base.md)). A server connection cannot be read by acadus-kb from here.
- An engine for the `implement` role that runs agentic jobs with a workspace: `claude-cli` or `codex-cli`. The `openai-compatible` and `vscode-lm` engines run completions only, so they can plan and cannot implement.
- For the smoke run: acadus-exp, or the built-in runner, as chosen in [Settings](settings.md) (`acadus.runner.kind`).
- A trusted workspace. In an untrusted one Acadus starts no programs, so no job and no git command runs.

## Plans

**Acadus: Plan from Idea…** lists the knowledge base's ideas in a quick pick (each with its type, status, and version) and plans the one you pick. In the knowledge base tab, the **Plan from idea** button plans the idea on screen. An agent connected to the extension's MCP server can call `acadus_plan_idea`.

Acadus reads the idea with `acadus-kb ideation show` and `ideation trajectory`, summarizes the manifest and counts the project's files by language, and submits a `plan` job (a completion, read only, with a JSON Schema for the answer) with the prompt template `plan/v1`. The reply is rendered to `.acadus/plans/<plan id>.md` and opened in the editor, and a notification says "Drafted plan <id> for <idea@n>. Edit it, then approve it." The plan is a project file, in git.
<!-- verify: E6 -->

````markdown
---
id: plan-trust-probe-m4n8r1
idea: idea-trust-calibration-probe-k3x9q2@2
kb: kb-0123456789abcdefghjkmnpqrs
status: draft
created_at: 2026-10-31T09:00:00Z
approved_at: null
approved_by: null
---

# Trust probe

## Brief
...
## Approach
...
## Acceptance criteria

- Producer `probe` is declared in `.acadus/manifest.yaml` with `tests: idea-trust-calibration-probe-k3x9q2@2`.
- The smoke run of `probe` (configuration below) finishes successfully through the selected runner.
- The probe writes out/m.json

Smoke configuration:

```yaml smoke
producer: probe
params:
  n: "5"
```

## Out of scope
- The manuscript
````

| Field | Meaning |
|---|---|
| `id` | `plan-<slug>-<6 characters>` |
| `idea` | The idea version the plan implements, `<idea id>@<version>`; `kb` is the knowledge base's id when known |
| `status` | `draft`, `approved`, `implemented`, or `abandoned` |
| `approved_at`, `approved_by` | Set by approval |

The first two acceptance criteria are written by Acadus, so every plan names the producer to add or change with `tests: idea@version`, and a smoke configuration. The smoke block is a `producer` (its manifest id), an optional `target`, and `params`. It is what the check runs, so keep it small. Edit the plan freely before approving it; Acadus reads it back as you left it (a file with CRLF line endings, or bullets written as `* item`, still reads).

A CodeLens line on the first line of a plan file shows its state and the next steps. A draft reads "Draft plan for <idea@n>. Edit it, then approve it." followed by **Approve plan** and **Idea trajectory**. An approved plan reads "Approved plan for <idea@n>." followed by **Implement plan**, **Review the diff**, **Mark plan implemented**, and **Idea trajectory**. An implemented or abandoned plan shows its status and **Idea trajectory**. An implementation record in `.acadus/implementations/` gets a line "Implementation of plan <plan> for <idea>@<version> (<state>)." with **Idea trajectory**.
<!-- verify: E6 -->

## Approving

The CodeLens above a draft plan has **Approve plan**, **Acadus: Approve Plan…** does the same from the Command Palette (with the plan file open it takes that file; with one draft plan it goes straight to the question; with several it shows a quick pick), and `acadus_approve_plan` does the same for an agent. Each asks first, in a modal ("Approve plan <id> for <idea@n>, as <user name>? An agent will build exactly what it says."), since approval is your decision; for an agent the prompt is skipped only when the brave-mode setting is on (see [Agents](agents.md#safety)). Approval records who and when in the frontmatter. The name is your operating system user name.
<!-- verify: E6 -->

## Implementing

**Acadus: Implement Plan…** (or the CodeLens above an approved plan), or `acadus_implement_plan`, first shows a modal with the branch, the worktree path, and the limits ("Start an agent on plan <id>? ... The agent works only in the worktree, never pushes or merges, and you review the diff afterwards."). Then:

1. The plan file must be committed as it is on disk, because the worktree comes from a commit. If it is not, the confirmation says that Acadus will commit it first (`acadus_implement_plan` takes `commitPlan` for the same). Other uncommitted changes in the project are not an error: the branch starts from the last commit, and Acadus warns that the agent will not see them.
2. It creates the branch `acadus/<plan id>` in a new worktree at `<worktree folder>/<plan id>`. The worktree folder is outside the project; the default is `<project parent>/.acadus-worktrees/<project>/`, created when missing. An existing branch or folder stops the start with the reason.
3. It writes the [implementation record](#the-record) with state `running` on the branch and commits it.
4. It submits an `implement` job: agentic, `edit-and-run`, workspace the worktree, the system prompt `implement/v1`, and the time and cost limits from settings. The job may use the MCP servers you allowed in settings: the extension's Acadus tools, acadus-kb, and `acadus-exp --project <worktree> serve mcp`. acadus-kb is started as `acadus-kb --kb <folder> serve mcp --read-only`, which offers no tool that writes or costs money, so every engine may have it and no tool is denied. Acadus finds out whether the installed acadus-kb has the flag by reading `acadus-kb serve --help` once. An older acadus-kb has no such mode, and Acadus then gives the server only to an engine that can deny tools by name (`claude-cli`), with the write tools denied; for another engine, such as `codex-cli`, which refuses a job with denied tools, the server is left out and the result carries a warning that says so (the plan already holds the idea).
5. When it ends, Acadus checks the definition of done and finalizes the record. A progress notification with a **Cancel** button shows while it runs; cancelling cancels the job and marks the record `abandoned`.

The Acadus tools reach the agent as an HTTP MCP server named `acadus-ide`, the extension's own server, with its token in the job's environment and never in a command line or a config file. When the extension's MCP server is not running the entry is left out without an error. See [Agents](agents.md#connecting-an-agent).
<!-- verify: E6 -->
<!-- verify: E7 -->

When the job ends, a notification gives the outcome: "Implementation <id> is done: all checks passed on branch <branch>.", a warning that names each failed check, or "Implementation <id> was cancelled and marked abandoned. The worktree is at <path>." It offers **Review the diff** unless the implementation was abandoned.
<!-- verify: E6 -->

### What the agent is told

The system prompt `implement/v1` sets these rules: work only in the worktree; commit in small steps with clear messages and no AI attribution of any kind; never push, merge, or create other branches; never touch `.acadus/runs/`, `.acadus/implementations/`, or the manuscript; declare every added or changed producer in the manifest with `tests: idea@version`; run the smoke configuration through acadus-exp; leave the work committed; and end with one JSON summary: what was built, deviations from the plan, assumptions that changed, what was hard, and a revised idea statement when the work calls for one.

Acadus commits changes the agent left uncommitted before the checks, with the message "Commit the remaining changes of implementation <id>".

## The record

`.acadus/implementations/<id>.json` follows `acadus-implementation/1`, which acadus-exp owns ([Implementation records](https://github.com/JetBrains-Research/acadus-exp/blob/main/docs/implementations.md)). The file name is the `id` (`impl-<slug>-<6 characters>`). Acadus writes it at the start (`state: running`, `head_commit: null`, `ended_at: null`) and commits it on the branch. At the end it sets:

| Field | Value |
|---|---|
| `head_commit` | The full id of the last commit of the work, before the record's own commit |
| `producers` | The producer ids added or changed in the manifest, compared with the base commit |
| `checks` | `{check, status, message}` for the three checks |
| `suggestions` | The ids of proposals filed from the summary |
| `state` | `done` when every check passed, `failed` otherwise, `abandoned` after a cancel |
| `ended_at` | When it ended |

and commits the record again. Commit ids are always full. Records written by the extension and by PyCharm are the same files, and each reads the other's. acadus-exp uses the `done` records to tell a run's export which implementation stands behind its producer.

## The definition of done

Acadus checks these in the worktree after the job ends:

| Check | Passes when |
|---|---|
| `manifest-valid` | The manifest parses with no problems |
| `producer-declares-tests` | At least one added or changed producer declares `tests` for the plan's idea and version |
| `smoke-run` | The plan's smoke configuration runs through the selected runner on the default target (or the plan's target) and succeeds. The message holds the run id |

How the smoke run goes follows the runner setting. With acadus-exp, the run starts in the worktree with the plan's target (or the producer's, or acadus-exp's default) and parameters, and the check's message is the run id. The built-in runner takes no parameters or seed and runs Python scripts only, so a plan whose smoke configuration needs either fails the check with that reason; select acadus-exp, or change the plan. The built-in smoke run executes the script in the worktree with `ACADUS_PROJECT_ROOT` pointing there and keeps no fingerprinted record of its own; the message names the record a script wrote with `acadus_exp.artifact`, if any. A missing acadus-exp fails the check and says so. Nothing switches runner for you.

A job that failed, timed out, or could not start leaves `smoke-run` as `skipped`, and so does an invalid manifest. A smoke producer that is not in the manifest fails the check. The state is `done` only when the job ended and all three passed. A summary the agent could not produce as JSON does not fail good work; it only means there is nothing to draft feedback from.

## Feedback into ideation

When the job returns a summary, Acadus drafts proposals for the idea and shows them in a form:

- a revised statement becomes one `ideation-edit`, with the changed assumptions and deviations as its rationale;
- without a revised statement, each changed assumption becomes an `ideation-suggest` of type `assumption`;
- in both cases each thing that was hard becomes an `ideation-suggest` of type `question`.

You can edit or drop each one: a checkbox, and editable title, statement, and reason fields. Only **File selected** sends anything. Acadus files them with the acadus-kb CLI, `ideation suggest` and `ideation propose-edit`, which only file proposals. They are proposals: an author accepts or drops each in acadus-kb. The ids go into the record's `suggestions` and the record is committed again.
<!-- verify: E6 -->

An agent calls `acadus_implementation_feedback`. Without `confirm: true` it returns the drafts and files nothing. With it, Acadus still asks you first, in a modal, unless brave mode is on.
<!-- verify: E7 -->

## Review and merge

**Acadus: Review Implementation…** (or the **Review the diff** button on the result notification or the CodeLens) opens the branch against `base_commit` as one diff per changed file, with the base on the left. The record file itself is left out. `acadus_review_implementation` returns the commits and changed files. Merge the branch with git or a pull request; Acadus never merges.
<!-- verify: E6 -->
<!-- verify: E7 -->

When the branch is merged into the current branch, Acadus offers **Mark plan implemented** in a notification, which sets the plan's status to `implemented`. Acadus notices the merge by watching the repository. The command **Acadus: Mark Plan Implemented…** and the plan's CodeLens do the same, and ask for confirmation when the branch is not merged. `acadus_mark_plan_implemented` refuses until a merge is detected unless `force` is set.
<!-- verify: E6 -->

## Settings

See [Settings](settings.md#implementation): the worktree folder, the time and cost limits, and which MCP servers the agent gets. The keys are `acadus.implementation.worktreeRoot` (machine-overridable; a relative path is read from the project folder, so a folder inside the project is refused), `acadus.implementation.timeoutMinutes` (1 to 1440, default 60), `acadus.implementation.maxCostUsd` (default 10, passed to engines that can enforce a cost cap), and the three switches `acadus.implementation.mcp.ide`, `acadus.implementation.mcp.kb`, and `acadus.implementation.mcp.exp` (all on by default).

## Agent tools

`acadus_plan_idea`, `acadus_plans`, `acadus_approve_plan`, `acadus_implement_plan`, `acadus_implementation_feedback`, `acadus_review_implementation`, and `acadus_mark_plan_implemented`. See [Agents](agents.md#plans-and-implementations).
<!-- verify: E7 -->

## When something goes wrong

| Symptom | Reason and fix |
|---|---|
| "The project is not a git repository" or "The project has no commits yet" | An implementation needs a branch to start from. Run `git init` and make a first commit |
| "The plan file is not committed" | The worktree comes from a commit. Let Acadus commit it, or commit it yourself |
| "The branch ... already exists" | The plan was started before. Review or delete the branch and its worktree (`git worktree remove`), then start again |
| "The worktree folder ... is inside the project" | Choose a folder outside the project in `acadus.implementation.worktreeRoot` |
| The job ends as "engine not available" | The engine for the `implement` role cannot start. Fix it in the Acadus agent settings (`acadus.agents.roles`); nothing switches engine for you |
| The job fails because the engine lacks a capability | `implement` needs `claude-cli` or `codex-cli`. The `openai-compatible` and `vscode-lm` engines run completions only |
| `smoke-run` failed | The message names the run id (and the reason). Open the run in the Runs view or the worktree's `.acadus/runs/` |
| `producer-declares-tests` failed | No added or changed producer has `tests: idea@version` for the plan's idea version. Edit the manifest on the branch and commit |
| Nothing starts and the log says the workspace is not trusted | Trust the workspace. Acadus starts no programs in an untrusted workspace |

## Differences from PyCharm

- The banners above a plan and an implementation record are CodeLens lines on the first line, since VS Code has no editor banner. Their texts are the same.
- The commands are in the Command Palette and in the Overview's **...** menu, not in a Tools menu. Choosers are quick picks, confirmations are modals, and the progress of an implementation is a notification with a **Cancel** button.
- The feedback dialog is a form in a webview, with the same fields and the **File selected** button.
- The extension's Acadus tools reach the agent as the MCP server `acadus-ide`, the extension's own HTTP server, with its token in the job's environment. PyCharm passes the IDE's own server without credentials.
- A relative worktree folder is read from the project folder. PyCharm reads it from the working directory of the IDE process, which nobody controls.
- Plans, records, and feedback summaries are written atomically, so another tool never reads a half-written file. The bytes are the same as PyCharm's.
- The PyCharm page says every changed assumption becomes a suggestion of type `assumption`, and that leftover work is committed "in a commit named after the implementation". Both implementations follow the rules written above: assumptions become suggestions only when the agent gave no revised statement, and the commit has the message shown.
- Settings are VS Code settings (`acadus.implementation.*`), and messages name them. The worktree folder is machine-overridable; the limits and the three MCP switches are user settings.
- New: the `vscode-lm` engine can draft plans through VS Code's language models (for example Copilot) when you choose it for the `plan` role. It cannot implement.
