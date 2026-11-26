# Parity checklist: from an idea to code (IMP)

Scope: plans, approval, the implement flow with its branch and worktree, the definition of done, feedback proposals, review, merge detection, the editor banners, the prompt templates, and the implementation record. Agent jobs themselves (engines, permission profiles, job records) are in `agents.md`; the MCP tools of this area (`acadus_plan_idea`, `acadus_plans`, `acadus_approve_plan`, `acadus_implement_plan`, `acadus_implementation_feedback`, `acadus_review_implementation`, `acadus_mark_plan_implemented`) are covered there too. The trajectory (which shows plans and records) is in `ideation-experiments.md`.

Conventions: Kotlin paths are relative to `src/main/kotlin/com/jetbrains/acadus/`; tests are Kotlin classes under `src/test/kotlin/com/jetbrains/acadus/`. The record format `acadus-implementation/1` is owned by acadus-exp (`docs/implementations.md`, schema `schema/implementation-1.schema.json`); the plugin's copy of the schema is `src/test/testData/implementation/` and is never edited. Plans and the worktree folder are the plugin's own formats.

Files: `.acadus/plans/<plan id>.md` (in git), `.acadus/implementations/<impl id>.json` (in git, written on the branch in the worktree), `.acadus/agent-jobs/<job id>.json` (agent job record, local) and `.acadus/agent-jobs/<job id>.summary.json` (the agent's final summary, local, plugin format), the worktree `<worktree root>/<plan id>/` on the branch `acadus/<plan id>`.

Plan text: the Kotlin plugin has a fixed, `\n`-terminated rendering (`Plan.render`); the port's renderer must produce byte-identical files for the same plan because plans are committed and diffed.

## Requirements and entry conditions

### IMP-01 Requirements for the implement flow
- **Feature:** The project is a git repository with at least one commit (errors: "The project is not a git repository, and an implementation needs a branch. Run `git init` and make a first commit." and "The project has no commits yet. Commit once, so the branch has something to start from.") and an Acadus project (the Implementation menu entries are enabled and visible only when `.acadus/` exists). A knowledge base with `ideation` reached as a local folder or a command (a server connection cannot be read, `ideationProblem` texts in IDX-28). An engine for the `implement` role that runs agentic jobs with a workspace (`claude-cli`, `codex-cli`; `openai-compatible` is completion only, so it can plan and cannot implement: the job fails with `agent.error.missingCapabilities`). For the smoke run: acadus-exp, or the built-in runner (RUN-01).
- **Actions:** Acadus.Implementation.PlanFromIdea, Acadus.Implementation.ApprovePlan, Acadus.Implementation.ImplementPlan, Acadus.Implementation.Review, Acadus.Implementation.MarkImplemented
- **Kotlin:** `actions/implementation/ImplementationActions.kt`, `implementation/ImplementationService.kt`, `implementation/PlanService.kt`
- **Tests:** ImplementationFlowTest (`testAProjectWithoutCommitsIsRefused`, `testAProjectOutsideGitIsRefused`, `testAnUnavailableEngineEndsTheImplementationFailedAndSaysWhy`)
- **Strings:** AcadusBundle `agent.error.missingCapabilities` ("The agent engine "{0}" cannot run this {1} job: it lacks {2}. Choose another engine for the "{1}" role in Settings > Tools > Acadus > Agents."), `agent.error.engineUnavailable`, `agent.error.engineNotInstalled`; the git messages are inline
- **VS Code:** Commands enabled when `acadus.isAcadusProject` (context key set on activation from `.acadus/manifest.yaml`). The error texts name the VS Code setting for the engine role.
- **Acceptance:** In a project with no commits, "Implement Plan..." on an approved plan shows the no-commits message and creates no branch; in a folder that is not a git repository it shows the `git init` message.
- **Owner:** C8
- **Plan status:** Same

## Plans

### IMP-02 Plan file format
- **Feature:** `.acadus/plans/<id>.md` is a YAML frontmatter block between lines `---`, a blank line, then `# <title>` (first line of the title), `## Brief`, `## Approach`, `## Acceptance criteria` (bullets `- ...`), the line `Smoke configuration:`, a fenced block opened by ```` ```yaml smoke ```` with `producer:` (and `target:` when set, and `params:` with two-space indented `key: value` when there are any), `## Out of scope` (bullets; "- Nothing beyond the brief." when empty). Frontmatter keys in order: `id`, `idea` (`<idea id>@<version>`), `kb` (only when known), `status`, `created_at`, `approved_at` (`null` when unset), `approved_by` (`null` when unset). Scalars are written bare only when they match `[A-Za-z0-9_./@:+-]+` and are not `null`, `true`, `false`, `yes`, `no`, or all digits and `.+-`; otherwise double-quoted with `\` and `"` escaped. Reading is tolerant of what a person leaves behind: frontmatter regex `^---\r?\n(.*?)\r?\n---\r?\n?(.*)$` (dot matches newline), sections by `^## (.+)$`, title from the first `^# (.+)$` of the body (else the id), bullets starting with `- ` or `* `, the smoke block regex ```` ```yaml smoke\r?\n(.*?)``` ````, an unquoted timestamp read back as the ISO text a person wrote (SnakeYAML makes a date of it; the port must not reformat it). Fields: `id` matches `^plan-[a-z0-9-]+-[a-z0-9]{6}$`; `idea` matches `^(idea-[a-z0-9-]+-[a-z2-7]{6})@([1-9][0-9]*)$`; `status` is `draft`, `approved`, `implemented`, or `abandoned`; `kb` optional. Parse problems (returned, not thrown): "The plan has no frontmatter.", "The plan's frontmatter is not valid YAML.", "The plan id '<id>' is not plan-<slug>-<6 characters>.", "The plan's idea '<x>' is not <idea id>@<version>.", "The plan's status '<s>' is not draft, approved, implemented, or abandoned.", "The plan has no smoke configuration (a `yaml smoke` block with a producer).". `smoke.params` values are read as strings; `target` blank means none.
- **Kotlin:** `implementation/Plans.kt`
- **Tests:** PlanTest (`testRenderAndParseRoundTrip`, `testParseReadsWhatAPersonEdited`, `testParseRejectsBrokenPlansWithReasons`)
- **Strings:** the problem texts above (inline)
- **VS Code:** Same parser and renderer in core with `yaml` used only for the frontmatter and smoke block; CRLF files must parse.
- **Acceptance:** The three plan tests as vitest tests; additionally a plan saved with CRLF endings and a hand-edited bullet style (`* item`) parses.
- **Owner:** C8
- **Plan status:** Same

### IMP-03 Plan and implementation ids
- **Feature:** Plan id `plan-<slug>-<6 chars>`: slug is the lower-cased title split on non `[a-z0-9]` runs, stop words removed (`a an the of for to and in on with is are be does do when than`), at most five words joined by `-`, `plan` when empty; suffix six random characters from `[a-z0-9]`. Implementation id `impl-<plan id without "plan-" and without its last 7 characters (the dash and suffix), or "work" when that is empty>-<6 random chars>`; it must match `^impl-[a-z0-9-]+-[a-z0-9]{6}$`. Branch `acadus/<plan id>`.
- **Kotlin:** `implementation/Plans.kt` (`slug`, `newId`, `suffix`), `implementation/ImplementationService.kt` (`prepare`, `branchName`)
- **Tests:** PlanTest, ImplementationFlowTest
- **Strings:** none
- **VS Code:** `crypto.randomInt` for the suffix.
- **Acceptance:** Title "Does the trust probe beat the baseline?" yields slug `trust-probe-beat-baseline`; the implementation id for `plan-trust-probe-m4n8r1` starts `impl-trust-probe-`.
- **Owner:** C8
- **Plan status:** Same

### IMP-04 Plan from idea (core)
- **Feature:** `planFromIdea(ideaId)` reads the idea from the knowledge base (`ideation show <id>` and `ideation trajectory <id>`; errors "Name the idea (an id like idea-trust-calibration-probe-k3x9q2)." and "Idea <id> was not found in the knowledge base: <reason>"; a KB that cannot do ideation gives its `ideationProblem` text), loads the prompt template `plan` (current version 1), fills `idea_id`, `idea_type`, `idea_version`, `idea_status` ("unknown" when blank), `idea_statement`, `grounding` (lines `- <target> (<relation>): "<evidence>"`, or "- No grounding yet."), `trajectory` (lines `- <at> <kind> <detail>`, or "- No events."), `manifest` (one line per producer: `- <id>: script <script>, outputs <artifact ids or none>[, tests <idea@n, ...>]`, "(no manifest yet)", "(no producers yet)"), `languages` (file counts by extension of py, ipynb, r, jl, tex, sh, kt, java, js, ts, rs, cpp, c skipping `.git .acadus .venv venv node_modules __pycache__ build out .idea`, at most 20,000 files seen, sorted by count descending, "(no source files yet)"), and submits one `plan` job: kind completion, read only, JSON Schema output (`title`, `brief`, `approach` as string or array, `acceptance_criteria`, `smoke{producer,target?,params?}`, `out_of_scope`), timeout 10 minutes, prompt template reference. A failed job: "The plan job <status in words>: <error or 'no plan came back'>". The reply is read loosely: `approach` as a list becomes a numbered list `1. ...`; null target is none; `params` as an empty list is none; smoke producer id is lower-cased and every run of characters outside `[a-z0-9_]` becomes `_`, trimmed of `_` (empty gives "The plan job named no producer to run as the smoke test."); title falls back to the idea's title, then its id. Acceptance criteria always begin with the two lines "Producer `<p>` is declared in `.acadus/manifest.yaml` with `tests: <idea@n>`." and "The smoke run of `<p>` (configuration below) finishes successfully through the selected runner." followed by the model's criteria. The plan is written as `draft` with `created_at` now (UTC seconds), approval fields null, and the file is refreshed in the IDE.
- **Kotlin:** `implementation/PlanService.kt`, `engine/kb/KnowledgeBaseService.kt` (`idea`)
- **Tests:** PlanTest (`testPlanFromIdeaWritesADraftFromTheIdea`, `testPlanFromIdeaNeedsTheIdeaToExist`, `testPlanFromIdeaWithoutAKnowledgeBase`, `testPlanFromIdeaReportsAnUnavailableEngine`, `testPlanFromIdeaRefusesAReplyThatIsNotAPlan`, `testPlanJobIsReadOnlyCompletion`), FeedbackTest (`testToolPreviewNeedsASummaryAndFilesNothing`)
- **Strings:** the error texts above (inline); `agent.error.*` keys for job failures
- **VS Code:** Same logic; the job goes through `AgentService` with the `FakeAgentEngine` in tests.
- **Acceptance:** With the fake engine replying a valid plan JSON: a draft file appears under `.acadus/plans/` containing the two generated criteria first; an idea that does not exist gives the "was not found" message; a reply that is not JSON gives "The plan job invalid output: ..." style text.
- **Owner:** C8
- **Plan status:** Same

### IMP-05 Plan from idea (UI)
- **Feature:** Tools > Acadus > Implementation > "Plan from Idea..." (description "Draft an implementation plan for an idea in the knowledge base"): a background task "Listing ideas" (`ideation list --layer=local --limit=100`), then a popup "Plan from idea" with rows `<title or id>  (<type>, <status>, v<n>)`; with no ideas an info dialog "The knowledge base has no ideas yet. Record one with `acadus-kb ideation new` or in the Ideas view." The choice runs a cancellable task "Planning <idea id>", then opens the plan file and notifies "Drafted plan <id> for <idea@n>. Edit it, then approve it." (notification title "Acadus implementation"). The Knowledge Base tab's "Plan from idea" button plans the idea on screen (the list when none). Errors are error notifications with the message.
- **Actions:** Acadus.Implementation.PlanFromIdea
- **Kotlin:** `ui/implementation/ImplementationFlows.kt` (`planFromIdea`), `actions/implementation/ImplementationActions.kt`, `ui/kb/KnowledgeBaseEditor.kt`
- **Tests:** none
- **Strings:** inline, quoted
- **VS Code:** Command `acadus.implementation.planFromIdea`; quick pick of ideas with `description` = `<type>, <status>, v<n>`; the KB view gets the same command with the idea id argument.
- **Acceptance:** With two ideas in the fake KB, the quick pick lists both; choosing one creates the plan and opens it with the notification text above.
- **Owner:** E6
- **Plan status:** Same

### IMP-06 Approve (core)
- **Feature:** `approve(id, by)` re-reads the plan from disk first (so the person's edits are kept). An already approved plan is returned unchanged. Only a draft can be approved ("Plan <id> is <status>; only a draft can be approved."); an empty brief is refused ("Plan <id> has an empty brief. Write what to build before approving."). Approval sets `status: approved`, `approved_at` now (UTC seconds), `approved_by` (the name, or the OS user name, or "unknown"). A plan whose file name and inner id differ: "Plan <id> has the id <inner> inside; the file name and the id must match."; a missing plan: "There is no plan <id> in .acadus/plans/."; an unreadable one: "Plan <id> cannot be read: <problems>".
- **Kotlin:** `implementation/PlanService.kt`
- **Tests:** PlanTest (`testApproveRecordsWhoAndWhen`, `testApproveRefusesAnImplementedPlanAndAnEmptyBrief`, `testLoadReportsAMissingPlan`)
- **Strings:** inline, quoted
- **VS Code:** `approved_by` comes from `os.userInfo().username` unless the lead decides to use `git config user.name` (PORT_NOTES if changed).
- **Acceptance:** The three tests as vitest tests.
- **Owner:** C8
- **Plan status:** Same

### IMP-07 Approve (UI) and choosing a plan
- **Feature:** "Approve Plan..." (description "Approve a draft plan so an agent can implement it"; from a plan file in the editor or project view it uses that file, else a chooser over draft plans). The confirmation is a yes/no dialog titled "Approve plan": "Approve plan <id> for <idea@n>, as <user.name>?\nAn agent will build exactly what it says." On yes the plan is approved and a notification says "Plan <id> is approved. Use Implement plan to start the agent."; a refusal is an error notification. The chooser: plans of the wanted status (any plan that has an implementation record when no status is given); none gives a warning "There is no <status> plan in .acadus/plans/." (or "implemented or started"); exactly one is taken without asking; several show a popup with `<id>  <title>`.
- **Actions:** Acadus.Implementation.ApprovePlan
- **Kotlin:** `ui/implementation/ImplementationFlows.kt` (`approve`, `choosePlan`), `actions/implementation/ImplementationActions.kt`
- **Tests:** FeedbackTest (`testApproveTool`)
- **Strings:** inline, quoted
- **VS Code:** Command `acadus.implementation.approvePlan` with an optional plan id argument; confirmation by modal message; chooser by quick pick.
- **Acceptance:** With one draft plan, the command goes straight to the confirmation; with none it warns; "Approve" updates the frontmatter and the banner changes.
- **Owner:** E6
- **Plan status:** Same

## Implementing

### IMP-08 Preparing the branch and worktree
- **Feature:** `prepare(planId, commitPlan)`: the plan must be `approved` ("Plan <id> is <status>. Only an approved plan can be implemented."). Git checks: a repository and a commit (IMP-01). The plan file `.acadus/plans/<id>.md` must be committed exactly as on disk (`ls-files --error-unmatch` and a clean `status --porcelain` for that path); if not and `commitPlan` is false: "The plan file .acadus/plans/<id>.md is not committed as it is on disk, so the worktree would not have it. Commit it first, or let Acadus commit it."; with `commitPlan` Acadus commits just that file with the message "Add plan <id>" (`--no-gpg-sign`, `user.useConfigOnly=false`, `add -f`). The base commit is then `HEAD`. Other uncommitted paths (ignoring `.acadus/runs/` and `.acadus/agent-jobs/`) are a warning, not an error: "<n> file(s) in the project have uncommitted changes. The branch starts from commit <first 10>, so the agent does not see them." An existing branch `acadus/<id>`: "The branch acadus/<id> already exists, so this plan was implemented or started before. Review or delete that branch (and its worktree) before starting again." A worktree root inside the project: "The worktree folder <path> is inside the project. Choose a folder outside it in Settings > Tools > Acadus." A root that does not exist and cannot be created: "The worktree folder <path> does not exist and could not be created. Choose another in Settings > Tools > Acadus." (a missing root is created). An existing worktree path: "<path> already exists. Remove it or choose another worktree folder." `git worktree add -b acadus/<id> <path> <commit>` failure: "The worktree could not be created: <git error>".
- **Kotlin:** `implementation/ImplementationService.kt` (`prepare`), `implementation/GitWork.kt`
- **Tests:** ImplementationFlowTest (`testOnlyAnApprovedPlanIsImplemented`, `testAnUncommittedPlanIsRefusedUnlessAcadusMayCommitIt`, `testADirtyProjectIsAWarningNotARefusal`, `testAnExistingBranchIsRefused`, `testAMissingWorktreeFolderIsCreated`, `testAWorktreeFolderInsideTheProjectIsRefused`, `testTheDefaultWorktreeFolderIsBesideTheProject`, `testCommitsCarryNoAttribution`)
- **Strings:** inline, quoted (the settings path is replaced by the VS Code setting name in the port)
- **VS Code:** Same git commands through `ProcessRunner`; the worktree folder setting is project scoped (SET item for `implementationWorktreeRoot`), default `<project parent>/.acadus-worktrees/<project folder name>/` computed from the canonical project path.
- **Acceptance:** The eight tests as vitest tests with a temp git repository; the default worktree path is `<parent>/.acadus-worktrees/<project>/<plan id>`.
- **Owner:** C8
- **Plan status:** Same

### IMP-09 Git commands and attribution
- **Feature:** The git runner executes `git` in a directory with `GIT_TERMINAL_PROMPT=0`, stdin closed, a 120 s limit ("git <args> did not finish in time"), reading both streams in parallel. Commands used: `rev-parse --is-inside-work-tree`, `rev-parse --verify -q HEAD`, `rev-parse --verify -q <rev>^{commit}`, `symbolic-ref --short -q HEAD`, `show-ref --verify -q refs/heads/<n>`, `status --porcelain=v1 --untracked-files=all` (paths read after ` -> `, unquoted), `ls-files --error-unmatch`, `worktree add -b`, `worktree remove --force`, `branch -D`, `add -f --`, `add -A`, `add -A -- . :(exclude).acadus/runs :(exclude).acadus/implementations`, `commit --no-gpg-sign -m` with `-c user.useConfigOnly=false` (and `--only -- <paths>` for a file commit), `diff --cached --quiet`, `show <rev>:<path>`, `merge-base --is-ancestor`, `diff --name-only <a>..<b>`, `log --format=%H%x09%s`. Commits made by Acadus carry no trailer and no co-author line. A failing command with `must` throws "git <cmd> failed: <stderr or stdout>".
- **Kotlin:** `implementation/GitWork.kt`
- **Tests:** ImplementationFlowTest (`testCommitsCarryNoAttribution`, `testUncommittedWorkIsCommittedBeforeTheChecks`, `testMergeDetectionAndReview`)
- **Strings:** the timeout and failure texts above
- **VS Code:** Same module in core.
- **Acceptance:** After a flow every commit message of the branch contains neither "Co-Authored-By" nor any mention of an assistant.
- **Owner:** C8
- **Plan status:** Same

### IMP-10 The starting record
- **Feature:** After the worktree exists, a record `.acadus/implementations/<impl id>.json` is written inside the worktree with `format: acadus-implementation/1`, `id`, `plan`, `idea {idea, version, kb?}`, `agent {job_id, engine, model}` (job id of the job to run, engine and model resolved for the `implement` role), `branch`, `base_commit` (full), `head_commit: null`, `producers: []`, `checks: []`, `suggestions: []`, `state: running`, `created_at` now, `ended_at: null`, and committed on the branch with the message "Start implementation <impl id>" (only that file). Failure to write or commit removes the worktree and deletes the branch: "The implementation record could not be committed on the branch: <reason>". The record is written through a temp file `<id>.json.tmp` and moved over the target; pretty JSON with `explicitNulls` true and a trailing newline (nulls are written).
- **Kotlin:** `implementation/ImplementationRecord.kt`, `implementation/ImplementationService.kt`
- **Tests:** ImplementationFlowTest (`testEndToEndWritesTheRecordAtStartAndAtTheEndAndCommitsItOnTheBranch`, `testSchemaCheckCatchesAnInvalidRecord`), `implementation/SchemaCheck` against `src/test/testData/implementation/`
- **Strings:** inline, quoted
- **VS Code:** Same shape validated against the copied JSON Schema in tests.
- **Acceptance:** In the worktree, `git log` shows "Start implementation <id>" touching only the record; the record validates against acadus-exp's schema with `head_commit: null`.
- **Owner:** C8
- **Plan status:** Same

### IMP-11 The implement job
- **Feature:** The job: role `implement`, kind agentic, prompt "Implement this plan.\n\n" plus the rendered plan, system prompt from `implement/v1` rendered with `plan_id`, `idea_ref`, `idea_id`, `idea_version`, `branch`, `base_commit`, workspace the worktree, permission profile `edit-and-run`, structured output with the summary schema (`summary`, `deviations`, `assumptions_changed`, `hard` required; `revised_statement` optional), limits timeout `implementTimeoutMinutes` (default 60, at least 1) and `maxCostUsd` (default 10.0; none when 0 or less), prompt template reference. MCP servers per the settings (all default on): the IDE's Acadus tools as a server named `acadus-ide` when the IDE's MCP server is running (the URL of the IDE's server; Kotlin reads it by reflection); acadus-kb as stdio `acadus-kb --kb <folder> serve mcp [--read-only]` when the knowledge base is a present folder and the executable resolves; acadus-exp as stdio `acadus-exp --project <worktree> serve mcp` when acadus-exp resolves. acadus-kb read-only logic: if the installed acadus-kb's `serve --help` mentions `--read-only` (read once per executable), every engine gets the server with `--read-only` and nothing is denied; otherwise only an engine that can deny tools by name (`claude-cli`) gets the server, and the write tools are denied as `mcp__acadus-kb__<tool>` for `mark propose idea_suggest idea_ground idea_edit idea_contribute session_new session_say session_recap result_record transcript_extract`; for any other engine (for example `codex-cli`) the server is left out and the result carries a warning: "acadus-kb was not given to the agent: this acadus-kb has no read-only MCP mode (`serve mcp --read-only`), and the engine <engine> cannot deny tools by name. Upgrade acadus-kb, or use claude-cli for the implement role to let the agent read the knowledge base. The plan already holds the idea."
- **Kotlin:** `implementation/ImplementationService.kt`, `settings/AcadusSettings.kt`
- **Tests:** ImplementationFlowTest (`testTheJobFollowsTheImplementContract`, `testAcadusKbIsReadOnlyForAnEngineThatCanDenyToolsByName`, `testAcadusKbIsWithheldFromAnEngineThatCannotDenyToolsAndTheWarningSaysWhy`, `testAnAcadusKbWithAReadOnlyMcpModeIsGivenToClaudeCliWithNothingDenied`, `testAnAcadusKbWithAReadOnlyMcpModeIsGivenToAnEngineThatCannotDenyTools`, `testAnOlderAcadusKbThatHasNoReadOnlyFlagFallsBackToTheDenyListWithTheWarning`, `testMcpServersFollowTheSettings`), PlanTest (`testPlanJobIsReadOnlyCompletion`)
- **Strings:** the warning above (inline)
- **VS Code:** The `acadus-ide` server is the extension's own MCP HTTP endpoint with its per-session token (E7), or a registered VS Code MCP server definition; the name stays `acadus-ide` in job records unless the lead renames it. Settings: worktree folder (project), time limit, cost limit, three MCP toggles (settings.md).
- **Acceptance:** The seven tests as vitest tests with `FakeAgentEngine` recording the job: workspace, profile `edit-and-run`, MCP list, denied tools, limits.
- **Owner:** C8
- **Plan status:** Same

### IMP-12 Finalizing: cancel, leftovers, head commit
- **Feature:** After the job ends: if it was cancelled, the record gets `head_commit` = the worktree's HEAD, `state: abandoned`, `ended_at` now, committed with "Record that implementation <id> was abandoned"; checks are not run. Otherwise uncommitted changes in the worktree (everything except `.acadus/runs/` and `.acadus/implementations/`) are committed with "Commit the remaining changes of implementation <id>" (best effort); `head_commit` is the worktree's HEAD (the base commit if there is none); producers are compared with the manifest at the base commit: `producers` are the ids whose declaration differs from or is absent in the base manifest (changed or added); then the three checks (IMP-13); state `done` when every check passed and the agent job succeeded or ended `invalid output`, else `failed`; `ended_at` now; commit "Record the outcome of implementation <id>" (only the record file; failure to commit is ignored). The agent's summary is stored beside the job record as `.acadus/agent-jobs/<job id>.summary.json` (`summary`, `deviations`, `assumptions_changed`, `hard`, `revised_statement`).
- **Kotlin:** `implementation/ImplementationService.kt` (`finalize`, `saveSummary`, `loadSummary`, `commitRecord`)
- **Tests:** ImplementationFlowTest (`testCancellingMarksTheRecordAbandoned`, `testAFailedOrTimedOutJobEndsFailedWithTheSmokeRunSkipped`, `testAnInvalidSummaryDoesNotFailGoodWork`, `testUncommittedWorkIsCommittedBeforeTheChecks`, `testEachCheckCanFail`)
- **Strings:** commit messages above
- **VS Code:** Same.
- **Acceptance:** With a fake agent that edits the manifest and leaves files uncommitted: the branch has a "Commit the remaining changes" commit, then the record commit; cancelling the fake job gives `abandoned` and no checks.
- **Owner:** C8
- **Plan status:** Same

### IMP-13 The definition of done
- **Feature:** Three checks in order, each `{check, status: passed|failed|skipped, message}`. `manifest-valid`: the manifest in the worktree parses with no problems (messages joined by `; `, at most 1500 characters; "There is no .acadus/manifest.yaml in the worktree."; "The manifest cannot be read: <e>"). `producer-declares-tests`: at least one changed or added producer declares `tests` for the plan's idea and version; failure messages "The manifest has no added or changed producer, so none declares tests: <idea@n>." and "No added or changed producer (<ids>) declares tests: <idea@n>.". `smoke-run`: `skipped` ("The agent job ended as <status in words>, so the smoke run was not started.", or "The manifest is not valid, so the smoke run was not started.") when the job did not succeed (a job that ended with an invalid structured reply counts as succeeded here), or the manifest is invalid; `failed` "The plan's smoke producer '<p>' is not in the manifest." when it is absent and cannot be replaced; otherwise the smoke runner (IMP-14), message cut to 1900 characters. If the planned producer id is gone and exactly one producer was added or changed, that one runs and the message gets " (the plan named '<p>'; ran '<q>', the only producer added or changed)". Passed checks have message null except the smoke run (the run id or a description).
- **Kotlin:** `implementation/ImplementationService.kt`
- **Tests:** ImplementationFlowTest (`testEachCheckCanFail`, `testAProducerWithoutTestsFailsTheTestsCheck`, `testATestsDeclarationForAnotherVersionDoesNotCount`, `testAnUnchangedManifestHasNoProducersAndFails`, `testASmokeProducerMissingFromTheManifestFailsWhenNothingElseCanStandInForIt`, `testARenamedProducerIsRunWhenItIsTheOnlyOneAddedOrChanged`, `testAFailingSmokeRunIsRecordedWithItsReason`, `testASmokeRunnerThatThrowsFailsTheCheck`)
- **Strings:** inline, quoted
- **VS Code:** Same.
- **Acceptance:** The eight tests as vitest tests.
- **Owner:** C8
- **Plan status:** Same

### IMP-14 The smoke run
- **Feature:** The smoke runner follows the runner setting (RUN-01), on the worktree. acadus-exp: `AcadusExpRunner` rooted at the worktree with the plan's target (else the producer's, else the default) and the plan's `params`; passes when exit 0, not cancelled, not timed out, and no failure code; the message is the run id; a failure message is `run <id>: <last stderr line or failure code or "exit code <n>">` cut to 500 characters; a missing acadus-exp fails the check with the missing text. Built-in: refused with the reasons of RUN-04 (command producer: "The built-in runner runs Python scripts only, and '<id>' runs a <kind> command. Select acadus-exp as the runner in Settings > Tools > Acadus."; plan params: "The built-in runner does not take parameters, and the plan's smoke configuration has <keys>. Select acadus-exp as the runner in Settings > Tools > Acadus, or remove the parameters from the plan."), otherwise it runs the script in the worktree with the producer's interpreter or the configured one or `python3`/`python` ("No Python interpreter was found for the built-in runner."), `ACADUS_PROJECT_ROOT` set to the worktree, the producer's `cwd`, `args` and `env`, under the execution timeout (at least 1 s; "The smoke run did not finish in <s> s (the execution timeout)."); it keeps no fingerprinted record of its own; the message names the newest `.acadus/runs/<producer>*.json` written since the start when there is one ("built-in runner, exit code 0, no run record" otherwise); a missing script: "The script <script> of '<id>' does not exist in the worktree."; cancelled: "The smoke run was cancelled."; start failure: "The smoke run could not start: <e>".
- **Kotlin:** `implementation/SmokeRunner.kt`, `adapters/exp/AcadusExpRunner.kt`
- **Tests:** SmokeRunnerTest (all six)
- **Strings:** inline, quoted
- **VS Code:** Same; the built-in branch uses the shared process runner.
- **Acceptance:** The six tests as vitest tests with the fake acadus-exp.
- **Owner:** C8
- **Plan status:** Same

### IMP-15 Implement (UI flow)
- **Feature:** "Implement Plan..." (description "Start an agent on an approved plan, on its own branch and worktree"; chooser over approved plans) asks first, titled "Implement plan": "Start an agent on plan <id>?\n\nBranch: acadus/<id>\nWorktree: <path>\nLimits: <minutes> minutes, <cost> USD (where the engine can enforce it).\nThe agent works only in the worktree, never pushes or merges, and you review the diff afterwards." plus "\n\nThe plan file is not committed. Acadus will commit it first so the branch has it." when needed. Yes starts a cancellable task "Implementing <id>" with the text "Preparing the branch and worktree" then "The agent is working on <id>"; cancelling cancels the job and marks the record abandoned. The outcome notification (title "Acadus implementation"): abandoned "Implementation <id> was cancelled and marked abandoned. The worktree is at <path>.", done "Implementation <id> is done: all checks passed on branch <branch>.", failed "Implementation <id> failed: <check> <status> (<message cut to 160>); ..." plus the warnings, each on its own line; type information when done, warning otherwise; the action "Review the diff" unless abandoned. Then, when the agent returned a summary and drafts exist, the feedback dialog opens (IMP-17). Errors are error notifications.
- **Actions:** Acadus.Implementation.ImplementPlan
- **Kotlin:** `ui/implementation/ImplementationFlows.kt` (`implement`, `showOutcome`), `actions/implementation/ImplementationActions.kt`
- **Tests:** none
- **Strings:** inline, quoted
- **VS Code:** Command `acadus.implementation.implementPlan` (optional plan id argument); modal confirmation; `withProgress` notification with a Cancel button.
- **Acceptance:** With the fake engine, confirm the dialog: a branch `acadus/<id>` and a worktree exist, the notification says done or failed with the check names, and "Review the diff" is offered.
- **Owner:** E6
- **Plan status:** Same

## Feedback, review, merge

### IMP-16 Feedback drafts
- **Feature:** From the agent's summary the plugin drafts proposals and files nothing. If `revised_statement` is non-blank: one `ideation-edit` draft (statement the revised statement; rationale "Implementing plan <id> for <idea@n> changed what we know." plus " Assumption changed: <a>" per changed assumption and " Deviation from the plan: <d>" per deviation, space-joined). Otherwise each changed assumption becomes an `ideation-suggest` of type `assumption` (title the first line cut to 80 characters with "..."; rationale "Implementing plan <id> for <idea@n> showed this assumption differs from what the idea took for granted."). In both cases each `hard` item becomes an `ideation-suggest` of type `question` (rationale "Implementing plan <id> for <idea@n> found this hard; it may be worth recording as an open question."). An empty summary drafts nothing. Note: `docs/implementation.md` says a changed assumption always becomes a suggestion; the code only does so when there is no revised statement (see Unclear behaviour).
- **Kotlin:** `implementation/Feedback.kt`
- **Tests:** FeedbackTest (`testDraftsComeFromTheSummaryAndNothingIsFiled`, `testARevisedStatementBecomesOneEditWithTheChangesInItsRationale`, `testAnEmptySummaryDraftsNothing`, `testRunningTheImplementationNeverFiles`)
- **Strings:** the rationale texts above
- **VS Code:** Same pure function.
- **Acceptance:** The four tests as vitest tests.
- **Owner:** C8
- **Plan status:** Same

### IMP-17 Feedback dialog
- **Feature:** Dialog "Feed what was learned back to the idea" (OK "File selected"): the notice "These go to acadus-kb as proposals. A person accepts or drops each one there; nothing changes the idea until then."; per draft a checkbox ("Edit of <idea id> (statement)" or "Suggest a <type>", checked), for suggestions an editable "Title", an editable "Statement" ("New statement" for an edit), and an editable "Why". Only checked drafts with a non-blank statement are returned, with the edited text. Nothing is sent until the button is pressed. Confirmed drafts are filed in a task "Filing proposals", then notification "Filed <n> proposal(s) in the knowledge base for a person to accept or drop."
- **Kotlin:** `ui/implementation/FeedbackDialog.kt`, `ui/implementation/ImplementationFlows.kt` (`feedback`)
- **Tests:** none
- **Strings:** inline, quoted
- **VS Code:** A webview form (E5 kit) listing the drafts with editable fields and checkboxes; the primary button "File selected".
- **Acceptance:** Uncheck one of two drafts and edit the other's statement: only the edited one is filed with the new text.
- **Owner:** E5
- **Plan status:** Same

### IMP-18 Filing feedback
- **Feature:** `file(drafts)` runs, per draft, `acadus-kb ideation propose-edit <idea> --rationale=<r> --statement=<s>` or `ideation suggest --type=<t> --title=<l> --statement=<s> --rationale=<r>` (type blank means `question`), every value as `--flag=value`. If acadus-kb answers that it does not know who is acting (text contains "who is acting"), the command is repeated once with `--user=<git config user.email of the project>`; with no email the refusal stands. A refusal stops the filing and throws "Filing the proposal '<label or idea id>' failed: <reason>" (proposals already filed stay filed). A draft with no proposal id or `filed: false` (a duplicate the KB dropped) is left out of the returned list. The returned ids are appended (de-duplicated) to the record's `suggestions` in the checkout that holds the record (worktree first, then the project) and committed with "Record the suggestions filed for implementation <id>". An agent calls the tool without `confirm: true` to get the drafts only; with it the IDE still asks unless brave mode is on.
- **Kotlin:** `implementation/Feedback.kt`, `engine/kb/KnowledgeBaseService.kt` (`fileSuggestion`, `fileEdit`), `implementation/ImplementationService.kt` (`recordSuggestions`)
- **Tests:** FeedbackTest (`testFilingUsesTheKbToolsAndRecordsTheIds`, `testADuplicateTheKbDroppedHasNoIdAndIsNotRecorded`, `testWhenAcadusKbDoesNotKnowWhoIsActingTheProjectsGitEmailIsPassed`, `testAFailingFilingNamesTheProposal`)
- **Strings:** inline, quoted
- **VS Code:** Same.
- **Acceptance:** The four tests as vitest tests with `FakeAcadusKb`.
- **Owner:** C8
- **Plan status:** Same

### IMP-19 Review the implementation
- **Feature:** "Review Implementation..." (description "Open the branch diff against the commit it started from"; chooser over plans that have a record) finds the newest record of the plan in the worktree first, then the project, takes the tip as the branch's resolved commit (else the record's head; else the warning "The branch <b> is gone."), and opens one diff per changed file between `base_commit` and the tip, excluding `.acadus/implementations/` files, with the left title "Base <8 chars>" and the right "Branch <8 chars>". No record: warning "No implementation record for plan <id>."; no changes: warning "The branch has no changes against its base commit.". The same from the "Review the diff" notification action and the plan banner.
- **Actions:** Acadus.Implementation.Review
- **Kotlin:** `ui/implementation/ImplementationFlows.kt` (`review`), `ui/implementation/ReviewDiff.kt`, `implementation/ImplementationService.kt` (`findRecord`)
- **Tests:** ImplementationFlowTest (`testMergeDetectionAndReview`, `testFindRecordSeesTheNewestRecordOfAPlan`)
- **Strings:** inline, quoted
- **VS Code:** Command `acadus.implementation.review`; per-file `vscode.diff` with a git content provider (`acadus-git:` scheme) or the multi-diff editor; Plan status: the plan says "review editor" for implementation review, so the diff may open in the E5 review editor in read-only mode (lead's decision).
- **Acceptance:** After a fake implementation that changes two files, the command opens two diffs with "Base" and "Branch" titles and no diff for the record file.
- **Owner:** E6
- **Plan status:** Same

### IMP-20 Mark plan implemented
- **Feature:** `isMerged(planId)`: the branch tip (resolved `acadus/<id>`, else the record's head) is an ancestor of the project's HEAD and is not the commit the implementation started from. "Mark Plan Implemented..." (description "Mark an approved plan implemented after its branch is merged"; chooser over approved plans) asks, when not merged, "The branch of plan <id> is not merged into the current branch. Mark the plan implemented anyway?" (titled "Mark plan implemented"); then sets the plan's status to `implemented` (rewriting the plan file) and notifies "Plan <id> is marked implemented."; failures are error notifications. The agent tool refuses until a merge is detected unless `force` is set (agents.md).
- **Actions:** Acadus.Implementation.MarkImplemented
- **Kotlin:** `ui/implementation/ImplementationFlows.kt` (`markImplemented`), `implementation/ImplementationService.kt` (`isMerged`), `implementation/PlanService.kt` (`setStatus`)
- **Tests:** ImplementationFlowTest (`testMergeDetectionAndReview`), FeedbackTest (`testListPlansAndMarkImplemented`)
- **Strings:** inline, quoted
- **VS Code:** Command `acadus.implementation.markImplemented`; modal confirmation.
- **Acceptance:** After merging the fake branch, the command marks the plan with no question; before merging it asks the warning question.
- **Owner:** E6
- **Plan status:** Same

### IMP-21 Offering "Mark plan implemented" after a merge
- **Feature:** The plugin watches the project's git repository (any repository change); on each change, on a pooled thread, for every approved plan that has a record and has not been offered in this session, it checks `isMerged` and, if true, notifies "The branch of plan <id> is merged." (title "Acadus implementation") with the action "Mark plan implemented" (expires on click, runs IMP-20). Each plan is offered at most once per IDE session whether or not it was merged at the first check.
- **Kotlin:** `ui/implementation/ImplementationStartup.kt`, `ui/implementation/ImplementationFlows.kt` (`offerMerged`)
- **Tests:** none
- **Strings:** inline, quoted
- **VS Code:** Subscribe to the Git extension's repository state change event when available (`vscode.git` API `repository.state.onDidChange`), else a debounced watcher on `.git/HEAD` and `.git/refs/heads`; keep the once-per-plan-per-session set in memory. The Kotlin offers each plan once even when the first check says "not merged"; record this in PORT_NOTES if the port offers again after a later merge.
- **Acceptance:** Merge the implementation branch from a terminal: within a few seconds the notification appears once and not again on the next repository change.
- **Owner:** E6
- **Plan status:** Same

## Editor surfaces

### IMP-22 Plan file banner
- **Feature:** A banner at the top of `.acadus/plans/<id>.md` (a file with extension `md` whose parent path ends in `.acadus/plans`, that parses; otherwise none). Draft: info, "Draft plan for <idea@n>. Edit it, then approve it." with links "Approve plan" and "Idea trajectory". Approved: success, "Approved plan for <idea@n>." with "Implement plan", "Review the diff", "Mark plan implemented", "Idea trajectory". Implemented or abandoned: info, "Plan for <idea@n> (<status>)." with "Idea trajectory".
- **Kotlin:** `ui/implementation/PlanEditorNotification.kt`
- **Tests:** none
- **Strings:** inline, quoted
- **VS Code:** CodeLens on line 1 of the plan file with the same texts as lens titles (one lens for the text line with no command, then one lens per action), per the plan's "CodeLens on the first line; VS Code has no editor banner API"; refresh on file change.
- **Acceptance:** A draft plan shows the lens row "Draft plan for <idea@n>. Edit it, then approve it. | Approve plan | Idea trajectory"; after approval the row switches to the approved set.
- **Owner:** E6
- **Plan status:** Changed

### IMP-23 Implementation record banner
- **Feature:** A banner on `.acadus/implementations/<id>.json` (when the record parses): "Implementation of plan <plan> for <idea>@<version> (<state>)." with the link "Idea trajectory".
- **Kotlin:** `ui/implementation/ImplementationRecordNotification.kt`
- **Tests:** none
- **Strings:** inline, quoted
- **VS Code:** CodeLens on line 1 of the record file.
- **Acceptance:** Opening a record shows the lens with the state; "Idea trajectory" opens the panel.
- **Owner:** E6
- **Plan status:** Changed

## Prompt templates and the record format

### IMP-24 Prompt templates `plan/v1` and `implement/v1`
- **Feature:** The two prompt files `prompts/plan/v1.txt` and `prompts/implement/v1.txt` (and `prompts/index.properties` with `plan=1`, `implement=1`) are copied unchanged. `render` replaces each `{{name}}` (`[A-Za-z][A-Za-z0-9_]*`) with the given value, inserted as is and never searched again; a placeholder without a value is an `IllegalArgumentException` "Prompt template <id> v<n> needs a value for {{<name>}}". Released versions never change; a new wording is a new version file and the index moves. `implement` uses exactly the placeholders `plan_id idea_ref branch base_commit idea_id idea_version`; `plan` uses `idea_id idea_type idea_version idea_status idea_statement grounding trajectory manifest languages`. The implement text states the rules a test checks: work only in the current directory, small steps, no Co-Authored-By or mention of an AI in commits, never push or merge, never touch `.acadus/runs/`, `.acadus/implementations/` or the manuscript, declare producers with `tests: idea@version`, run the smoke configuration through acadus-exp, a final JSON with `summary`, `deviations`, `assumptions_changed`, `hard`, `revised_statement`; neither text contains an em dash, an en dash, or " -- ".
- **Kotlin:** `agents/PromptTemplates.kt`, resources `prompts/plan/v1.txt`, `prompts/implement/v1.txt`, `prompts/index.properties`
- **Tests:** PromptContentTest (all three), PromptTemplatesTest
- **Strings:** the prompt files themselves
- **VS Code:** Bundled resources copied unchanged (brief rule 7); loaded from the extension's `resources/prompts/`.
- **Acceptance:** The three content tests as vitest tests against the copied files; `render` with a missing value throws the message above.
- **Owner:** C8
- **Plan status:** Same

### IMP-25 Implementation record read and write
- **Feature:** `ImplementationRecord` fields: `format`, `id`, `plan`, `idea{idea,version,kb?}`, `agent{job_id,engine,model|null}`, `branch`, `base_commit`, `head_commit|null`, `producers[]`, `checks[{check,status,message|null}]`, `suggestions[]` (default empty), `state` (`running|done|failed|abandoned`), `created_at`, `ended_at|null`. The reader ignores unknown keys and returns null for a file that does not decode; `all(base)` reads `.acadus/implementations/*.json`, newest first by `created_at`. The writer encodes pretty JSON with every default and every null written, a trailing newline, via `<id>.json.tmp` replaced over `<id>.json`. Check names used: `manifest-valid`, `producer-declares-tests`, `smoke-run`. Commit ids are always full.
- **Kotlin:** `implementation/ImplementationRecord.kt`
- **Tests:** ImplementationFlowTest (`testSchemaCheckCatchesAnInvalidRecord`, `testFindRecordSeesTheNewestRecordOfAPlan`)
- **Strings:** none
- **VS Code:** `zod` schema plus the copied JSON Schema in tests; acadus-exp reads these files, so the byte form (key order as above) should match the Kotlin output.
- **Acceptance:** A record written by the port validates against acadus-exp's `implementation-1.schema.json` and is read back equal; a record from the Kotlin plugin round-trips without change.
- **Owner:** C8
- **Plan status:** Same

### IMP-26 Implementation settings
- **Feature:** Settings group "Implementation": "Worktree folder" (project; empty means `<project parent>/.acadus-worktrees/<project>/`; comment "Where each implement job gets its own git worktree, outside the project. Empty means <project parent>/.acadus-worktrees/<project>/."), "Time limit (minutes)" (1 to 1440, default 60), "Cost limit (USD)" (default 10.0; "Passed to engines that can enforce a cost cap. Other engines are limited by the time limit."), and three checkboxes: "The IDE's Acadus tools (when the IDE's MCP server is running)", "acadus-kb, read-only: reading the idea and its grounding", "acadus-exp, to run the smoke configuration" (all default on).
- **Kotlin:** `settings/ImplementationSettingsGroup.kt`, `settings/AcadusSettings.kt`, `settings/AcadusProjectSettings.kt`
- **Tests:** none for this group (ImplementationFlowTest `testMcpServersFollowTheSettings` covers the three toggles)
- **Strings:** inline, quoted
- **VS Code:** Settings contributions (keys in `settings.md`); the time and cost limits are user scoped, the worktree folder is resource scoped.
- **Acceptance:** The settings exist with the defaults; an empty worktree folder resolves to the sibling `.acadus-worktrees` path.
- **Owner:** E1
- **Plan status:** Same

## Unclear behaviour

- `implementation/Feedback.kt` against `docs/implementation.md`: the page says "a changed assumption becomes an `ideation-suggest` of type `assumption`", but the code drafts those suggestions only when the agent gave no `revised_statement`; with one, the assumptions go into the edit's rationale. The tests (`FeedbackTest`) decide; the port keeps the code.
- `implementation/ImplementationService.kt` (`prepare`): the record's `agent.job_id` is the id of a placeholder `AgentJob` created before the real job (`jobPlaceholder.copy(...)` keeps the id), so the record names the job that will run; the code does not show whether `AgentJob.id` is stable across `copy`.
- `ui/implementation/ImplementationFlows.kt` (`offerMerged`): the once-per-session set is filled before `isMerged` is evaluated, so a plan that is not merged at the first repository event is never offered again in that session. This looks unintended.
- `implementation/ImplementationService.kt` (`finalize`): `leftovers` is assigned and the following `if (!leftovers) { }` has an empty body; the warning for a failed leftover commit that the variable suggests is not produced.
- `docs/implementation.md`: it says Acadus "commits changes the agent left uncommitted before the checks, in a commit named after the implementation"; the code names it "Commit the remaining changes of implementation <id>".
