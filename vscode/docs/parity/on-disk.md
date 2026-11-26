# On-disk inventory

Every file and folder the Acadus plugin (acadus-plugin 0.2.0, commit d4e8d2c) reads or writes, in a project, in the user's home, in OS cache folders and in the IDE's own configuration. Each entry says who owns the format, who writes it, and whether the VS Code extension must share it with PyCharm.

Rules that apply to the whole file:

- Everything under `.acadus/` and `acadus.conf` (project and home) is shared between the two IDEs. The VS Code extension must read what PyCharm wrote and write what PyCharm can read. Where byte-for-byte equality is required, the entry says so.
- IDE-specific state (`.idea/*.xml`, the IDE `options/*.xml`, the IDE password safe) is never read or written by VS Code (decision D1). The VS Code forms are `acadus.*` settings, workspace state, global state and SecretStorage. `settings.md` lists every key.
- Paths in the Kotlin column are relative to `src/main/kotlin/com/jetbrains/acadus/`.
- JSON written with kotlinx.serialization (`graph.json`, `latex-state.json`, `zotero-references.json`, `agent-jobs/*.json`, `implementations/*.json`) uses pretty printing with four-space indents. Properties equal to their default are left out unless the writer sets `encodeDefaults = true` (agent job records and implementation records do; `graph.json` does not). A reader must accept both.
- Owners use the workstream IDs of `docs/port-plan.md`.

## Project files shared between IDEs (`.acadus/` and neighbours)

### DSK-01 The `.acadus/` folder as the enablement signal
- **Feature:** A folder is an Acadus project when `.acadus/` exists (`AcadusProjectDetector.isEnabled`). Background work (graph rebuilds, staleness passes, focus refreshes, run resuming) starts only when `.acadus/manifest.yaml` exists (`hasManifest`), since the graph cache creates a bare `.acadus/` by itself. The init prompt appears only for folders without `.acadus/` that hold both a `.py` and a `.tex` file within depth 3.
- **Kotlin:** `engine/AcadusProjectDetector.kt`, `startup/AcadusStartupActivity.kt`, `startup/AcadusActivationListener.kt`
- **Tests:** `PerformanceGuardsTest`, `GetStartedPanelTest`, `ProjectScaffolderTest`
- **Strings:** none (notification texts are literals in `AcadusStartupActivity.kt`)
- **Path:** `<project>/.acadus/`, `<project>/.acadus/manifest.yaml`
- **Format and owner:** folder layout owned by acadus-plugin, with acadus-exp owning `runs/`, `jobs/`, `exports/` and `experiments/` contents
- **Written by:** plugin, acadus-exp
- **Read by:** plugin, acadus-exp (finds the project root by the folder that holds `.acadus/`), acadus-kb
- **Shared between IDEs:** yes
- **VS Code:** activate on `workspaceContains:.acadus/manifest.yaml` plus explicit commands; the bare-folder rule is kept for the init prompt and for deciding whether Initialize is offered
- **Acceptance:** open a folder with only `.acadus/graph.json`: no background staleness work and no activation; add a manifest: the Acadus views populate; open a folder with `.py` and `.tex` but no `.acadus/`: the init notification appears once, and "Don't ask for this project" suppresses it for that workspace
- **Owner:** E1
- **Plan status:** Same

### DSK-02 `.acadus/manifest.yaml`
- **Feature:** The producer and artifact declarations, version 1 or 2 (`version`, optional `project`, `producers[]` with `id`, `script` or `run`, `interpreter`, `args`, `env`, `cwd`, `inputs`, `artifacts`, `values`, `tests`, `params`, `params_style`, `target`). The plugin reads it with SnakeYAML. Writes (Declare Artifact, Register Producer, experiment promotion, `repointArtifact`) merge into the parsed document, keep unknown keys, and dump the whole document again with block style and indent 2, so YAML comments and original quoting are not preserved. A new id that collides gets a `_2`, `_3` suffix and a reported problem. A manifest that cannot be read as a mapping is never overwritten (`ManifestUnreadableException`). The write goes to `manifest.yaml.tmp` and moves over the target atomically, then rebuilds the graph.
- **Kotlin:** `engine/ArtifactManifestParser.kt`, `engine/ManifestWriteService.kt`, `engine/ProjectScaffolder.kt` (skeleton), `model/ProvenanceModel.kt`, `engine/ExperimentPromotion.kt`
- **Tests:** `ManifestParserTest`, `ManifestV2Test`, `ManifestWriteServiceTest`, `ProjectScaffolderTest`, `src/test/testData/manifest/*`
- **Strings:** `provenance.*`; manifest problems are literals
- **Path:** `<project>/.acadus/manifest.yaml`
- **Format and owner:** YAML; the plugin owns version 1, acadus-exp owns version 2 (`acadus-exp/docs/manifest.md`)
- **Written by:** user, plugin (ManifestWriteService), agents, acadus-exp (`emit-manifest`)
- **Read by:** plugin, acadus-exp, acadus-kb (project name through exports)
- **Shared between IDEs:** yes. The comment-dropping dump is existing PyCharm behaviour that the port keeps (record in `PORT_NOTES.md`); the VS Code writer must produce documents that SnakeYAML reads identically and may differ in whitespace.
- **VS Code:** same file; the scaffold skeleton is the 17-line commented template of `ProjectScaffolder`
- **Acceptance:** Declare an artifact in VS Code on a manifest with comments and an unknown key: the unknown key survives and the file reopens in PyCharm; a collision gets `_2` and a notification; a manifest containing a list at top level is left unchanged with an error message
- **Owner:** C2
- **Plan status:** Same

### DSK-03 Manifest JSON Schema (bundled)
- **Feature:** `resources/schemas/acadus-manifest.schema.json` validates `.acadus/manifest.yaml` in the IDE (file match: path ends with `.acadus/manifest.yaml`). Completion of manifest keys comes from `ManifestCompletionContributor`.
- **Kotlin:** `settings/AcadusManifestSchemaProviderFactory.kt`, `completion/ManifestCompletionContributor.kt`
- **Tests:** `ManifestParserTest` (schema check helper `JsonSchemaCheck`)
- **Strings:** none
- **Path:** plugin resource `/schemas/acadus-manifest.schema.json`
- **Format and owner:** JSON Schema; acadus-plugin
- **Written by:** plugin build
- **Read by:** IDE JSON schema service
- **Shared between IDEs:** the schema file is bundled in both; copy unchanged (rule 7 of the brief)
- **VS Code:** bundled in the extension; registered through `contributes.yamlValidation` when Red Hat YAML is installed (D9), read by the own diagnostics otherwise
- **Acceptance:** with Red Hat YAML installed, a manifest with an unknown `kind` shows a schema error; without it, the own diagnostics report the same error
- **Owner:** E2
- **Plan status:** Changed

### DSK-04 `.acadus/acadus.conf` (project layer)
- **Feature:** Committed HOCON with non-secret settings: `acadus.ai.*`, `acadus.agents.*`, `acadus.knowledge-base.path`. Scaffolded with a commented template. An `acadus.ai.http.api-key` in this file is removed from the effective config and triggers the warning notification "Acadus: api-key found in .acadus/acadus.conf". The knowledge base link action edits it as text: a line `acadus.knowledge-base.path = "<relative>"` replaces an existing dotted line or is appended (a later key wins in HOCON). A parse error makes the whole layer empty without a message.
- **Kotlin:** `settings/AcadusConfig.kt`, `engine/ProjectScaffolder.kt`, `engine/kb/KnowledgeBaseService.kt` (`writeProjectPath`, `withKnowledgeBasePath`)
- **Tests:** `AcadusConfigLayeringTest`, `AgentRoleConfigFileTest`, `AiRewriteFallbackTest`, `KnowledgeBaseServiceTest`
- **Strings:** the api-key warning is a literal in `AcadusConfig.kt` (title and body)
- **Path:** `<project>/.acadus/acadus.conf`
- **Format and owner:** HOCON (Typesafe Config); acadus-plugin
- **Written by:** user, plugin (scaffold, KB link), agents
- **Read by:** plugin; reloaded when its modification time changes
- **Shared between IDEs:** yes, byte-compatible: the VS Code extension must edit it with the same line-replacement rule and never reformat it
- **VS Code:** same file; HOCON reader per spike R2; the `.acadus/acadus.conf` file watcher invalidates the config cache
- **Acceptance:** put `acadus.ai.http.api-key = "x"` in the project file: a warning appears and the key is not used; link a KB folder inside the project: only the `acadus.knowledge-base.path` line changes
- **Owner:** C4
- **Plan status:** Same

### DSK-05 `~/.acadus/acadus.conf` (user layer)
- **Feature:** Per-user HOCON on the machine. It is the only file that may hold `acadus.ai.http.api-key`, which `resolveApiKeyGlobal` reads after the two environment variables and before the password safe. Values from this layer and the project layer are "explicit" and beat the IDE settings (`layered`); the bundled `reference.conf` comes last.
- **Kotlin:** `settings/AcadusConfig.kt` (`userConfFile`)
- **Tests:** `AcadusConfigLayeringTest`
- **Strings:** none
- **Path:** `$HOME/.acadus/acadus.conf` (`System.getProperty("user.home")`)
- **Format and owner:** HOCON; acadus-plugin
- **Written by:** user only
- **Read by:** plugin
- **Shared between IDEs:** yes
- **VS Code:** same path (`os.homedir()`); not under `globalStorage`
- **Acceptance:** with `provider = "http"` in the user file and nothing in the project file, rewrites use the HTTP backend; deleting the file returns to the settings value
- **Owner:** C4
- **Plan status:** Same

