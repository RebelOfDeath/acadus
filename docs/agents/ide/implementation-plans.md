---
title: Implementation plans
order: 290
description: How PyCharm and VS Code turn a knowledge base idea into a plan, run an agent on its own git branch, check a definition of done, and send what the work taught back to the idea.
section: IDE plugins
---

An idea in the knowledge base can become code on a branch. A person gets a plan, approves it, an agent builds it in its own git worktree, Acadus checks a definition of done, what the work taught goes back to the idea as proposals, and the person reviews the diff and merges. Nothing is pushed or merged for you.

The steps, in order:

1. [Plan from idea](#plans): a `plan` job drafts `.acadus/plans/<id>.md`.
2. [Approve the plan](#approving). Only an approved plan can be implemented.
3. [Implement the plan](#implementing): a branch, a worktree and an `implement` job.
4. [The definition of done](#the-definition-of-done): three checks that Acadus runs in the worktree.
5. [Feedback into ideation](#feedback-into-ideation): proposals you confirm one by one.
6. [Review and merge](#review-and-merge).

All of it goes through the [agent job layer](agents.md), so the engine and model of the `plan` and `implement` roles are the ones in the Agents settings (PyCharm: **Settings > Tools > Acadus > Agents**; VS Code: `acadus.agents.roles`, and `acadus.agents.defaultEngine` for a role that names none).

| | PyCharm | VS Code |
|---|---|---|
| Commands | **Tools > Acadus > Implementation** (`Acadus.Implementation.PlanFromIdea`, `ApprovePlan`, `ImplementPlan`, `Review`, `MarkImplemented`) | **Acadus: Plan from Idea...**, **Approve Plan...**, **Implement Plan...**, **Review Implementation...**, **Mark Plan Implemented...** (`acadus.implementation.*`). They appear when the folder has an `.acadus/` directory |
| Next steps on a file | A banner above the plan or record | A CodeLens line on the first line of the file |
| Chooser, confirmation | Dialogs | Quick picks and modals |
| Progress | A background task | A notification with **Cancel** |
| Feedback | A dialog | A form in a webview |

![A draft plan with its CodeLens line in VS Code](../../images/vscode/kb/plan-banner-draft-light.png)

## Requirements

- The project is a git repository with at least one commit, and an Acadus project (it has `.acadus/`). In a VS Code remote window the repository, the worktree and the agent are all on the remote machine.
- A knowledge base with the `ideation` extension, reached as a local folder or through a command ([Knowledge base](knowledge-base.md)). A server connection cannot be read.
- An engine for the `implement` role that runs agentic jobs with a workspace: `claude-cli` or `codex-cli`. The `openai-compatible` engine (and `vscode-lm` in VS Code) runs completions only, so it can plan and cannot implement.
- For the smoke run: acadus-exp, or the built-in runner, as chosen in [Settings](settings.md) (`acadus.runner.kind` in VS Code).
- A trusted workspace in VS Code. In an untrusted one no job and no git command runs.

## Plans

**Plan from Idea** lists the knowledge base's ideas (VS Code: a quick pick with each idea's type, status and version) and plans the one you pick. In the knowledge base tab, the **Plan from idea** button plans the idea on screen. An agent calls `acadus_plan_idea`.

Acadus reads the idea with `acadus-kb ideation show` and `ideation trajectory`, summarizes the manifest, counts the project's files by language and submits a `plan` job. The job is a read-only completion with a JSON Schema for the answer, prompt template `plan/v1`. The reply is rendered to `.acadus/plans/<plan id>.md` and opened in the editor. The plan is a project file, in git.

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
| `idea` | The idea version the plan implements, `<idea id>@<version>`. `kb` is the knowledge base's id when known |
| `status` | `draft`, `approved`, `implemented` or `abandoned` |
| `approved_at`, `approved_by` | Set by approval |

The first two acceptance criteria are written by Acadus, so every plan names the producer to add or change with `tests: idea@version` and a smoke configuration. The smoke block is a `producer` (its manifest id), an optional `target` and `params`. It is what the check runs, so keep it small. Edit the plan freely before approving it. Acadus reads it back as you left it, including a file with CRLF line endings or bullets written as `* item`.

In VS Code a CodeLens line on the first line of a plan shows its state and the next steps. A draft reads "Draft plan for `<idea@n>`. Edit it, then approve it." with **Approve plan** and **Idea trajectory**. An approved plan offers **Implement plan**, **Review the diff**, **Mark plan implemented** and **Idea trajectory**. An implemented or abandoned plan shows its status and **Idea trajectory**. A record in `.acadus/implementations/` gets "Implementation of plan `<plan>` for `<idea>`@`<version>` (`<state>`)." with **Idea trajectory** ([The idea trajectory](ideation.md#the-idea-trajectory)). PyCharm shows the same texts in a banner.

## Approving

Use **Approve plan** on the banner or CodeLens, **Approve Plan...** from the menu or Command Palette, or `acadus_approve_plan` for an agent. In VS Code, with the plan file open the command takes that file. With one draft plan it goes straight to the question, and with several it shows a quick pick. Approval asks first, since it is your decision, and an agent's call skips the prompt only when brave mode is on ([MCP tools](mcp-tools.md#calling-conventions)). The question reads "Approve plan `<id>` for `<idea@n>`, as `<user name>`? An agent will build exactly what it says." The name is your operating system user name. Approval records who and when in the front matter.

## Implementing

**Implement Plan...** (menu, or the banner or CodeLens above an approved plan), or `acadus_implement_plan`, first shows a confirmation with the branch, the worktree path and the limits. Then:

1. The plan file must be committed as it is on disk, because the worktree comes from a commit. The confirmation says Acadus will commit it first, and `acadus_implement_plan` takes `commitPlan` for the same. Other uncommitted changes in the project are not an error. The branch starts from the last commit, and Acadus warns that the agent will not see them.
2. It creates the branch `acadus/<plan id>` in a new worktree at `<worktree folder>/<plan id>`. The worktree folder is outside the project. The default is `<project parent>/.acadus-worktrees/<project>/`, created when missing. An existing branch or folder stops the start with the reason.
3. It writes the [implementation record](#the-record) with state `running` on the branch and commits it ("Start implementation `<id>`").
4. It submits an `implement` job: agentic, `edit-and-run`, workspace the worktree, system prompt `implement/v1`, and the time and cost limits from settings. The job may use the MCP servers you allowed in settings: the IDE's Acadus tools, acadus-kb and `acadus-exp --project <worktree> serve mcp`. How each is started, and what happens with an older acadus-kb, is in [Agent jobs](agents.md#mcp-servers-given-to-a-job).
5. When it ends, Acadus checks the definition of done and finalizes the record. Progress shows in the task view (PyCharm) or a notification with **Cancel** (VS Code). Cancelling cancels the job and marks the record `abandoned`.

When the job ends, a VS Code notification gives the outcome: "Implementation `<id>` is done: all checks passed on branch `<branch>`.", a warning that names each failed check, or "Implementation `<id>` was cancelled and marked abandoned. The worktree is at `<path>`." It offers **Review the diff** unless the implementation was abandoned.

### What the agent is told

The system prompt `implement/v1` sets these rules: work only in the worktree. Commit in small steps with clear messages and no AI attribution of any kind. Never push, merge or create other branches. Never touch `.acadus/runs/`, `.acadus/implementations/` or the manuscript. Declare every added or changed producer in the manifest with `tests: idea@version`. Run the smoke configuration through acadus-exp. Leave the work committed. End with one JSON summary: what was built, deviations from the plan, assumptions that changed, what was hard, and a revised idea statement when the work calls for one.

Acadus commits changes the agent left uncommitted before the checks, with the message "Commit the remaining changes of implementation `<id>`".

## The record

`.acadus/implementations/<id>.json` follows `acadus-implementation/1`, which acadus-exp owns ([Implementations](../exp/implementations.md)). The file name is the `id` (`impl-<slug>-<6 characters>`). Acadus writes it at the start (`state: running`, `head_commit: null`, `ended_at: null`) and commits it on the branch. At the end it sets these fields and commits the record again:

| Field | Value |
|---|---|
| `head_commit` | The full id of the last commit of the work, before the record's own commit |
| `producers` | The producer ids added or changed in the manifest, compared with the base commit |
| `checks` | `{check, status, message}` for the three checks |
| `suggestions` | The ids of proposals filed from the summary |
| `state` | `done` when every check passed, `failed` otherwise, `abandoned` after a cancel |
| `ended_at` | When it ended |

Commit ids are always full. Both IDEs write the same files and read each other's. acadus-exp uses the `done` records to tell a run's export which implementation stands behind its producer. The agent's own summary is kept next to the job record in `.acadus/agent-jobs/<job id>.summary.json` ([Agent jobs](agents.md#job-records)).

## The definition of done

Acadus checks these in the worktree after the job ends:

| Check | Passes when |
|---|---|
| `manifest-valid` | The manifest parses with no problems |
| `producer-declares-tests` | At least one added or changed producer declares `tests` for the plan's idea and version |
| `smoke-run` | The plan's smoke configuration runs through the selected runner on the default target (or the plan's target) and succeeds. The message holds the run id |

How the smoke run goes follows the runner setting. With acadus-exp, the run starts in the worktree with the plan's target (or the producer's, or acadus-exp's default) and parameters, and the check's message is the run id. The built-in runner takes no parameters or seed and runs Python scripts only, so a plan whose smoke configuration needs either fails the check with that reason. Select acadus-exp or change the plan. The built-in smoke run executes the script in the worktree with `ACADUS_PROJECT_ROOT` pointing there and keeps no fingerprinted record of its own. The message names the record a script wrote with `acadus_exp.artifact`, if any. A missing acadus-exp fails the check and says so. Nothing switches runner for you.

A job that failed, timed out or could not start leaves `smoke-run` as `skipped`, and so does an invalid manifest. A smoke producer that is not in the manifest fails the check. If exactly one producer was added or changed, a smoke producer name that differs from it is read as that producer. The state is `done` only when the job ended and all three checks passed. A summary the agent could not produce as JSON does not fail good work. It only means there is nothing to draft feedback from.

## Feedback into ideation

When the job returns a summary, Acadus drafts proposals for the idea and shows them in a dialog (PyCharm) or a form (VS Code):

- a revised statement becomes one `ideation-edit`, with the changed assumptions and deviations as its rationale;
- without a revised statement, each changed assumption becomes an `ideation-suggest` of type `assumption`;
- in both cases each thing that was hard becomes an `ideation-suggest` of type `question`.

You can edit or drop each one (a checkbox and editable title, statement and reason fields). Only **File selected** sends anything. Acadus files them with the acadus-kb commands `ideation suggest` and `ideation propose-edit`, which only file proposals. An author accepts or drops each in acadus-kb. The ids go into the record's `suggestions`, and the record is committed again ("Record the suggestions filed for implementation `<id>`").

An agent calls `acadus_implementation_feedback`. Without `confirm: true` it returns the drafts and files nothing. With it, the IDE still asks you first unless brave mode is on.

## Review and merge

**Review Implementation...** (or **Review the diff** on the result notification or the CodeLens) opens the branch against `base_commit` in the IDE's diff viewer, one file at a time. In VS Code the base is on the left and the record file is left out. `acadus_review_implementation` returns the commits and changed files. Merge the branch with git or a pull request. Acadus never merges.

When the branch is merged into the current branch, Acadus offers **Mark plan implemented**, which sets the plan's status to `implemented`. VS Code notices the merge by watching the repository and offers it in a notification. The action is also in the menu and the plan banner or CodeLens, and it asks for confirmation when the branch is not merged. `acadus_mark_plan_implemented` refuses until a merge is detected unless `force` is set.

## Settings

The settings are in [Settings](settings.md#implementation): the worktree folder, the time and cost limits, and which MCP servers the agent gets. In VS Code the keys are `acadus.implementation.worktreeRoot` (machine-overridable; a relative path is read from the project folder, so a folder inside the project is refused), `acadus.implementation.timeoutMinutes` (1 to 1440, default 60), `acadus.implementation.maxCostUsd` (default 10, passed to engines that can enforce a cost cap), and the switches `acadus.implementation.mcp.ide`, `.mcp.kb` and `.mcp.exp` (all on by default).

## Agent tools

`acadus_plan_idea`, `acadus_plans`, `acadus_approve_plan`, `acadus_implement_plan`, `acadus_implementation_feedback`, `acadus_review_implementation` and `acadus_mark_plan_implemented`. See [MCP tools](mcp-tools.md#plans-and-implementations).

## When something goes wrong

| Symptom | Reason and fix |
|---|---|
| "The plan file is not committed" | The worktree comes from a commit. Let Acadus commit it, or commit it yourself |
| "The project is not a git repository" or "The project has no commits yet" | An implementation needs a branch to start from. Run `git init` and make a first commit |
| "The branch ... already exists" | The plan was started before. Review or delete the branch and its worktree (`git worktree remove`), then start again |
| "The worktree folder ... is inside the project" | Choose a folder outside the project in the worktree folder setting |
| The job ends as "engine not available" | The engine for the `implement` role cannot start. Fix it in the Agents settings. Nothing switches engine for you |
| The job fails because the engine lacks a capability | `implement` needs `claude-cli` or `codex-cli` |
| `smoke-run` failed | The message names the run id and the reason. Open the run in the Runs tab or the worktree's `.acadus/runs/` |
| `producer-declares-tests` failed | No added or changed producer has `tests: idea@version` for the plan's idea version. Edit the manifest on the branch and commit |
| Nothing starts and the log says the workspace is not trusted (VS Code) | Trust the workspace. Acadus starts no programs in an untrusted workspace |