### DSK-06 `reference.conf` (bundled defaults)
- **Feature:** Shipped defaults: `acadus.ai.provider = "http"` (never consulted as an effective provider, since only an explicit override counts), `acadus.ai.context = "sentence"`, `acadus.ai.http.{base-url "", model "openai/gpt-4o-mini", temperature 0.2, max-tokens 400, request-timeout-seconds 60}`, `acadus.ai.claude-cli.{executable-path "claude", model "", request-timeout-seconds 60}`, `acadus.knowledge-base.path = "literature"`. `acadus.agents.*` is documented in comments and deliberately absent.
- **Kotlin:** `resources/reference.conf`, `settings/AcadusConfig.kt`
- **Tests:** `AcadusConfigLayeringTest`
- **Strings:** none
- **Path:** plugin resource `/reference.conf`
- **Format and owner:** HOCON; acadus-plugin
- **Written by:** plugin build
- **Read by:** plugin
- **Shared between IDEs:** bundled in both; copy unchanged
- **VS Code:** bundled resource of `packages/core`
- **Acceptance:** the effective config of an empty project returns the values above; `resolveHttpBaseUrl("")` is empty
- **Owner:** C4
- **Plan status:** Same

### DSK-07 `.acadus/graph.json` (fingerprint cache)
- **Feature:** The provenance graph cache: `{"producers": [...], "bindings": [...], "fingerprints": {producerId: {producerId, inputsHash, outputsHash{artifactId: hash}, producedAtCommit, producedAtIso, producedDirty, fingerprintVersion}}}`, camelCase keys, default-valued properties omitted (`producedDirty` false and `fingerprintVersion` 1 are absent). Only the fingerprints are read back; producers and bindings are recomputed. Entries are decoded one by one. When any entry is unreadable or the file is not JSON, the file is copied to `graph.json.corrupt`, a manifest problem is added ("`.acadus/graph.json` could not be fully read because ..."), and artifacts whose fingerprints were lost show as never produced. Saves write `graph.json.tmp` then move with replace and atomic move; a failed save deletes the temporary file silently.
- **Kotlin:** `engine/ProvenanceGraphService.kt`, `model/ProvenanceModel.kt`, `startup/AcadusVfsListener.kt` (ignores its own changes)
- **Tests:** `ProvenanceGraphServiceTest`, `StalenessDetectorTest`, `PerformanceGuardsTest`
- **Strings:** problem text is a literal
- **Path:** `<project>/.acadus/graph.json`, `.acadus/graph.json.tmp`, `.acadus/graph.json.corrupt`
- **Format and owner:** JSON; acadus-plugin (hash rules owned by acadus-exp `docs/run-format.md`, version 2)
- **Written by:** plugin
- **Read by:** plugin
- **Shared between IDEs:** yes, and git-ignored. A VS Code write must be readable by PyCharm and the reverse; fingerprints of version 1 and 2 coexist and are verified under the rules that wrote them.
- **VS Code:** same file, same schema; hash rules from C1
- **Acceptance:** regenerate in PyCharm, open in VS Code: nothing is stale; truncate the file: VS Code shows the corrupt-cache problem, writes `graph.json.corrupt`, and recovers after Regenerate
- **Owner:** C2
- **Plan status:** Same

### DSK-08 `.acadus/latex-state.json` (compile state)
- **Feature:** `{"compile_inputs_hash", "compiled_at_iso", "pdf_path"}` written after a successful compile. `isPdfCurrent` compares the SHA-256 of the include closure bytes (plus the generated values file) with it, which decides whether "PDF out of date" is shown. A parse error counts as no state. Written without a temporary file.
- **Kotlin:** `engine/latex/LaTeXPdfSyncService.kt`
- **Tests:** `LaTeXCompilationTest`, `LaTeXPropagationTest`
- **Strings:** notification texts are literals in `LaTeXPdfSyncService.kt`
- **Path:** `<project>/.acadus/latex-state.json`
- **Format and owner:** JSON, snake_case keys; acadus-plugin
- **Written by:** plugin
- **Read by:** plugin
- **Shared between IDEs:** yes (git-ignored). A hash computed differently by the two IDEs only causes one extra "out of date" notice, so equality is desirable, not required.
- **VS Code:** same file and key names
- **Acceptance:** compile in PyCharm, open in VS Code: no "out of date" notice; edit an included file: notice appears
- **Owner:** C3
- **Plan status:** Same

### DSK-09 `.acadus/runs/<run id>.json` (run records)
- **Feature:** One record per producer run, run record version 2 (`schema_version`, `runner`, `state`, `state_history`, `producer_id`, `inputs_hash`, `outputs_hash`, `fingerprint_version` and the rest of `acadus-exp/docs/run-format.md`). The built-in runner claims the id by creating the empty file with `createNewFile` (`<producer id>-<UTC yyyy-MM-dd'T'HH-mm-ss-SSS>`, plus `-2`, `-3` on collision), writes a `running` record, and replaces it atomically when the run ends (temporary file `.<name>.<random>.tmp` in the same folder, then atomic move). Empty placeholders are skipped by readers and deleted when the run died first. Version 1 records read with documented defaults and are never rewritten. Keys the plugin does not know are kept on rewrite.
- **Kotlin:** `model/RunRecords.kt`, `model/RunRecord.kt`, `adapters/ExecutionService.kt` (`uniqueRunPrefix`), `engine/runformat/*`, `engine/ArtifactManifestParser.kt`
- **Tests:** `RunRecordsTest`, `RunFormatFixturesTest`, `ExecutionServiceTest`, `FingerprintServiceTest`
- **Strings:** none
- **Path:** `<project>/.acadus/runs/<run id>.json`
- **Format and owner:** JSON, owned by acadus-exp (`docs/run-format.md`); fixtures under `src/test/testData/run-format/` are copied and never edited
- **Written by:** plugin built-in runner, acadus-exp, scripts through `acadus_exp.artifact`
- **Read by:** plugin, acadus-exp, acadus-kb (through exports)
- **Shared between IDEs:** yes, byte-compatible with the fixtures
- **VS Code:** same file and rules; C1 owns the hashes
- **Acceptance:** the run-format fixture cases pass in vitest; a run started in VS Code appears in PyCharm's Runs tab with the same state and hashes; two simultaneous runs of one producer never share an id
- **Owner:** C1
- **Plan status:** Same

### DSK-10 `.acadus/runs/<run id>.out` and `.err` (run logs)
- **Feature:** The exact bytes the command wrote to stdout and stderr, redirected straight into files by the built-in runner; the record's `stdout_hash` and `stderr_hash` are hashes of these bytes. A stream that wrote nothing has no file. acadus-exp's logs live in the same place. Readers refuse names with a path separator (`readRunLog`).
- **Kotlin:** `adapters/ExecutionService.kt`, `adapters/exp/RunWatcher.kt` (`readRunLog`), `ui/AcadusToolWindowFactory.kt`
- **Tests:** `ExecutionServiceTest`, `AcadusExpRunnerTest`, `RunRecordDisplayTest`
- **Strings:** none
- **Path:** `<project>/.acadus/runs/<run id>.out`, `.err`
- **Format and owner:** raw bytes; acadus-exp `run-format.md`
- **Written by:** runner
- **Read by:** plugin (Runs view, failure notifications)
- **Shared between IDEs:** yes
- **VS Code:** same; the child process output goes to the files, not through the extension host
- **Acceptance:** a producer that prints non-UTF-8 bytes leaves a log whose SHA-256 equals `stdout_hash`; a silent producer leaves no `.out`
- **Owner:** C1
- **Plan status:** Same

### DSK-11 `.acadus/jobs/<run id>.json` (detached run handles)
- **Feature:** acadus-exp writes a handle for each detached run. The plugin only tests whether any `*.json` exists (`hasJobFiles`), which gates the resume-on-open path; the runs themselves come from `acadus-exp runs --active`, falling back to `status`. A `lost` run is shown, not followed.
- **Kotlin:** `adapters/exp/RunMonitorService.kt`, `adapters/exp/RunWatcher.kt`
- **Tests:** `RunMonitorServiceTest`, `AcadusExpRunnerTest`
- **Strings:** notification texts in `ui/AcadusNotifications.kt`
- **Path:** `<project>/.acadus/jobs/<run id>.json`
- **Format and owner:** JSON; acadus-exp (`runstore`)
- **Written by:** acadus-exp
- **Read by:** acadus-exp, plugin (existence only)
- **Shared between IDEs:** yes
- **VS Code:** same check on activation, off the activation path
- **Acceptance:** start a detached run in PyCharm, close it, open the folder in VS Code: the run is followed again and the result is propagated when it ends
- **Owner:** C5
- **Plan status:** Same

### DSK-12 `.acadus/exports/<run id>.json` and `.acadus/exports/<experiment id>/`
- **Feature:** `acadus-run/2` (or `/1`) exports for acadus-kb, written atomically, at most 1,000,000 bytes (`TOO_LARGE` refusal). Built from the run record alone. Experiment exports go to `.acadus/exports/<experiment id>/` (bundle and per-run files) through `acadus-exp experiment export`, after which the recorder runs the printed `acadus-kb ideation result add` command.
- **Kotlin:** `engine/RunExportService.kt`, `engine/ExperimentResultRecorder.kt`, `adapters/exp/ExperimentService.kt`
- **Tests:** `RunExportServiceTest`, `ExperimentResultRecorderTest`
- **Strings:** refusal codes in `RunExportService.kt`
- **Path:** `<project>/.acadus/exports/...`
- **Format and owner:** JSON; acadus-exp (`run-format.md`), read by acadus-kb
- **Written by:** plugin, acadus-exp
- **Read by:** acadus-kb
- **Shared between IDEs:** yes, byte-compatible with `src/test/testData/run-format/exports`
- **VS Code:** same
- **Acceptance:** export the same run from both IDEs: the files are identical; an oversized export is refused with `too-large`
- **Owner:** C1
- **Plan status:** Same

### DSK-13 `.acadus/agent-jobs/<job id>.json`
- **Feature:** A record per agent job: `schema "acadus-agent-job/1"`, `id`, `role`, `kind`, `engine`, `model`, `promptTemplateId`, `promptTemplateVersion`, `permissionProfile`, `workspace`, `mcpServers`, `status`, `startedAt`, `finishedAt`, `durationMs`, token counts, `costUsd`, `turns`, `changedFiles`, `transcript`, `error`. No prompt text, reply, key or token. Written through `<id>.json.tmp` and a move with replace. Records are local and git-ignored.
- **Kotlin:** `agents/AgentJobRecord.kt`, `agents/AgentService.kt`, `mcp/AgentsToolset.kt`
- **Tests:** `AgentServiceTest`, `AgentsOpsTest`
- **Strings:** none
- **Path:** `<project>/.acadus/agent-jobs/<job id>.json`
- **Format and owner:** JSON (camelCase, defaults and nulls handled as `encodeDefaults = true`, `explicitNulls = false`); acadus-plugin
- **Written by:** plugin
- **Read by:** plugin (`acadus_agent_jobs`, summaries)
- **Shared between IDEs:** yes
- **VS Code:** same file and schema
- **Acceptance:** a rewrite job in VS Code leaves a record that PyCharm's `acadus_agent_jobs` lists; the record contains no `sk-` string
- **Owner:** C4
- **Plan status:** Same

### DSK-14 `.acadus/agent-jobs/<job id>.summary.json`
- **Feature:** The implementing agent's structured summary (`summary`, `deviations`, `assumptions_changed`, `hard`, `revised_statement`), kept next to the job record so feedback to the idea can be drafted later. Local, not in git. Write failures are ignored.
- **Kotlin:** `implementation/ImplementationService.kt` (`saveSummary`, `loadSummary`)
- **Tests:** `ImplementationFlowTest`, `FeedbackTest`
- **Strings:** none
- **Path:** `<project>/.acadus/agent-jobs/<job id>.summary.json`
- **Format and owner:** JSON, snake_case; acadus-plugin
- **Written by:** plugin
- **Read by:** plugin
- **Shared between IDEs:** yes
- **VS Code:** same
- **Acceptance:** an implementation finished in PyCharm can have its feedback drafted in VS Code
- **Owner:** C8
- **Plan status:** Same

### DSK-15 `.acadus/experiments/<id>.yaml`
- **Feature:** Experiment definitions (producer, sweep parameters, seeds, `tests` naming an idea version). Read by the plugin through `acadus-exp experiment list` and, for the trajectory, parsed directly with SnakeYAML (the producer, the `tests` list). Selecting a file in the project view offers Idea Trajectory when it is under `.acadus/experiments/` and ends in `.yaml`.
- **Kotlin:** `adapters/exp/ExperimentService.kt`, `trajectory/ProjectSide.kt`, `trajectory/TrajectoryService.kt`, `engine/ExperimentValues.kt`, `actions/trajectory/TrajectoryActions.kt`
- **Tests:** `ExperimentServiceTest`, `TrajectoryJoinTest`, `ExperimentSupersessionTest`
- **Strings:** `ui/ExperimentsPanel.kt` empty text "An experiment is a file in .acadus/experiments/..."
- **Path:** `<project>/.acadus/experiments/<id>.yaml`
- **Format and owner:** YAML; acadus-exp (`docs/experiments.md`)
- **Written by:** user, agents, acadus-exp
- **Read by:** plugin, acadus-exp
- **Shared between IDEs:** yes
- **VS Code:** same
- **Acceptance:** an experiment file added in PyCharm appears in the Experiments view in VS Code with the same id and producer
- **Owner:** C5
- **Plan status:** Same

### DSK-16 `.acadus/experiments/<id>.state.json` and driver files
- **Feature:** acadus-exp's local experiment state. The plugin reads `invocation.state` and `invocation.ended_at` and `items[].state` to find experiments in flight (driver open, or any item `queued` or `running`) when a project opens, and `invocation.started_at` and `items` for the trajectory. acadus-exp also creates `.acadus/experiments/.gitignore`, a driver lock, a cancel marker and `<id>.log`; the plugin ignores those.
- **Kotlin:** `adapters/exp/ExperimentService.kt` (`experimentsInFlight`, `resumeInFlight`), `trajectory/ProjectSide.kt`
- **Tests:** `ExperimentServiceTest`, `TrajectoryJoinTest`
- **Strings:** none
- **Path:** `<project>/.acadus/experiments/<id>.state.json`
- **Format and owner:** JSON; acadus-exp
- **Written by:** acadus-exp
- **Read by:** plugin
- **Shared between IDEs:** yes
- **VS Code:** same; resume runs on a pooled worker after activation and only when the folder exists
- **Acceptance:** start an experiment in PyCharm, close the IDE, open VS Code: the experiment is followed and the Experiments view updates when it ends
- **Owner:** C5
- **Plan status:** Same

### DSK-17 `.acadus/experiments/<id>/aggregate.json`
- **Feature:** Aggregate numbers written by `acadus-exp experiment aggregate`. Value artifacts on the `<id>_summary` producer read it with selector `$.by_id.<configuration>.<metric>.<statistic>`. The superseded rule compares the artifact's origin with the aggregate and the runs.
- **Kotlin:** `engine/ExperimentValues.kt`, `engine/ExperimentPromotion.kt`, `inspection/LaTeXSupersededResultInspection.kt`
- **Tests:** `ExperimentPromotionTest`, `ExperimentSupersessionTest`
- **Strings:** `ExperimentPromotionException` messages
- **Path:** `<project>/.acadus/experiments/<id>/aggregate.json`
- **Format and owner:** JSON; acadus-exp
- **Written by:** acadus-exp
- **Read by:** plugin (selectors, promotion, supersession)
- **Shared between IDEs:** yes
- **VS Code:** same
- **Acceptance:** promote an aggregate statistic in VS Code; the manifest, the values file and the superseded warning behave as in PyCharm
- **Owner:** C5
- **Plan status:** Same

### DSK-18 `.acadus/experiments/<id>/runs/<run id>.json` (pinned run)
- **Feature:** When one run's number is promoted, the plugin writes a small JSON with `values` (pretty printed, trailing newline) and repoints the artifact at `$.values.<metric>`. `repointArtifact` later moves an artifact to the newest run when the user picks the fix for a superseded value.
- **Kotlin:** `engine/ExperimentPromotion.kt`, `engine/ExperimentValues.kt`, `engine/ManifestWriteService.kt`
- **Tests:** `ExperimentPromotionTest`
- **Strings:** none
- **Path:** `<project>/.acadus/experiments/<id>/runs/<run id>.json`
- **Format and owner:** JSON; acadus-plugin (path rule in `ExperimentPaths`)
- **Written by:** plugin
- **Read by:** plugin
- **Shared between IDEs:** yes, byte-compatible (same keys and pretty printing)
- **VS Code:** same
- **Acceptance:** pin a run in VS Code; PyCharm shows the value as promoted from that run
- **Owner:** C5
- **Plan status:** Same

### DSK-19 `.acadus/plans/<plan id>.md`
- **Feature:** Implementation plans: Markdown with YAML front matter (id, idea reference and version, status draft or approved or implemented or abandoned, approver, timestamps) and sections that include a fenced `yaml smoke` block (`producer`, `target`, `params`). Written by the plan job and edited by the user. The editor banner is shown only for `.md` files whose parent is `.acadus/plans`. An unquoted timestamp parses as a Date and is read back as an ISO instant.
- **Kotlin:** `implementation/Plans.kt`, `implementation/PlanService.kt`, `ui/implementation/PlanEditorNotification.kt`
- **Tests:** `PlanTest`, `ImplementationFlowTest`
- **Strings:** banner texts are literals in `PlanEditorNotification.kt`
- **Path:** `<project>/.acadus/plans/<plan id>.md`
- **Format and owner:** Markdown plus YAML; acadus-plugin (`docs/implementation.md`)
- **Written by:** plugin (plan job, approve, mark implemented), user
- **Read by:** plugin, agents
- **Shared between IDEs:** yes, committed to git
- **VS Code:** same file, same front matter; banner becomes a CodeLens on line 1
- **Acceptance:** a plan drafted in PyCharm can be approved and implemented from VS Code; `Plan.render()` output round-trips through the parser
- **Owner:** C8
- **Plan status:** Same

### DSK-20 `.acadus/implementations/<id>.json`
- **Feature:** The implementation record `acadus-implementation/1` (plan, idea reference, branch, base commit, agent job id, state, checks). Created on the branch in the worktree when the run starts, committed there, and updated at the end; written through `<id>.json.tmp`. The ID pattern is `impl-<slug>-<6 chars>`. Excluded from the branch's `git add -A` by pathspec (`:(exclude).acadus/implementations`) so the agent's commits cannot include it.
- **Kotlin:** `implementation/ImplementationRecord.kt`, `implementation/ImplementationService.kt`, `implementation/GitWork.kt`, `ui/implementation/ImplementationRecordNotification.kt`
- **Tests:** `ImplementationFlowTest`, `src/test/testData/implementation/implementation-1.schema.json`
- **Strings:** banner literals
- **Path:** `<project>/.acadus/implementations/<id>.json` (and the copy in the worktree)
- **Format and owner:** JSON, owned by acadus-exp (`docs/implementations.md`); the schema copy is never edited
- **Written by:** plugin
- **Read by:** plugin, acadus-kb, acadus-exp
- **Shared between IDEs:** yes, committed
- **VS Code:** same, validated against the copied schema in tests
- **Acceptance:** a record written by VS Code validates against `implementation-1.schema.json` and opens in PyCharm's trajectory
- **Owner:** C8
- **Plan status:** Same

### DSK-21 `.acadus/zotero-references.json`
- **Feature:** The tracked Zotero references: a JSON array of `{zoteroKey, citeKey, lastSyncedEntryText, libraryId (default "0"), libraryIsGroup (default false), libraryName (default "My Library")}`. It decides which `.bib` entries Acadus owns, so a manual edit of one is detected as a conflict (modified or deleted externally). A read error yields an empty list. Written with `writeText`, without a temporary file.
- **Kotlin:** `adapters/BibSyncService.kt`, `model/ZoteroModel.kt`
- **Tests:** `BibSyncServiceTest`
- **Strings:** `BibSyncOutcome` messages
- **Path:** `<project>/.acadus/zotero-references.json`
- **Format and owner:** JSON; acadus-plugin
- **Written by:** plugin
- **Read by:** plugin
- **Shared between IDEs:** yes, and committed (it is not in the scaffolded `.gitignore`)
- **VS Code:** same file; the VS Code writer must keep default-valued keys omitted or present consistently so a diff against PyCharm output stays small
- **Acceptance:** track a reference in VS Code, open in PyCharm: it is listed as tracked; edit its `.bib` entry by hand: conflict is reported in both
- **Owner:** C7
- **Plan status:** Same

### DSK-22 `.acadus/overleaf-shadow/` (shadow clone)
- **Feature:** A plain `git` repository (never an IDE VCS root) that mirrors the Overleaf remote and the files being synced. Pull fetches `main` into `refs/remotes/origin/main`, checks out `main`, and compares three snapshots (last-synced base from the commit stored as `overleafLastSyncedCommit`, remote, local) by SHA-256. Push copies the sync set into the clone, commits as `Acadus sync` (user `Acadus <acadus@local>`), and pushes `HEAD:main`. The token reaches git through an inline credential helper reading `ACADUS_OVERLEAF_TOKEN`; it is never in the URL or argv. Build byproducts (`.aux .log .fls .fdb_latexmk .out .toc .lof .lot .bbl .blg .bcf .run.xml .nav .snm .vrb .synctex.gz`, and a `.pdf` with a same-named `.tex`) are not synced. The sync root is the manuscript folder widened to a common ancestor that also holds the generated values file and figure artifacts that live outside it. `ensureShadowIgnored` appends `.acadus/overleaf-shadow/` to `.gitignore` on connect.
- **Kotlin:** `adapters/OverleafSyncAdapter.kt`, `adapters/OverleafUrlNormalizer.kt`, `startup/OverleafAutoPullScheduler.kt`, `ui/OverleafConflictFlow.kt`
- **Tests:** `OverleafSyncAdapterTest`, `OverleafUrlNormalizerTest`
- **Strings:** error literals in `OverleafSyncAdapter.kt`
- **Path:** `<project>/.acadus/overleaf-shadow/`
- **Format and owner:** git repository; acadus-plugin
- **Written by:** plugin (via the `git` CLI)
- **Read by:** plugin
- **Shared between IDEs:** yes. The base commit (`overleafLastSyncedCommit`) is IDE-specific state, though; see the Unclear section: without it every differing file counts as a conflict.
- **VS Code:** same folder; same `git` calls; the base commit is stored in workspace state, with a proposed recovery from the shadow clone's HEAD (a deliberate difference to record in `PORT_NOTES.md`)
- **Acceptance:** pull and push in PyCharm, then pull in VS Code: no spurious conflicts; a remote-only edit is applied; a two-sided edit opens conflict review; the token never appears in `ps` output or logs
- **Owner:** C7
- **Plan status:** Same

### DSK-23 `.acadus/migration-shadow/manuscript/`
- **Feature:** The preview copy of the manuscript used by Change Paper Template: copied, files of the new template swapped in, reconciled by an agent job, compile-checked, then diffed against the real manuscript. Deleted when a new preview starts, on discard and after apply. `ensureShadowIgnored` appends `.acadus/migration-shadow/` to `.gitignore` (also scaffolded).
- **Kotlin:** `engine/TemplateMigrationService.kt`, `engine/DirDiffUtil.kt`, `ui/TemplateMigrationReviewDialog.kt`
- **Tests:** `TemplateMigrationServiceTest`
- **Strings:** progress texts are literals
- **Path:** `<project>/.acadus/migration-shadow/manuscript/`
- **Format and owner:** a folder copy; acadus-plugin
- **Written by:** plugin
- **Read by:** plugin
- **Shared between IDEs:** yes, transient
- **VS Code:** same folder
- **Acceptance:** a migration preview leaves nothing outside `.acadus/migration-shadow/` until accepted; discard removes the folder
- **Owner:** C7
- **Plan status:** Same

### DSK-24 Compute configuration (acadus-exp, not read by the plugin)
- **Feature:** Targets are defined in `~/.config/acadus/compute.yaml` (or `$XDG_CONFIG_HOME/acadus/compute.yaml`), `.acadus/compute.yaml` (in git) and `.acadus/compute.local.yaml` (git-ignored). The plugin never opens them; it calls `acadus-exp targets list` and `targets check`. It adds an implicit `local` target when the list is empty.
- **Kotlin:** `adapters/exp/TargetCatalog.kt`, `adapters/exp/AcadusExpCli.kt`, `ui/TargetPicker.kt`
- **Tests:** `TargetCatalogTest`
- **Strings:** `ui/TargetPicker.kt` literals
- **Path:** see above
- **Format and owner:** YAML; acadus-exp (`docs/configuration.md`)
- **Written by:** user, acadus-exp
- **Read by:** acadus-exp
- **Shared between IDEs:** yes
- **VS Code:** no file access; same CLI calls
- **Acceptance:** with a two-target config, the target picker lists both and the last choice per producer is remembered
- **Owner:** C5
- **Plan status:** Same

### DSK-25 Generated values file (`acadus-values.tex`)
- **Feature:** Written at the project-relative path from the "generated values file path" setting (default `acadus-values.tex`). Content: a header `%% Generated by Acadus, do not edit manually`, `%% Last updated: <Instant.now()>`, a blank line, then one `\expandafter\def\csname acadus@<id>\endcsname{<value>}` line per value artifact that has a current value. Values are LaTeX-escaped (`\ % $ # & _ { } ~ ^`). Nothing is written when there are no values. Nested folders are created. The writer goes through the IDE document (so unsaved editor state is replaced) and writes UTF-8. It is also written before every compile when missing. `acadus.sty` loads only a file named `acadus-values.tex`, from the document folder or one level up; any other path needs a manual `\input`. The timestamp line makes the file non-reproducible by design.
- **Kotlin:** `engine/latex/LaTeXValuePropagator.kt`, `engine/PropagationService.kt` (`ensureValuesFileWritten`), `settings/AcadusProjectSettings.kt` (`generatedValuesPath`), `engine/latex/LaTeXBindingParser.kt` (`parseGeneratedValuesContent`)
- **Tests:** `LaTeXPropagationTest`, `PropagationServiceTest`, `LaTeXBindingParserTest`
- **Strings:** `settings.latex.generatedValues`; the missing-file notification is a literal in `AcadusStartupActivity.kt` ("Acadus values file not generated yet", action "Generate Now")
- **Path:** `<project>/<generatedValuesPath>`
- **Format and owner:** LaTeX macros; acadus-plugin
- **Written by:** plugin
- **Read by:** LaTeX (`acadus.sty`), plugin
- **Shared between IDEs:** yes, committed. The escaping and the line format must match so the two IDEs do not churn the file.
- **VS Code:** same file; written with `WorkspaceEdit` or `fs` when the document is not open
- **Acceptance:** regenerate in both IDEs from the same state: the files differ only in the timestamp line; a value containing `%`, `_` and `\` compiles and reads back unchanged
- **Owner:** C3
- **Plan status:** Same

### DSK-26 `acadus.sty` and `acadus-values.sty` in the document folder
- **Feature:** The companion LaTeX package is copied from plugin resources into the manuscript folder at scaffold time and re-copied before every compile when absent or when the version comment differs (`extractStyVersion`: the first of the first ten lines that contains `ProvidesPackage` or `Version`). `acadus-values.sty` is the older alias. The package defines `\acadusvalue`, the `acadus` graphics key and the `\acadusfigure` marker.
- **Kotlin:** `engine/latex/LaTeXCompilationService.kt` (`ensureStyPresent`), `engine/ProjectScaffolder.kt`
- **Tests:** `LaTeXCompilationTest`, `ProjectScaffolderTest`
- **Strings:** none
- **Path:** `<root document folder>/acadus.sty`, `acadus-values.sty`; resources `/latex/acadus.sty`, `/latex/acadus-values.sty`
- **Format and owner:** LaTeX package; acadus-plugin (copy unchanged)
- **Written by:** plugin
- **Read by:** LaTeX
- **Shared between IDEs:** yes
- **VS Code:** bundled copies, same self-heal rule
- **Acceptance:** delete `acadus.sty`, compile: it reappears; a newer file on disk with a different version line is replaced
- **Owner:** C3
- **Plan status:** Same

### DSK-27 Manuscript folder, root document and build products
- **Feature:** The manuscript lives in the manuscript root (default `paper/`). Root document: the configured file, else a `% !TEX root = ...` comment, else the first file with `\documentclass`. The compile runs with the root document's folder as working directory and writes `<root>.pdf`, `.aux`, `.log`, `.bbl`, `.blg`, `.bcf`, `.run.xml`, `.fdb_latexmk`, `.fls`, `.synctex.gz` next to it; there is no separate build directory. A stale `.fdb_latexmk` and `.fls` are deleted and the compile retried once when latexmk replays an old error. The `.log` and `.blg` are parsed; the `.blg` is only trusted when it is newer than the run start minus one second. SyncTeX uses the `.synctex.gz` through the `synctex` CLI. The PDF viewer remembers the last page per absolute PDF path in memory only.
- **Kotlin:** `engine/latex/LaTeXProjectService.kt`, `engine/latex/LaTeXCompilationService.kt`, `engine/latex/LaTeXLogParser.kt`, `engine/latex/SyncTeXService.kt`, `engine/latex/TexFiles.kt`, `engine/latex/LaTeXPdfViewStateService.kt`
- **Tests:** `LaTeXCompilationTest`, `LaTeXAcceptanceTest`, `LaTeXProjectServiceTest`, `CompileFailureSummaryTest`, `BibliographyCompileTest`
- **Strings:** `settings.latex.*`
- **Path:** `<project>/<manuscript root>/...`
- **Format and owner:** LaTeX and TeX byproducts; TeX distribution
- **Written by:** user, LaTeX tools, plugin
- **Read by:** plugin
- **Shared between IDEs:** yes (the `.gitignore` of the project decides what is committed)
- **VS Code:** same layout; `TexFiles` skips `node_modules`, `__pycache__`, `site-packages`
- **Acceptance:** compile in VS Code: the same files appear next to the root document as in PyCharm; delete `.fdb_latexmk` after a failed compile: the next compile runs the engine
- **Owner:** C3
- **Plan status:** Same

### DSK-28 The `.bib` file
- **Feature:** Default `references.bib` (setting "bib file path"), resolved against the root document's folder, then the manuscript root, then the project root. Acadus appends entries it fetched from Zotero (BibTeX from the local API) and touches only entries recorded in `zotero-references.json`. The manuscript's declared bib files (`\bibliography`, `\addbibresource`) are preferred for citation checks.
- **Kotlin:** `adapters/BibSyncService.kt`, `adapters/BibFileParser.kt`, `engine/latex/LaTeXBibliographyCheck.kt`, `adapters/ArsAdapter.kt`
- **Tests:** `BibSyncServiceTest`, `BibFileParserTest`, `LaTeXBibliographyCheckTest`, `ArsAdapterTest`
- **Strings:** `BibSyncOutcome` messages
- **Path:** `<root document folder>/references.bib`
- **Format and owner:** BibTeX; user and plugin
- **Written by:** plugin, user, Overleaf
- **Read by:** plugin, LaTeX
- **Shared between IDEs:** yes
- **VS Code:** same resolution order
- **Acceptance:** add a Zotero item in VS Code: only its entry is appended; a hand edit of that entry is reported as a conflict, not overwritten
- **Owner:** C7
- **Plan status:** Same

### DSK-29 Scaffolded project folders
- **Feature:** Initialize creates `data/`, `scripts/`, `results/`, `figures/` and the manuscript folder, each with an empty `.gitkeep` when newly created, `.acadus/manifest.yaml`, `.acadus/acadus.conf`, `<manuscript>/main.tex` (plain: a six-line article with `\usepackage{acadus}`, or the venue template files), `<manuscript>/acadus.sty`, optionally `scripts/example_producer.py` and `git init`. Nothing existing is overwritten (`created` and `skipped` lists). The dry-run preview runs the scaffolder in a temporary directory.
- **Kotlin:** `engine/ProjectScaffolder.kt`, `ui/InitializeProjectDialog.kt`, `actions/InitializeAcadusProjectAction.kt`, `newproject/AcadusProjectGenerator.kt`, `mcp/ProjectSetupToolset.kt`
- **Tests:** `ProjectScaffolderTest`
- **Strings:** dialog literals
- **Path:** project root
- **Format and owner:** mixed; acadus-plugin
- **Written by:** plugin
- **Read by:** all
- **Shared between IDEs:** yes
- **VS Code:** same, byte-identical content (templates copied unchanged)
- **Acceptance:** initialize an empty folder in both IDEs and diff the trees: identical except the timestamp-free content of `.git/`
- **Owner:** C7
- **Plan status:** Same

### DSK-30 `.claude/skills/acadus/SKILL.md`
- **Feature:** The agent skill that teaches the manifest and binding syntax (about 190 lines, text embedded in `ProjectScaffolder.ACADUS_SKILL_MD`). Created only when missing; never updated by the plugin afterwards.
- **Kotlin:** `engine/ProjectScaffolder.kt`
- **Tests:** `ProjectScaffolderTest`
- **Strings:** none
- **Path:** `<project>/.claude/skills/acadus/SKILL.md`
- **Format and owner:** Markdown with Agent Skills front matter; acadus-plugin
- **Written by:** plugin (once)
- **Read by:** Claude Code and other agents
- **Shared between IDEs:** yes
- **VS Code:** same text, copied unchanged
- **Acceptance:** the created file equals the PyCharm one byte for byte
- **Owner:** C7
- **Plan status:** Same

### DSK-31 `.claude/skills/style-<template>/SKILL.md`
- **Feature:** The style-adherence skill of a venue template (`style-acm`, `style-ieee`, `style-neurips`, `style-icml`, `style-iclr`, `style-aaai`), copied from `resources/templates/<id>/SKILL.md` when the project is scaffolded with that template. Change Paper Template deletes every `style-*` folder except the target's (it scans the disk, ignoring the recorded "from" template), then writes the target's skill.
- **Kotlin:** `engine/ProjectScaffolder.kt`, `engine/TemplateMigrationService.kt` (`swapStyleSkillAndClaudeSnippet`)
- **Tests:** `ProjectScaffolderTest`, `TemplateMigrationServiceTest`
- **Strings:** none
- **Path:** `<project>/.claude/skills/style-<id>/SKILL.md`
- **Format and owner:** Markdown with front matter; acadus-plugin
- **Written by:** plugin
- **Read by:** agents
- **Shared between IDEs:** yes
- **VS Code:** same, bundled files copied unchanged
- **Acceptance:** scaffold with ACM, migrate to IEEE: `style-acm` is gone, `style-ieee` exists, and a hand-made `style-custom` folder is also removed (existing behaviour, name starts with `style-`)
- **Owner:** C7
- **Plan status:** Same

### DSK-32 `.claude/skills/latex-advice/SKILL.md` (Skill Registry)
- **Feature:** The registry offers one curated skill, `latex-advice` (CC BY-SA 4.0, from dspinellis/latex-advice). Installed means `.claude/skills/<id>/SKILL.md` exists; install overwrites, uninstall deletes the whole skill folder. There is no other flag.
- **Kotlin:** `engine/SkillRegistry.kt`, `engine/SkillRegistryService.kt`, `ui/SkillRegistryPanel.kt`, `mcp/ProjectSetupToolset.kt`
- **Tests:** `SkillRegistryServiceTest`
- **Strings:** `toolWindow.skillRegistry`, `action.openSkillRegistry`, `settings.skillRegistry.*`
- **Path:** `<project>/.claude/skills/latex-advice/SKILL.md`; resource `/skills/latex-advice/SKILL.md` and `NOTICE.md`
- **Format and owner:** Markdown; third-party content, copied unchanged
- **Written by:** plugin
- **Read by:** agents
- **Shared between IDEs:** yes
- **VS Code:** same; the install state is derived from the file
- **Acceptance:** install, uninstall and reinstall leave the folder as expected; installed in PyCharm shows as installed in VS Code
- **Owner:** C7
- **Plan status:** Same

### DSK-33 `.claude/skills/acadus-kb/SKILL.md`
- **Feature:** Written by `acadus-kb agent install claude --scope local --name acadus-kb`, not by the plugin. The plugin only runs the command and then refreshes `.claude` and `CLAUDE.md`. Outcome `partial` means the skill landed but Claude Code was not reachable to register the MCP server; the plugin then adds a note to the step list.
- **Kotlin:** `engine/kb/KnowledgeBaseService.kt` (`connectAgents`), `actions/kb/KnowledgeBaseActions.kt`
- **Tests:** `KnowledgeBaseServiceTest`
- **Strings:** the step texts come from the CLI JSON; the partial note is a literal
- **Path:** `<project>/.claude/skills/acadus-kb/SKILL.md`
- **Format and owner:** Markdown; acadus-kb (`docs/agents.md`)
- **Written by:** acadus-kb CLI
- **Read by:** agents
- **Shared between IDEs:** yes
- **VS Code:** same CLI call
- **Acceptance:** Connect Agents in VS Code produces the same files as in PyCharm for the same CLI version
- **Owner:** C6
- **Plan status:** Same

### DSK-34 `.claude/settings.json` (ARS plugin registration)
- **Feature:** Scaffolding merges `extraKnownMarketplaces.academic-research-skills = {source: {source: "github", repo: "Imbad0202/academic-research-skills"}}` and `enabledPlugins["academic-research-skills@academic-research-skills"] = true` into the file, keeping other keys. If the marketplace key already exists nothing is written. An unreadable existing file is treated as absent and replaced (note: the merge then drops it). Written through `settings.json.tmp` and `renameTo`.
- **Kotlin:** `engine/ProjectScaffolder.kt` (`mergeArsClaudeSettings`)
- **Tests:** `ProjectScaffolderTest`
- **Strings:** none
- **Path:** `<project>/.claude/settings.json`
- **Format and owner:** JSON, pretty printed with four-space indents; Claude Code owns the schema
- **Written by:** plugin
- **Read by:** Claude Code
- **Shared between IDEs:** yes
- **VS Code:** same merge
- **Acceptance:** an existing `.claude/settings.json` with other keys keeps them; a second Initialize reports it skipped
- **Owner:** C7
- **Plan status:** Same

### DSK-35 `CLAUDE.md` Acadus sections
- **Feature:** Initialize appends the "## Acadus" section (about the `acadus` skill) and, for a venue template, that template's `claude-md-snippet.md` (starts with "## <Venue> manuscript style ..."). A section is appended only when the file does not already contain the snippet text (after trim); the gap before it is one blank line. Change Paper Template removes the other templates' snippets only on an exact byte match and appends the new one; a hand-edited snippet stays and the new one is added next to it. `CLAUDE.md` is created when missing.
- **Kotlin:** `engine/ProjectScaffolder.kt`, `engine/TemplateMigrationService.kt`
- **Tests:** `ProjectScaffolderTest`, `TemplateMigrationServiceTest`
- **Strings:** none
- **Path:** `<project>/CLAUDE.md`
- **Format and owner:** Markdown; user file with plugin-owned sections
- **Written by:** plugin, user
- **Read by:** agents
- **Shared between IDEs:** yes
- **VS Code:** same rules and byte-identical snippets
- **Acceptance:** run Initialize twice: the file does not change; migrate ACM to IEEE: the ACM snippet disappears when unedited
- **Owner:** C7
- **Plan status:** Same

### DSK-36 `CLAUDE.md` knowledge base section
- **Feature:** Connect Agents appends a section headed `## Literature knowledge base` (text in `KnowledgeBaseService.claudeMdSection`, names `.claude/skills/acadus-kb/SKILL.md` and the `acadus-kb` MCP tools, says where the knowledge base is). It is skipped when the heading text is already present anywhere in the file.
- **Kotlin:** `engine/kb/KnowledgeBaseService.kt` (`appendClaudeMdSection`, `CLAUDE_MD_HEADING`)
- **Tests:** `KnowledgeBaseServiceTest`
- **Strings:** the section text is a literal
- **Path:** `<project>/CLAUDE.md`
- **Format and owner:** Markdown; acadus-plugin
- **Written by:** plugin
- **Read by:** agents
- **Shared between IDEs:** yes
- **VS Code:** same text; this project's own `CLAUDE.md` shows the output shape
- **Acceptance:** Connect Agents twice appends one section; the "in `literature/`" phrase changes to "linked from outside this repository" for an external KB
- **Owner:** C6
- **Plan status:** Same

### DSK-37 `.gitignore` entries
- **Feature:** Initialize appends a block: `# Acadus plugin caches` then `.acadus/runs/`, `.acadus/exports/`, `.acadus/agent-jobs/`, `.acadus/graph.json`, `.acadus/latex-state.json`, `.acadus/migration-shadow/`. With "ignore produced artifacts" it also appends `results/` and `figures/`. Connect Overleaf and Initialize append `.acadus/overleaf-shadow/` through `ensureShadowIgnored`; Change Paper Template appends the migration-shadow entry if missing (self-healing). All appends check `contains(entry)` on the raw text, so a commented-out line counts as present.
- **Kotlin:** `engine/ProjectScaffolder.kt`, `adapters/OverleafSyncAdapter.kt`, `engine/TemplateMigrationService.kt`
- **Tests:** `ProjectScaffolderTest`, `OverleafSyncAdapterTest`, `TemplateMigrationServiceTest`
- **Strings:** none
- **Path:** `<project>/.gitignore`
- **Format and owner:** gitignore; user file
- **Written by:** plugin
- **Read by:** git
- **Shared between IDEs:** yes
- **VS Code:** same entries, same text
- **Acceptance:** after Initialize and Connect Overleaf the file holds the seven entries above once each
- **Owner:** C7
- **Plan status:** Same

### DSK-38 `requirements.txt` line
- **Feature:** Initialize appends `acadus-exp @ git+ssh://git@github.com/JetBrains-Research/acadus-exp.git` unless a line already names the package `acadus-exp` (normalized: lower case, `_` to `-`, text up to a version specifier, `@`, extras or marker; comments and `-` options are ignored). Optional (`appendRequirements`, default true).
- **Kotlin:** `engine/ProjectScaffolder.kt` (`ACADUS_EXP_REQUIREMENT`, `requirementName`)
- **Tests:** `ProjectScaffolderTest`
- **Strings:** none
- **Path:** `<project>/requirements.txt`
- **Format and owner:** pip requirements; user file
- **Written by:** plugin
- **Read by:** pip
- **Shared between IDEs:** yes
- **VS Code:** same
- **Acceptance:** a file with `acadus_exp==0.2.0` is left alone
- **Owner:** C7
- **Plan status:** Same

### DSK-39 Knowledge base folder (acadus-kb owned)
- **Feature:** `<kb root>` is `acadus.knowledge-base.path` (default `literature/`), or an external absolute path from the per-user setting. The knowledge base is on when `acadus-kb.toml` exists there. The plugin counts `papers/*.md` and `proposals/open/*`, reads `.acadus-kb/upstreams/<name>.json` (`pulled_at`, `stale`, `papers`, `concepts`), and edits `acadus-kb.toml` only for subscriptions (`[[upstreams]]`), writing the text and having acadus-kb read it back, restoring the original on refusal. `acadus-kb init <root> --name <project name>` creates the folder (`--no-git` inside a git repository). The plugin excludes `<root>/.acadus-kb` from IDE indexing when it lies inside a content root. Everything else in the folder is acadus-kb's, including `.acadus-kb/index.sqlite`, `cache/`, `runs/`, `lock`.
- **Kotlin:** `engine/kb/KnowledgeBaseService.kt`, `engine/kb/KbUpstreams.kt`, `adapters/kb/AcadusKbCli.kt`
- **Tests:** `KnowledgeBaseServiceTest`, `KbUpstreamsTest`, `AcadusKbCliTest`
- **Strings:** exception texts are literals
- **Path:** `<kb root>/acadus-kb.toml`, `papers/`, `proposals/open/`, `.acadus-kb/`
- **Format and owner:** TOML and Markdown; acadus-kb (`docs/architecture.md`, "The knowledge base on disk")
- **Written by:** acadus-kb CLI, plugin (subscriptions text)
- **Read by:** plugin, acadus-kb, agents
- **Shared between IDEs:** yes
- **VS Code:** same; `files.watcherExclude` and `search.exclude` entries for `.acadus-kb` replace the IDE excluded-folder call
- **Acceptance:** set up a KB in VS Code, open in PyCharm: it is present with the same paper count; subscribing writes a valid `[[upstreams]]` block and a failed validation restores the old file
- **Owner:** C6
- **Plan status:** Same

### DSK-40 Claude Code local-scope MCP registration (outside the project)
- **Feature:** `acadus-kb agent install claude --scope local` and, for hosted knowledge bases, `claude mcp add --scope local --transport http acadus-kb <server>/kb/<slug>/mcp --header "Authorization: Bearer ${ACADUS_PAT_<HOST>[_<port>]}"` write into Claude Code's own user config (keyed to the project directory). The plugin never opens that file. For a hosted KB the header holds the variable name, not the token; the user exports it where Claude Code starts. A previous server of that name is removed first (`claude mcp remove --scope local`). `knowledgeBaseAgentsConnectedPath` and `...Version` record what was connected, so a moved project or a new acadus-kb version shows "needs reconnect".
- **Kotlin:** `engine/kb/KnowledgeBaseService.kt` (`connectAgents`, `connectHostedAgents`), `adapters/kb/KbServers.kt` (`tokenEnv`)
- **Tests:** `KnowledgeBaseServiceTest`, `KbServersTest`
- **Strings:** the manual command text is a literal
- **Path:** Claude Code user config (not read by the plugin)
- **Format and owner:** Claude Code
- **Written by:** acadus-kb CLI, `claude` CLI
- **Read by:** Claude Code
- **Shared between IDEs:** yes, because the key is the project directory
- **VS Code:** same calls; the connected-path state moves to workspace state
- **Acceptance:** the same `claude mcp list` output after connecting from either IDE; no token text in any file or process argument
- **Owner:** C6
- **Plan status:** Same

### DSK-41 Implementation worktrees and branches
- **Feature:** Each implement job gets `git worktree add -b acadus/<plan id> <worktree> <base commit>` at `<worktree root>/<plan id>`. The root is the "worktree folder" setting, else `<project parent>/.acadus-worktrees/<project folder name>/` (canonical path). It must lie outside the project, is created when missing, and the target folder must not exist. If the record cannot be committed on the branch, the worktree and branch are removed. The plugin never pushes or merges. The base commit is `HEAD` after the plan file is committed (Acadus commits it only when asked; otherwise the preparation fails).
- **Kotlin:** `implementation/ImplementationService.kt`, `implementation/GitWork.kt`
- **Tests:** `ImplementationFlowTest`
- **Strings:** `ImplementationException` messages are literals
- **Path:** `<project parent>/.acadus-worktrees/<project>/<plan id>/`, branch `acadus/<plan id>`
- **Format and owner:** git worktree; acadus-plugin
- **Written by:** plugin, the agent
- **Read by:** plugin
- **Shared between IDEs:** yes
- **VS Code:** same path rule
- **Acceptance:** implementing a plan from either IDE gives the same branch and worktree names; a second attempt for the same plan is refused with the "branch already exists" message
- **Owner:** C8
- **Plan status:** Same

### DSK-42 Bundled templates, skills and styles (plugin resources)
- **Feature:** `resources/templates/<id>/` for `aaai acm iclr icml ieee neurips`: the class and style files listed in `PaperTemplate.manuscriptFiles` (copied into the manuscript), plus `guidelines.md` and `NOTICE.md` (never copied), `SKILL.md` and `claude-md-snippet.md`. ACM also carries `source/acmart.dtx` and `acmart.ins`. `resources/skills/latex-advice/`, `resources/latex/acadus.sty` and `acadus-values.sty`, `resources/intentionDescriptions/DeclareArtifactIntention/description.html`, and icons. Copy only the git-tracked files: the working tree of the plugin holds untracked compile products under `templates/acm/` (`main.aux`, `main.log`, `main.pdf`, `main.synctex.gz`, `comment.cut`, `acadus.sty`, `acadus-values.sty` and others) that must not be bundled.
- **Kotlin:** `engine/ProjectScaffolder.kt` (`PaperTemplate`), `engine/SkillRegistry.kt`
- **Tests:** `ProjectScaffolderTest`, `TemplateMigrationServiceTest`
- **Strings:** none
- **Path:** plugin resources
- **Format and owner:** third-party class files and Markdown, unmodified (brief rule 7)
- **Written by:** plugin build
- **Read by:** plugin
- **Shared between IDEs:** bundled in both; byte-identical
- **VS Code:** `packages/core/resources/` copied with `git ls-files` as the source list
- **Acceptance:** a checksum of every bundled file equals the one in `git ls-files` of the Kotlin tree; none of the compile products is present
- **Owner:** C7
- **Plan status:** Same

### DSK-43 Bundled prompt templates
- **Feature:** `resources/prompts/<id>/v<n>.txt` for `rewrite.system`, `template-migration.reconcile`, `plan`, `implement`, and `prompts/index.properties` naming the current version of each (`rewrite.system=1`, `template-migration.reconcile=1`, `plan=1`, `implement=1`). A released version never changes; a new wording is a new file. Job records name the template id and version.
- **Kotlin:** `agents/PromptTemplates.kt`, `agents/SchemaPrompt.kt`
- **Tests:** `PromptTemplatesTest`, `PromptContentTest`
- **Strings:** none
- **Path:** plugin resources `/prompts/...`
- **Format and owner:** text; acadus-plugin (copy unchanged)
- **Written by:** plugin build
- **Read by:** plugin
- **Shared between IDEs:** bundled in both
- **VS Code:** bundled resource, loaded lazily
- **Acceptance:** the four templates render with the same output as the Kotlin tests assert
- **Owner:** C4
- **Plan status:** Same

### DSK-44 Temporary files and directories
- **Feature:** (1) Run records and manifest writes use sibling temporary files, listed in their entries. (2) `GitHead` redirects each `git --no-optional-locks ...` call to a file made with `File.createTempFile("acadus-git", ".out")` in the system temp folder (so a stalled git cannot block the read) and deletes it afterwards; calls time out after 15 seconds. (3) The codex engine creates `acadus-codex-*` scratch directories for completion jobs and jobs without a workspace, removed after the job. (4) The Initialize dialog preview and the `acadus_initialize_project` dry run scaffold into a temporary directory (`createTempDirectory`, `acadus-scaffold`) and delete it. (5) Nothing is written to the IDE system folder.
- **Kotlin:** `adapters/GitHead.kt`, `agents/codexcli/CodexCliEngine.kt`, `ui/InitializeProjectDialog.kt`, `mcp/ProjectSetupToolset.kt`, `model/RunRecords.kt`
- **Tests:** `GitHeadTest`, `CodexCliEngineTest`, `ProjectScaffolderTest`
- **Strings:** none
- **Path:** `os.tmpdir()` and the entries above
- **Format and owner:** n/a
- **Written by:** plugin
- **Read by:** plugin
- **Shared between IDEs:** no (transient)
- **VS Code:** use `os.tmpdir()` for the same purposes; the preview can be computed without touching disk
- **Acceptance:** after an Initialize preview and a codex job, no `acadus-*` entries remain in the temp folder
- **Owner:** E1
- **Plan status:** Same

### DSK-45 Biber thin-copy cache
- **Feature:** On macOS only, after a compile failed with the TeX Live universal biber `lipo -extract_family` error (or when a copy for the current biber exists), `lipo -thin <arch>` makes `~/Library/Caches/Acadus/biber/<key>/biber`. The key is the first 16 hex characters of SHA-256 over `<canonical biber path>|<size>|<mtime>|<arch>`. The copy is made as `biber.tmp-<nanotime>`, run once with `--version` (output must contain "biber version"), then moved atomically. The directory is put first on latexmk's `PATH`. No other OS gets a cache folder; the path is hard-coded to the macOS location even when `os.name` is something else (it is only used on macOS).
- **Kotlin:** `engine/latex/BiberThinCopy.kt`, `engine/latex/LaTeXCompilationService.kt`
- **Tests:** `BiberThinCopyTest`, `BibliographyBackendDiagnosisTest`
- **Strings:** failure explanations in `LaTeXBibliographyBackend.kt`
- **Path:** `$HOME/Library/Caches/Acadus/biber/<hash>/biber`
- **Format and owner:** Mach-O binary copy; acadus-plugin
- **Written by:** plugin
- **Read by:** latexmk through `PATH`
- **Shared between IDEs:** yes, if both use the same path and key; VS Code may keep the same path so the copy is reused
- **VS Code:** same path on macOS (it is outside `globalStorageUri` on purpose, so PyCharm and VS Code share one copy); never created elsewhere
- **Acceptance:** with a fake `lipo` that fails on first call, the compile retries once with the thin copy; a second compile starts with it on `PATH` at once
- **Owner:** C3
- **Plan status:** Same

### DSK-46 External tool discovery paths
- **Feature:** acadus-exp: the configured value (a path as is, a bare name through `PATH`), then `PATH`, `~/.local/bin/acadus-exp` (uv tool), `<project>/.venv/bin/acadus-exp`, `<project>/venv/bin/acadus-exp`. A configured value that does not run is never replaced by another. `uv`: `PATH`, `~/.local/bin/uv`, `~/.cargo/bin/uv`. acadus-kb: an absolute path as is, a bare name through the login shell `PATH`, then `~/.local/bin/<name>`. `claude` and `codex` are bare names looked up on `PATH`. LaTeX engines, `biber`, `bibtex`, `synctex`, `git`, `python3` come from `PATH` with the console environment (`ParentEnvironmentType.CONSOLE`, the login shell's environment). Interpreter for built-in runs: the project SDK, or `python3`.
- **Kotlin:** `adapters/exp/AcadusExpCli.kt`, `adapters/exp/AcadusExpInstaller.kt`, `adapters/kb/AcadusKbCli.kt`, `engine/latex/LaTeXToolchainCheck.kt`, `agents/claudecli/ClaudeCli.kt`
- **Tests:** `RunnerSettingsTest`, `AcadusKbCliTest`
- **Strings:** `AcadusExpCli.INSTALL_COMMAND`, `AcadusKbCli.INSTALL_COMMAND`
- **Path:** see above
- **Format and owner:** n/a
- **Written by:** n/a
- **Read by:** plugin
- **Shared between IDEs:** n/a
- **VS Code:** a `which`-style lookup with the same order; the login shell environment question is risk R6 of the plan
- **Acceptance:** with only `~/.local/bin/acadus-exp` present and a PATH without it, acadus-exp is found; with a wrong configured path, the run fails and names that path
- **Owner:** C5
- **Plan status:** Same

### DSK-47 IDE application settings `options/acadus.xml` (AcadusSettings)
- **Feature:** Component `AcadusSettings` in the IDE configuration folder (for example `~/Library/Application Support/JetBrains/PyCharm2025.3/options/acadus.xml`). Holds every IDE-wide key listed in `settings.md` SET-02 and the following items.
- **Kotlin:** `settings/AcadusSettings.kt`
- **Tests:** `AcadusConfigLayeringTest`, `AgentSettingsPanelTest`
- **Strings:** `settings.*`
- **Path:** `<IDE config>/options/acadus.xml`
- **Format and owner:** IntelliJ `PersistentStateComponent` XML; acadus-plugin
- **Written by:** plugin
- **Read by:** plugin
- **Shared between IDEs:** no. Never read by VS Code.
- **VS Code:** user settings `acadus.*` (`settings.md`)
- **Acceptance:** no code path of the extension opens a file under an IDE configuration folder; a guard test greps for `options/` and `.idea`
- **Owner:** E1
- **Plan status:** Changed

### DSK-48 IDE application settings `options/acadus-runner.xml` (AcadusRunnerDefaults)
- **Feature:** `runner` (default `acadus-exp`) and `acadusExpExecutablePath` (default empty) for every project.
- **Kotlin:** `settings/RunnerSettings.kt`
- **Tests:** `RunnerSettingsTest`
- **Strings:** none
- **Path:** `<IDE config>/options/acadus-runner.xml`
- **Format and owner:** IntelliJ XML; acadus-plugin
- **Written by:** plugin
- **Read by:** plugin
- **Shared between IDEs:** no
- **VS Code:** `acadus.runner.default`, `acadus.runner.acadusExpExecutable`
- **Acceptance:** same as DSK-47
- **Owner:** E1
- **Plan status:** Changed

### DSK-49 Project settings `.idea/acadus.xml` (AcadusProjectSettings)
- **Feature:** Component `AcadusProjectSettings` with the project-level keys of `settings.md` (SET-03 and later) and the flags. It is often committed with the project, so a clone brings another person's values (for example the Overleaf URL, the KB server address). VS Code does not read it.
- **Kotlin:** `settings/AcadusProjectSettings.kt`
- **Tests:** `GetStartedPanelTest`, `RunnerSettingsTest`
- **Strings:** none
- **Path:** `<project>/.idea/acadus.xml`
- **Format and owner:** IntelliJ XML; acadus-plugin. A real file is `python/examples/iris-classification/.idea/acadus.xml`.
- **Written by:** plugin
- **Read by:** plugin
- **Shared between IDEs:** no
- **VS Code:** `.vscode/settings.json` (resource scope), workspace state; `settings.md` SET-28 lists the keys to re-enter
- **Acceptance:** open iris-classification in VS Code: `manuscriptRoot` is the default `paper/` and `latexPdfSync` is `notify`, not the `AUTO` the XML holds; no error about the XML
- **Owner:** E1
- **Plan status:** Changed

### DSK-50 Project settings `.idea/acadus-runner.xml` (AcadusRunnerSettings)
- **Feature:** `runner` (blank means inherit) and `acadusExpExecutablePath` (blank inherits the application value) per project.
- **Kotlin:** `settings/RunnerSettings.kt`
- **Tests:** `RunnerSettingsTest`
- **Strings:** none
- **Path:** `<project>/.idea/acadus-runner.xml`
- **Format and owner:** IntelliJ XML; acadus-plugin
- **Written by:** plugin
- **Read by:** plugin
- **Shared between IDEs:** no
- **VS Code:** `acadus.runner.kind` (resource), `acadus.runner.acadusExpExecutable`
- **Acceptance:** with no VS Code setting, the project uses the default runner, whatever the XML says
- **Owner:** E1
- **Plan status:** Changed

### DSK-51 `.idea/workspace.xml` (AcadusWorkspaceSettings)
- **Feature:** `lastTargets`: a map from producer id to the target name chosen last. Not shared through git.
- **Kotlin:** `settings/RunnerSettings.kt`
- **Tests:** `RunnerSettingsTest`
- **Strings:** none
- **Path:** `<project>/.idea/workspace.xml` (component `AcadusWorkspaceSettings`)
- **Format and owner:** IntelliJ XML; acadus-plugin
- **Written by:** plugin
- **Read by:** plugin
- **Shared between IDEs:** no
- **VS Code:** `ExtensionContext.workspaceState`, key `acadus.lastTargets`
- **Acceptance:** choose a target for a producer, reload the window: the picker preselects it
- **Owner:** C5
- **Plan status:** Same

### DSK-52 IDE password safe entries
- **Feature:** Service name `Acadus` with these keys: `acadus.ai.apiKey` (the HTTP rewrite key, one per IDE), `acadus.overleaf.token:<normalized remote URL>`, `acadus.overleaf.token:default` (account-wide default offered when connecting), `acadus.kb.pat:<normalized server URL>` (one per server, shared by projects; the normalization drops a trailing slash). Reads can hit the native keychain, so they run off the UI thread. Nothing secret is written to a project file, log, setting or command line; tokens reach child processes through environment variables only (`ACADUS_OVERLEAF_TOKEN`, `ACADUS_PAT_<HOST>[_<port>]`).
- **Kotlin:** `settings/AcadusConfig.kt`, `settings/OverleafCredentials.kt`, `settings/KbServerCredentials.kt`, `adapters/kb/KbServers.kt`
- **Tests:** `KbServersTest`, `OverleafSyncAdapterTest`
- **Strings:** `settings.overleaf.token`
- **Path:** the IDE credential store
- **Format and owner:** IDE
- **Written by:** plugin
- **Read by:** plugin
- **Shared between IDEs:** no
- **VS Code:** `SecretStorage` with the same key strings
- **Acceptance:** after storing each secret in VS Code, `rg` over the workspace, the logs and `ps` output finds none of the values; clearing stores nothing
- **Owner:** E1
- **Plan status:** Same

### DSK-53 In-memory state with no file
- **Feature:** These caches and registries are never persisted: the PDF render cache (at most 12 pages and a byte cap) and the last viewed page per PDF path (`LaTeXPdfViewStateService`), the SyncTeX forward-search LRU (512 entries, keyed by tex path, line and PDF mtime), the SyncTeX availability flag, the `.tex` file list cache, the OpenAI engine's remembered response format per endpoint and model, the acadus-kb version, subcommand and read-only probes (per executable), the per-producer run locks, the followed-run and followed-experiment sets, the KB web server registry (one `acadus-kb serve web` per KB folder on a free port with a random 24-byte token kept only in memory, killed when the last project releases it and at shutdown), pending rewrites and proposals in `AcadusMcpSession`, and the HOCON caches (rebuilt when either conf file's mtime changes).
- **Kotlin:** `ui/latex/PdfPreviewPanel.kt`, `engine/latex/LaTeXPdfViewStateService.kt`, `engine/latex/SyncTeXService.kt`, `engine/latex/TexFiles.kt`, `agents/openai/OpenAiCompatibleEngine.kt`, `engine/kb/KnowledgeBaseService.kt`, `adapters/kb/KbWebServerRegistry.kt`, `mcp/AcadusMcpSession.kt`, `settings/AcadusConfig.kt`
- **Tests:** `KbWebServerRegistryTest`, `OpenAiCompatibleEngineTest`, `McpBraveModeTest`
- **Strings:** none
- **Path:** none
- **Format and owner:** n/a
- **Written by:** n/a
- **Read by:** n/a
- **Shared between IDEs:** n/a
- **VS Code:** memory in the extension host or webview; the KB web server token must never be written to disk or logged
- **Acceptance:** killing the extension host leaves no `acadus-kb serve web` process behind and no token on disk
- **Owner:** E1
- **Plan status:** Same

### DSK-54 Environment variables read or set
- **Feature:** Read: `ACADUS_API_KEY`, then `OPENAI_API_KEY` (HTTP API key, ahead of `~/.acadus/acadus.conf` and the password safe), `HOSTNAME` and `COMPUTERNAME` (host name in run records, after the machine's own name). Set for children: `ACADUS_PROJECT_ROOT` (the project root, or the worktree for smoke runs) for producers, `ACADUS_OVERLEAF_TOKEN` for git, `ACADUS_PAT_<HOST>[_<port>]` for acadus-kb processes that sign in to a server, the producer manifest's `env` map. The `PATH` used for compiles is the console environment, with the biber thin-copy folder prepended when needed.
- **Kotlin:** `settings/AcadusConfig.kt`, `adapters/ExecutionService.kt`, `adapters/OverleafSyncAdapter.kt`, `adapters/kb/KbServers.kt`, `implementation/SmokeRunner.kt`
- **Tests:** `ExecutionServiceTest`, `AcadusConfigLayeringTest`, `SmokeRunnerTest`
- **Strings:** the missing-key message names `ACADUS_API_KEY` and `OPENAI_API_KEY`
- **Path:** n/a
- **Format and owner:** n/a
- **Written by:** n/a
- **Read by:** plugin and children
- **Shared between IDEs:** n/a
- **VS Code:** `process.env` of the extension host; see R6 for the Dock launch case
- **Acceptance:** with only `OPENAI_API_KEY` set, the HTTP engine uses it; a producer sees `ACADUS_PROJECT_ROOT`
- **Owner:** E1
- **Plan status:** Same

### DSK-55 The project's git repository (read, and written by implementation)
- **Feature:** Read through the `git` CLI: HEAD commit, dirtiness, `patch_hash` inputs, `rev-list` ancestry (cached per call set), the repository that holds a script, `show <rev>:<path>`. The implementation flow also writes commits (plan file, record) and creates and removes worktrees and branches. Calls use `--no-optional-locks` because the IDE may run git on the same repository.
- **Kotlin:** `adapters/GitHead.kt`, `implementation/GitWork.kt`, `adapters/VcsProvenanceService.kt`
- **Tests:** `GitHeadTest`, `src/test/testData/run-format/git`, `ImplementationFlowTest`
- **Strings:** none
- **Path:** `<project>/.git`
- **Format and owner:** git
- **Written by:** plugin (implementation only), user
- **Read by:** plugin
- **Shared between IDEs:** yes
- **VS Code:** the `git` CLI directly, not the built-in Git extension API, so the core stays free of `vscode`
- **Acceptance:** the git fixture cases of `run-format/git` produce the same results in vitest
- **Owner:** C1
- **Plan status:** Same

### DSK-56 VS Code specific storage (new)
- **Feature:** `.vscode/settings.json` holds project-level `acadus.*` settings (decision D1, option a). `ExtensionContext.workspaceState` holds per-user per-workspace state (last targets, onboarding progress, dismissals, Overleaf last-synced commit, KB agents connected path and version). `globalState` holds first-run flags and the signed-in server list. `SecretStorage` holds tokens and keys. `globalStorageUri` holds extension caches that have no shared location (none are known today). The extension never reads or writes `.idea/`.
- **Kotlin:** none (new)
- **Tests:** none (new)
- **Strings:** none
- **Path:** `<project>/.vscode/settings.json`, VS Code storage folders
- **Format and owner:** VS Code
- **Written by:** extension, user
- **Read by:** extension
- **Shared between IDEs:** no
- **VS Code:** this entry
- **Acceptance:** a guard test fails if any source file under `packages/` mentions `.idea` outside docs and tests
- **Owner:** E1
- **Plan status:** New

## Unclear behaviour

- `engine/OverleafSyncAdapter.kt`: `overleafLastSyncedCommit` lives only in `.idea/acadus.xml`. In `mergeRemoteIntoLocal`, an empty base snapshot makes every file that differs between local and remote count as changed on both sides, so the first pull in VS Code of a project last synced in PyCharm would report a conflict per differing file. The shadow clone's `HEAD` equals the stored commit after every completed pull or push, so reading it is a possible recovery, but the Kotlin code does not do it. The port needs a decision.
- `settings/AcadusSettings.kt` and `AcadusProjectSettings.kt`: `compileAfterPropagate` exists at both levels and is copied by `ensureSeeded`, but nothing reads it any more (`LaTeXPdfSyncService` says the PDF sync mode replaced it, T3). The bundle key `settings.latex.compileAfterPropagate` is unused too. Treated as a dead flag.
- `engine/ProvenanceGraphService.kt`: whether a `.acadus/graph.json` written by the Kotlin plugin with `fingerprintVersion` absent (version 1) and one written by VS Code with the field present must be byte-equal is not stated. kotlinx omits default values, and a TypeScript writer has to do the same to keep diffs quiet. The files are git-ignored, so this affects only the two IDEs reading each other.
- `engine/latex/LaTeXValuePropagator.kt`: the values file carries `%% Last updated: <Instant.now()>`, so two writers can never produce identical bytes. Whether VS Code should skip rewriting when only the timestamp would change is not defined; PyCharm rewrites every propagation that has at least one value.
- `engine/ProjectScaffolder.kt`: `mergeArsClaudeSettings` treats an existing `.claude/settings.json` that fails to parse as absent and then overwrites it with a file holding only the ARS keys. Whether that is intended is not stated.
- `adapters/OverleafSyncAdapter.kt`: `ensureShadowIgnored` tests `existing.contains(entry)` on raw text, so a commented-out entry suppresses the append. Same for the scaffolder's `appendFile`, which compares the whole block.
- `engine/latex/BiberThinCopy.kt`: the cache root is `~/Library/Caches/Acadus/biber` on every OS in the default argument, but only macOS uses it. Whether Linux or Windows ever needed a cache is not stated.
- `mcp/AgentsToolset.kt` (`AgentsOps.jobs`): the listing reads every `*.json` in `.acadus/agent-jobs/`, which includes `<job id>.summary.json` written by the implementation flow. A summary file has no `role` or `id`, fails to decode as an `AgentJobRecord`, and is counted in the report's `unreadable` field. Looks like an existing defect; port as is and note it in `PORT_NOTES.md`.
- `adapters/exp/RunMonitorService.kt`: the shape of `.acadus/jobs/<run id>.json` is owned by acadus-exp and is not documented in `run-format.md`; the plugin only checks that a file exists.
- `resources/templates/acm/`: the plugin's working tree holds untracked compile products (`main.aux`, `main.log`, `main.pdf`, `main.synctex.gz`, `main.fdb_latexmk`, `main.fls`, `main.out`, `comment.cut`, `acadus.sty`, `acadus-values.sty`). They look like the result of a template compile run inside the resources folder. Only `git ls-files` content is treated as bundled here.
