# Parity checklist: running producers (RUN)

Scope: runner selection, the built-in runner, the acadus-exp runner, run records and the fingerprint rules the run flow depends on, the Runs tab, the regenerate and propagate flows, auto-regenerate on save, and the run export for acadus-kb. Experiments are in `ideation-experiments.md`, the MCP tools of this area are in `agents.md` (`acadus_regenerate`, `acadus_regenerate_all_stale`, `acadus_targets`, `acadus_check_target`, `acadus_export_run`, `acadus_list_runs` and their siblings).

Conventions: Kotlin paths are relative to `src/main/kotlin/com/jetbrains/acadus/`. Test names are Kotlin test classes under `src/test/kotlin/com/jetbrains/acadus/`. Workstream IDs are those of `docs/port-plan.md`. The format owner of run records, fingerprints, and `acadus-run` exports is acadus-exp (`docs/run-format.md`); items owned by C1 must pass its shared cases (`RunFormatFixturesTest`, fixtures in `src/test/testData/run-format/`).

Fixed values used by several items:

- Run record states: `queued`, `running`, `finished`, `failed`, `cancelled`, `lost`. Terminal: `finished`, `failed`, `cancelled`. `lost` can still move to a terminal state.
- Run id: `<producer id>-<UTC time yyyy-MM-dd'T'HH-mm-ss-SSS>` plus `-2`, `-3`, ... when the name is taken. The file is `.acadus/runs/<run id>.json`, with `<run id>.out` and `<run id>.err` next to it.
- Environment variable set for every built-in run: `ACADUS_PROJECT_ROOT`.
- Install command: `uv tool install git+https://github.com/JetBrains-Research/acadus-exp.git`.

## Runner selection and settings

### RUN-01 Runner selection and the never-switch rule
- **Feature:** Two runners exist: `acadus-exp` (default) and `built-in`. A project may name its own runner; a blank project value inherits the user-wide default; an unknown name falls back to `acadus-exp`. When acadus-exp is selected and no executable is found, nothing runs and the result carries the code `acadus-exp-missing` and the stderr text "acadus-exp is the selected runner, but no acadus-exp executable was found. Install it (uv tool install git+https://github.com/JetBrains-Research/acadus-exp.git) or choose the built-in runner in Settings > Tools > Acadus." (exit code 1, `runner` `acadus-exp`). Nothing ever changes the setting except an explicit click on "Use the built-in runner" (RUN-31).
- **Kotlin:** `settings/RunnerSettings.kt`, `adapters/ExecutionService.kt`, `adapters/ProducerRunner.kt`
- **Tests:** RunnerSettingsTest, AcadusExpRunnerTest
- **Strings:** none (setting labels are inline in `settings/RunnerSettingsGroup.kt`, see RUN-02)
- **VS Code:** `ExecutionService.runner()` reads the runner from the workspace-folder setting, then the user setting, then `acadus-exp`. Per D1, the PyCharm `.idea/acadus-runner.xml` value is not read; a user opening a PyCharm project gets the default.
- **Acceptance:** With no setting, regenerating a producer calls `acadus-exp`. Set the workspace folder setting to `built-in`: the next regenerate runs the Python script locally. Set it to an unknown name: it behaves as `acadus-exp`. Remove acadus-exp from PATH with `acadus-exp` selected: nothing runs and the setting is unchanged afterwards.
- **Owner:** C5
- **Plan status:** Same

### RUN-02 Runner settings surface
- **Feature:** The settings page has a "Runner" group: a comment ("Producers run through acadus-exp by default, locally or on a remote target. The built-in runner runs Python scripts on this machine only. Nothing switches from one to the other on its own."), "Runner for this project:" (choices: "Use the default (<default>)", `acadus-exp`, `built-in`; project pages only), "Default runner:", "acadus-exp executable:" (empty means look on PATH, `~/.local/bin`, and the project's `.venv/bin`), a "Found: ..." line with the version from `acadus-exp --version` (or "acadus-exp was not found." or "Not found: '<name>' is not an executable."), and the links "Detect" and "Install acadus-exp". Install without uv shows a dialog "Run this in a terminal:" with the install command.
- **Kotlin:** `settings/RunnerSettingsGroup.kt`, `settings/AcadusConfigurable.kt`
- **Tests:** RunnerSettingsTest
- **Strings:** inline literals in `settings/RunnerSettingsGroup.kt` (quoted above)
- **VS Code:** Settings contributions plus commands `acadus.detectAcadusExp` and `acadus.installAcadusExp` (Proposed: both in the command palette; the settings page of PyCharm has them as links). Keys are defined in `settings.md` (SET items for `AcadusRunnerSettings` and `AcadusRunnerDefaults`).
- **Acceptance:** Open Settings, search "acadus runner": a project-scoped and a user-scoped runner setting and an executable path exist. Run "Acadus: Detect acadus-exp": a message lists each found executable with its source (`configured`, `PATH`, `uv tool`, `project venv`) and the version.
- **Owner:** E1
- **Plan status:** Same

## The runner contract

### RUN-03 ProducerRunner contract, RunRequest, ExecutionResult
- **Feature:** A run request holds the producer, an optional target name, `--param` overrides (name to value), and an optional seed. A runner returns an `ExecutionResult`: exit code, stdout, stderr, duration in ms, stdout and stderr file paths, `timedOut`, `cancelled`, `runId`, `runner` (`built-in` or `acadus-exp`), `state`, `failureCode`. `succeeded` is `exitCode == 0 && !timedOut && !cancelled`. Propagation, fingerprints and staleness read only this result and the files, never which runner ran.
- **Kotlin:** `adapters/ProducerRunner.kt`, `model/ExecutionResult.kt`, `adapters/ExecutionService.kt`
- **Tests:** ExecutionServiceTest, AcadusExpRunnerTest
- **Strings:** none
- **VS Code:** A `ProducerRunner` interface in `packages/core` taking a `Progress` plus cancellation token (the replacement for `ProgressIndicator`). `ExecutionService.runScript` uses the last chosen target of the producer (RUN-38); `runProducer` takes the explicit request.
- **Acceptance:** Unit test: for each of finished, failed (exit 3), timed out, cancelled, a built-in result and an acadus-exp result, `succeeded` is true only for exit 0 without timeout or cancel.
- **Owner:** C5
- **Plan status:** Same

## Built-in runner

### RUN-04 Built-in refusals
- **Feature:** The built-in runner runs Python scripts only. A producer whose `run:` kind is not `python` (a `command` producer) is refused with exit code 1, failure code `not-supported`, and the stderr text "The built-in runner runs Python scripts only, and '<id>' runs a <kind> command. Select acadus-exp as the runner in Settings > Tools > Acadus." A request with any parameter or a seed is refused with "The built-in runner does not take parameters or a seed. Select acadus-exp as the runner in Settings > Tools > Acadus." In both cases no record is written. No project base path gives "No project base path".
- **Kotlin:** `adapters/ExecutionService.kt` (`runBuiltIn`), `model/ProvenanceModel.kt` (`runsOnBuiltIn`, `runKind`)
- **Tests:** AcadusExpRunnerTest (`testTheBuiltInRunnerRefusesACommandProducerAndSaysWhy`, `testTheBuiltInRunnerRefusesParameters`), RunnerToolsTest
- **Strings:** inline literals quoted above (the settings path is replaced by the VS Code setting name in the port, see PORT_NOTES)
- **VS Code:** Same checks and codes. The message names the VS Code setting instead of "Settings > Tools > Acadus" (deliberate difference, record it in PORT_NOTES).
- **Acceptance:** With runner `built-in`, regenerate a producer declared `run: {kind: command, argv: [...]}`: the notification says "<id> was not run" and the text above, and `.acadus/runs/` gets no new file. Same for a regenerate with a parameter (via the agent tool).
- **Owner:** C5
- **Plan status:** Same

### RUN-05 Built-in interpreter resolution
- **Feature:** The interpreter is the producer's `interpreter` path when it is not the literal `project` (it must exist, else "Interpreter not found: <path>"); otherwise the configured interpreter: the Python SDK of the module that holds the script, else the project SDK, when its home path exists; otherwise the first of `python3`, `python` that answers `--version` with exit 0; otherwise "No Python interpreter configured". `configuredInterpreter` (no PATH probing) is also what staleness and the environment identity use, so it must stay cheap.
- **Kotlin:** `adapters/ExecutionService.kt` (`configuredInterpreter`, `resolveInterpreter`)
- **Tests:** ExecutionServiceTest (`testDefaultInterpreterProducerGetsArgsEnvAndCwd`), FingerprintServiceTest (`testInterpreterPathIsNotPartOfTheInputsHashButItsVersionIs`)
- **Strings:** inline: "Interpreter not found: <path>", "No Python interpreter configured"
- **VS Code:** `configuredInterpreter(producer)` returns the producer's path, else the Python extension's active environment for the script's workspace folder (environment API `getActiveEnvironmentPath`, resolved to an executable), else null. `resolveInterpreter` adds the PATH probe. Without the Python extension installed, only the PATH probe applies.
- **Acceptance:** With the Python extension's interpreter set to a venv, a built-in run uses that venv's python (print `sys.executable` in the script). With a producer `interpreter: /nonexistent/python`, the run fails with "Interpreter not found: /nonexistent/python".
- **Owner:** C5
- **Plan status:** Same

### RUN-06 Built-in process: command line, working directory, environment, timeout, output
- **Feature:** The command is `[interpreter, script path] + args`. The script path is absolute if the manifest has an absolute path, else relative to the project root. The working directory is `<root>/<cwd>` when the producer declares `cwd`, else the project root. Environment: the parent's environment as a console process would have it (login shell environment on macOS), plus the producer's `env` map, plus `ACADUS_PROJECT_ROOT=<project root>`. stdout and stderr are redirected straight to `<run id>.out` and `<run id>.err` so the hashes are of the exact bytes. The timeout is the user setting `executionTimeoutSeconds` (default 300 s, `AcadusSettings`) converted to ms. The progress text is "Running <script>...".
- **Kotlin:** `adapters/ExecutionService.kt`, `settings/AcadusSettings.kt`
- **Tests:** ExecutionServiceTest (`testDefaultInterpreterProducerGetsArgsEnvAndCwd`, `testTimeoutIsReportedAsTimeoutAndRecorded`, `testCancellationIsReportedAsCancelled`)
- **Strings:** progress "Running <script>..."; AcadusBundle `execution.running`, `execution.failed`, `execution.timeout` exist but the code path shown uses the inline progress text
- **VS Code:** `ProcessRunner` with `cwd`, `env` merge, redirect to files, timeout, cancellation token that kills the process tree. Environment from the VS Code extension host (risk R6: Dock-launched VS Code on macOS may lack the login shell PATH; use the resolved shell environment). Timeout setting: user-scoped `acadus.*` timeout (see settings.md).
- **Acceptance:** A script that prints `os.getcwd()`, `sys.argv`, `os.environ["ACADUS_PROJECT_ROOT"]` and a producer `env: {FOO: bar}`, `cwd: sub`, `args: [--x]`: stdout in `<run id>.out` shows `<root>/sub`, the argv `[script, --x]`, the project root and `FOO=bar`. A `sleep 400` script with timeout 5 s ends with `timedOut` true, state `failed` and the record's `timed_out` true.
- **Owner:** C5
- **Plan status:** Same

### RUN-07 Run id claim and per-producer serialization
- **Feature:** Before the process starts, the run id is claimed by atomically creating an empty `.acadus/runs/<id>.json`; on a name clash a counter `-2`, `-3` is appended. Runs of one producer in one project are serialized by a lock keyed by project path and producer id, so two runs never read each other's half-written outputs. An empty placeholder that nothing was written to is deleted in the end; readers skip empty record files.
- **Kotlin:** `adapters/ExecutionService.kt` (`uniqueRunPrefix`, `producerLocks`)
- **Tests:** ExecutionServiceTest (`testRunsInTheSameMillisecondGetDistinctRecordNames`, `testRunsOfOneProducerAreSerializedAndGetDistinctIds`, `testReservedRunNameHoldsTheIdAndNoEmptyPlaceholderSurvivesARun`, `testRunRecordHasAStableRunIdEqualToItsFilePrefix`)
- **Strings:** none
- **VS Code:** Same: `fs.open(path, "wx")` for the claim, an in-memory mutex per project path and producer. A second window of VS Code (or acadus-exp) racing for the name is covered by the exclusive create.
- **Acceptance:** Start two regenerates of one producer within one millisecond (test with a fake clock): two distinct files, the second with the suffix `-2`, and the second process starts only after the first ends. No zero-byte `.json` remains.
- **Owner:** C5
- **Plan status:** Same

### RUN-08 Built-in run record lifecycle
- **Feature:** The record is written with state `running` (state history one entry, `started_at` set, `command`, `cwd`, `host_name`, `environment_identity`, `env_signature` derived from it, `tests` copied from the manifest, `runner: built-in`, `fingerprint_version: 2`) as soon as the id is claimed and before the process starts. At the end it is replaced atomically by the finished record with `exit_code`, `duration_ms`, `stdout_file` and `stderr_file` (only for a stream that has bytes; an empty log file is deleted), `stdout_hash`, `stderr_hash`, the fingerprint of RUN-10, and state `cancelled` (cancel), `failed` (timeout or nonzero exit), or `finished`. If the process cannot start or the run is interrupted before the final record, the record is moved to `failed` (exception) or `cancelled` (cancellation) with the exit code omitted; empty logs are removed.
- **Kotlin:** `adapters/ExecutionService.kt`, `model/RunRecords.kt`, `model/RunRecord.kt`
- **Tests:** ExecutionServiceTest (`testFinishedRunWritesAVersion2RecordWithEveryField`, `testFailedRunKeepsItsExitCodeAndIsFailed`, `testCommandThatCannotStartLeavesAFailedRecordWithoutAnExitCode`, `testRecordSaysRunningWhileTheCommandIsStillGoing`, `testTimeoutIsReportedAsTimeoutAndRecorded`, `testCancellationIsReportedAsCancelled`)
- **Strings:** exception text "Execution failed: <message>" (exit code 1, stdout empty)
- **VS Code:** Same, using the RUN-11 writer.
- **Acceptance:** While a 10 s script runs, `.acadus/runs/<id>.json` shows `"state": "running"` and no `exit_code`. After it ends the same file shows `finished`, `exit_code` 0, a `state_history` of two entries, `stdout_hash` of the captured bytes. A script that is missing a file: `failed`, `exit_code` 1, `.err` file named in `stderr_file`.
- **Owner:** C1
- **Plan status:** Same

### RUN-09 Built-in result and error mapping
- **Feature:** After the process ends, the result is built from the captured output: exit code, stdout and stderr text (UTF-8), duration, the log paths (only for non-empty logs), `timedOut`, `cancelled`, `runId`, `runner = built-in`. An exception while running returns exit code 1 with "Execution failed: <message>" and a `failed` record. A cancellation exception is rethrown after the record is set to `cancelled`.
- **Kotlin:** `adapters/ExecutionService.kt`
- **Tests:** ExecutionServiceTest
- **Strings:** see RUN-08
- **VS Code:** Cancellation token triggers process kill, record `cancelled`, and the promise rejects with a cancellation error that callers treat as "no result to show".
- **Acceptance:** Cancel a running built-in regenerate from the progress notification: the record is `cancelled`, `cancelled: true`, no rewrite dialog opens, and the notification says "<id> was cancelled".
- **Owner:** C5
- **Plan status:** Same

## Fingerprints and records (rules owned by acadus-exp)

### RUN-10 Fingerprint taken right after a run
- **Feature:** After the built-in run ends, the plugin refreshes the files the run could have written (artifact paths, non-glob inputs, the script), then computes: `inputs_hash` (version 2, with the environment identity of the interpreter used), `outputs_hash` per artifact for only those artifacts whose file was modified at or after the run start (a missing or older file has no hash, and an empty hash is dropped), `produced_at_commit` (full 40 or 64 hex id), `produced_dirty`, `in_git`, `repo_root` (relative to the project, only when the script's repository is not the project root's own), `patch_hash` (dirty only), `produced_at` (the time the fingerprint was taken). If anything fails the record is written without the fingerprint and cannot be exported.
- **Kotlin:** `adapters/ExecutionService.kt` (`fingerprintAfterRun`, `artifactsWrittenSince`, `repoRootRelativeToProject`), `engine/FingerprintService.kt`
- **Tests:** ExecutionServiceTest (`testRunRecordKeepsTheFingerprintAsItWasAfterTheRun`, `testOnlyOutputsModifiedSinceTheRunStartedCount`, `testDirtyRunRecordsThePatchHashAndACleanOneDoesNot`), RunFormatFixturesTest
- **Strings:** none
- **VS Code:** Same rules in `packages/core`; file refresh is a no-op (no VFS), but reads go through `ProjectTree` on disk.
- **Acceptance:** Run a producer that writes two artifacts, one of which already existed with an older mtime and is not rewritten: only the written one appears in `outputs_hash`. In a repo with a clean tree the record has the 40-char HEAD and `produced_dirty: false`; with an untracked script it has `produced_dirty: true` and a `patch_hash`.
- **Owner:** C1
- **Plan status:** Same

### RUN-11 Run record read and write
- **Feature:** Records read version 1 and 2: a JSON `null` reads like an absent key; unknown keys are kept in `extra` and written back; a version 1 record gets the documented defaults (runner `built-in`, state derived from cancelled then timed out then exit code, `timestamp` from the file name when absent, `state_history` one entry, `fingerprint_version` 1, `environment_identity` from `env_signature` as `bare` with `lock=<deps_hash>;python=<version>`). Rejected with a reason: not an object, not valid JSON, unsupported `schema_version`, no `producer_id`, no run id and no file name, a version 2 record missing `runner`, `state`, `state_history`, or `timestamp`, a state outside the six, a field of the wrong type. A writer emits version 2 only, as pretty-printed JSON (the indent width is under Unclear behaviour; acadus-exp's fixtures decide the byte form) with a trailing newline, omits `exit_code` while the run is queued or running or never started, keeps `timestamp` as `null` if absent, and replaces the file atomically (temp file in the same folder, atomic rename; on failure the temp file is removed and the old file stays).
- **Kotlin:** `model/RunRecords.kt`, `model/RunRecord.kt`
- **Tests:** RunRecordsTest, RunFormatFixturesTest (`testRecordCases`)
- **Strings:** RunRecordException messages (inline), listed in the test
- **VS Code:** `zod` schemas per F3 plus the same hand-written reader leniency. Instants are `yyyy-MM-ddTHH:mm:ss.SSSZ` (UTC, millisecond).
- **Acceptance:** Feed each fixture of `src/test/testData/run-format/records` through read then write: output equals acadus-exp's expected form. Round-trip a record with an unknown key `x_future`: the key survives. Kill the process during a write (test hook): no partial file, no `.tmp` file.
- **Owner:** C1
- **Plan status:** Same

### RUN-12 Run lifecycle transitions
- **Feature:** Allowed moves: queued to running, failed, cancelled, lost; running to finished, failed, cancelled, lost; lost to finished, failed, cancelled. A move to the current state is refused. `finished` needs exit code 0 (or none) and neither timed out nor cancelled; `failed` with exit code 0 needs `timed_out`. A transition appends `state_history`, sets `started_at` on the first `running`, sets `ended_at` and `duration_ms` (when not set) on a terminal state, and sets `cancelled` on `cancelled`. Illegal moves throw a `RunRecordException` with "a run in state '<from>' cannot move to '<to>'".
- **Kotlin:** `model/RunRecords.kt` (`transition`), `model/RunRecord.kt` (`RunState`)
- **Tests:** RunRecordsTest (`testFinishingAppendsTheStateAndSetsTheEndAndTheDuration`, `testCancellingSetsTheFlagAndFailingNeedsAFailure`, `testTheLifecycleTableIsEnforced`)
- **Strings:** inline exception texts
- **VS Code:** Same pure function.
- **Acceptance:** Table-driven unit test over all 36 state pairs matches the lifecycle table above; `finished` with exit code 2 throws.
- **Owner:** C1
- **Plan status:** Same

### RUN-13 Inputs hash, version 2
- **Feature:** `inputs_hash = "sha256:" + hex(SHA-256(...))` over: for each path in the sorted (UTF-16 code unit order), de-duplicated list of input paths, `path UTF-8 bytes` then the file's `sha256:<hex>` ASCII (a path that is a folder or missing is skipped); then `args` joined by NUL when non-empty; then `env` entries sorted by key as `k=v` joined by NUL when non-empty; then `NUL "environment:" kind ";" identity`; then, when params are non-empty, `NUL "params:" canonical JSON`; then, when a seed exists, `NUL "seed:" n`. The input paths are the explicit non-glob inputs, the script unless it is already an input, every arg that does not start with `-` and names an existing file or folder, and every file matched by an input glob (Java glob semantics through the file walk). Environment kinds allowed: `bare, venv, uv, conda, modules, docker, podman, apptainer`; an unknown kind or empty identity throws a fingerprint error.
- **Kotlin:** `engine/runformat/InputsHash.kt`, `engine/FingerprintService.kt`
- **Tests:** RunFormatFixturesTest (`testFingerprintCases`), FingerprintServiceTest (`testChangingScriptChangesInputsHash`, `testLatexEngineSettingDoesNotChangeInputsHash`, `testChangingUnrelatedFileDoesNotChangeInputsHash`, `testScriptIsImplicitInput`)
- **Strings:** none
- **VS Code:** Port byte for byte; the glob matcher must reproduce `FileSystems.getDefault().getPathMatcher("glob:...")` on `/` separated relative paths (risk R1; the fixture set includes glob cases and `env-utf16-order`).
- **Acceptance:** All fingerprint fixtures under `testData/run-format` pass. Changing a byte in a glob-matched file changes the hash; touching an unrelated file does not; changing `latexEngine` does not.
- **Owner:** C1
- **Plan status:** Same

### RUN-14 Inputs hash, version 1 (legacy check only)
- **Feature:** Fingerprints in `graph.json` without `fingerprintVersion` are version 1: sections 1 to 3 as in RUN-13, then an interpreter signature string `interpreter:<path>;version:<text>` (per-producer, from `ProvenanceGraphService.envSignatureFor`) or the older project-wide string `interpreter:<sdk home>;version:<text>;latex-engine:<engine>` (`legacyEnvSignature`). A version 1 hash is recomputed under version 1 (either signature) and never compared with a version 2 hash. The version 1 file walk uses the IDE's own ignore list; version 2 uses the fixed list `.git .hg .svn CVS _svn __pycache__ .DS_Store vssver.scc vssver2.scc` and the suffixes `.pyc .pyo .rbc .yarb ~`, and does not enter symlinked folders.
- **Kotlin:** `engine/runformat/InputsHash.kt`, `engine/runformat/ProjectTree.kt`, `engine/FingerprintService.kt`, `engine/ProvenanceGraphService.kt`
- **Tests:** RunFormatFixturesTest, FingerprintServiceTest, StalenessDetectorTest
- **Strings:** none
- **VS Code:** Required so a project fingerprinted by PyCharm 0.1.0 stays checkable. The legacy walk depends on the IDE ignore setting and cannot be reproduced exactly: port the version 2 walk and use it for version 1 (record the difference in PORT_NOTES) unless the lead decides otherwise.
- **Acceptance:** A `graph.json` fixture with no `fingerprintVersion` and a version 1 hash verifies as fresh when inputs are unchanged and stale when one changes.
- **Owner:** C1
- **Plan status:** Same

### RUN-15 Canonical JSON for params
- **Feature:** Params are hashed as canonical JSON (subset of RFC 8785): no whitespace, object keys sorted by UTF-16 code units at every depth, minimal string escapes (`\" \\ \b \t \n \f \r`, others below 0x20 as `\u00xx`, everything else literal), numbers as ECMAScript prints them (`1.0` is `1`, `1e21` is `1e+21`, shortest round-trip digits), `true false null`. Refused with a fingerprint error: NaN, infinity, an integer beyond 2^53 - 1.
- **Kotlin:** `engine/runformat/CanonicalJson.kt`
- **Tests:** RunFormatFixturesTest (`testCanonicalJsonCases`)
- **Strings:** "params integer <n> is beyond 2^53 - 1; pass it as a string", "params cannot hold NaN or infinity"
- **VS Code:** JavaScript `Number.prototype.toString` gives the same text for doubles; BigInt parsing for integers; keys sorted with the default `Array.sort` (UTF-16 order), not `localeCompare`.
- **Acceptance:** The canonical JSON fixtures pass, including `env-utf16-order` style cases with astral characters.
- **Owner:** C1
- **Plan status:** Same

### RUN-16 Output hash
- **Feature:** A figure or a value without selector hashes the file's bytes (`sha256:<hex>`). A value with a selector hashes the UTF-8 bytes of the formatted value. The text read is UTF-8 with invalid bytes as U+FFFD. `csv:` selectors use the CSV selector, anything else the JSON selector. No hash (null) when the file does not exist, the selector finds nothing, or the `format` is outside the fixed set: literal text, `%%`, `%[flags][width][.precision]f` with flags `- + space 0 , (`, plus `.Nf` and `.N%`; such a value still renders in the manuscript but its artifact cannot report `OUTPUT_DRIFTED`. Formatting uses the root locale. A folder artifact has no hash. Value hashes are cached per file version, selector and format.
- **Kotlin:** `engine/runformat/OutputHash.kt`, `engine/JsonSelector.kt`, `engine/CsvSelector.kt`, `engine/FingerprintService.kt`
- **Tests:** RunFormatFixturesTest (`testValueCases`, `testFormattingIgnoresTheDefaultLocale`, `testFormatsOutsideTheFixedSetAreRefusedWhenHashedAndStillShown`), FingerprintServiceTest (`testValueArtifactHashTracksSelectedValue`, `testFigureArtifactHashesWholeFile`, `testJsonSelectorFormat`, `testJsonSelectorPrintfFormat`)
- **Strings:** none
- **VS Code:** Same; the formatter is a hand-written printf subset (JS has no `String.format`). The Kotlin code calls `String.format(Locale.ROOT, ...)`, which rounds half up on the exact decimal expansion of the double; the port must do the same (confirm against the fixtures).
- **Acceptance:** Value fixtures pass; `%.3f` of 0.0005 and of 2.5e-4 matches the expected files; `%e` produces a manuscript value but no `outputs_hash` entry.
- **Owner:** C1
- **Plan status:** Same

### RUN-17 Environment identity
- **Feature:** The identity of a run's environment is `{kind: "bare", identity: "lock=<sha256:...>;python=<version>"}` (the `lock=` part only when a lockfile exists at the project root: first of `uv.lock, poetry.lock, pdm.lock, Pipfile.lock, requirements.lock, conda-lock.yml`; `python=unknown` when the interpreter's version cannot be read, with `details.note` "The interpreter's version could not be determined."). `details` is informational and never hashed or exported. The interpreter version is probed once per interpreter path (`<python> --version`, text after "Python"), cached for the process.
- **Kotlin:** `engine/FingerprintService.kt` (`environmentIdentity`, `lockHash`), `engine/ProvenanceGraphService.kt` (`pythonVersion`)
- **Tests:** FingerprintServiceTest, ExecutionServiceTest
- **Strings:** the `details.note` text above
- **VS Code:** Same. acadus-exp-run records carry their own identity (`venv`, `uv`, ...); the plugin never recomputes it for those runs.
- **Acceptance:** With `uv.lock` present the identity contains `lock=sha256:` of its bytes; deleting the interpreter makes it `python=unknown` and the inputs hash differs from the one with a known version.
- **Owner:** C1
- **Plan status:** Same

### RUN-18 Git rules for commit, dirty flag, and patch hash
- **Feature:** Git state is read with the `git` command (each call `--no-optional-locks`, 15 s timeout, output through a temp file, stderr discarded), never the IDE's change list. Repository root: `rev-parse --show-toplevel` from the script's folder. Commit: `rev-parse HEAD` accepted only as a 40 or 64 char lower-case hex id (an abbreviated id is not accepted; upper case is lowered). `dirty` is true when `status --porcelain=v1 --untracked-files=no` has output, or when any own file (script, inputs including globs as `:(glob)` pathspecs, args that are not flags and exist) is untracked, ignored or changed (`status --porcelain=v1 -z --untracked-files=all --ignored -- <specs>`). `patch_hash` is set when dirty: SHA-256 over `git -c core.quotepath=false -c diff.noprefix=false -c diff.mnemonicPrefix=false -c diff.renames=false diff --binary --full-index --no-ext-diff --no-textconv --no-color --no-renames HEAD --` (skipped before the first commit), then for each untracked or ignored own file (root-relative, sorted by UTF-16, folders expanded without entering symlinks): NUL `untracked:` path NUL `sha256:` hash. Outside a repository: `in_git: false`, no commit. Before the first commit: in git, `commit: null`.
- **Kotlin:** `adapters/GitHead.kt`
- **Tests:** GitHeadTest, RunFormatFixturesTest (`testGitCases`)
- **Strings:** none
- **VS Code:** Same command lines through `ProcessRunner`. Binary diffs depend on git's zlib output; the fixtures decide which git builds are accepted.
- **Acceptance:** All `GitHeadTest` scenarios as vitest tests with a temp repository: untracked script is dirty, ignored script is dirty, modified tracked script dirty, clean tree not dirty, untracked unrelated file not dirty, nested repo uses its own root, patch hash moves with the tracked change and with the untracked file, before-first-commit patch hash covers untracked files only.
- **Owner:** C1
- **Plan status:** Same

### RUN-19 Fingerprint version check and unknown versions
- **Feature:** `inputsHashMatches(producer, recorded, version)`: version 2 compares the version 2 hash; version 1 compares either version 1 signature; any other version returns false. Staleness reports a fingerprint of an unknown version as a distinct reason with `stale.fingerprintVersion` ("Fingerprint from a newer Acadus") and the explanation `stale.fingerprintVersion.explain` ("This fingerprint was written by a newer version of Acadus (fingerprint version {0}) and cannot be checked here. Regenerate the artifact, or update the plugin."). New fingerprints record version 2.
- **Kotlin:** `engine/FingerprintService.kt`, `engine/StalenessDetector.kt`
- **Tests:** StalenessDetectorTest, FingerprintServiceTest
- **Strings:** `stale.fingerprintVersion`, `stale.fingerprintVersion.explain`
- **VS Code:** Same keys moved to a message table.
- **Acceptance:** A `graph.json` fingerprint with `fingerprintVersion: 3` shows the "Fingerprint from a newer Acadus" reason in the Issues view and Explain Freshness with the version number substituted.
- **Owner:** C2
- **Plan status:** Same

### RUN-20 Hash caches, passes, and the racy window
- **Feature:** File hashes are cached by (path, modification time, size); a hash of a file modified within 2000 ms of now is not cached (the clock resolution could hide a second write). One staleness pass shares one project walk (`inPass`); nested passes join the outer one. Caches are trimmed above 20,000 entries after a pass. `invalidateCache()` clears all three caches and is called after a run and before propagation reads outputs. The file walk skips the fixed ignore list (RUN-14) and does not follow symlinked folders.
- **Kotlin:** `engine/FingerprintService.kt`, `engine/runformat/ProjectTree.kt`
- **Tests:** PerformanceGuardsTest (`testInputsHashesInsideAPassEqualTheHashesOutsideIt`, `testAPassSeesAFileAddedAfterThePreviousPass`), StalenessBenchmarkTest
- **Strings:** none
- **VS Code:** Same cache keys (mtimeMs, size). Hashing must run off the extension host's hot path (worker thread or async streams), never `readFileSync` in a provider.
- **Acceptance:** Benchmark test on the generated large project passes within the Kotlin test's bounds; a file rewritten with identical size and mtime within 2 s is rehashed.
- **Owner:** C1
- **Plan status:** Same

## The acadus-exp runner

### RUN-21 acadus-exp command contract
- **Feature:** Every call is `acadus-exp -q --project <root> <args...>` run in the project root with the console environment. `-q` makes the last non-blank line of stdout the command's JSON object; the parser takes that line when it starts with `{`. A result is `ok` when the process started, did not time out, exited 0, has JSON, and the JSON `status` is not `failure`. Failure message order: start error ("acadus-exp could not start: <message>"), timeout ("acadus-exp did not answer in time"), no JSON with exit 0 ("acadus-exp printed no JSON line"), else JSON `reason`, JSON `error`, the last non-blank stderr line, "acadus-exp exited with code <n>". The JSON `code` is the stable failure code (`unknown-target`, `lock-held`, `run-not-found`, `host-unreachable`, `auth-failed`, `host-key`, ...). Default timeout 60 s; `--version` 20 s.
- **Kotlin:** `adapters/exp/AcadusExpCli.kt`
- **Tests:** AcadusExpRunnerTest (`testMalformedJsonIsAFailureAndNotACrash`, `testAnExecutableThatPrintsNothingIsAFailure`, `testNonZeroExitWithAFailureLineIsReportedWithItsReason`), TargetCatalogTest
- **Strings:** the failure messages quoted above (inline)
- **VS Code:** `AcadusExpCli` in `packages/core` over `ProcessRunner`; tests use the copied fake acadus-exp script (`src/test/testData/fake-acadus-exp/acadus-exp`).
- **Acceptance:** Against the fake: an answer with `status: failure, reason: X, code: unknown-target` surfaces "X (unknown-target)"; an executable that prints nothing yields "acadus-exp printed no JSON line"; a path that does not exist yields "acadus-exp could not start: ...".
- **Owner:** C5
- **Plan status:** Same

### RUN-22 acadus-exp executable detection
- **Feature:** Candidates in order: the configured value (a path containing a separator must be executable; a bare name is looked up on PATH), `acadus-exp` on PATH (login shell PATH on macOS), `~/.local/bin/acadus-exp`, `<root>/.venv/bin/acadus-exp`, `<root>/venv/bin/acadus-exp`. Duplicates (same absolute path) are listed once. The executable used by a run is the configured one when a value is set (never replaced by another when it does not run: acadus-exp then counts as missing), else the first candidate. Each candidate carries its source (`configured`, `PATH`, `uv tool`, `project venv`). `uv` is found on PATH, then `~/.local/bin/uv`, then `~/.cargo/bin/uv`.
- **Kotlin:** `adapters/exp/AcadusExpCli.kt` (`detect`, `resolve`, `version`), `adapters/exp/AcadusExpInstaller.kt` (`findUv`)
- **Tests:** RunnerSettingsTest (`testAConfiguredExecutableIsFoundAndNeverReplacedByAnother`, `testDetectListsEverythingItFindsWithItsSource`, `testWithNoExecutableNothingRunsAndNothingSwitches`)
- **Strings:** source labels above
- **VS Code:** Same order. Add the Windows locations (`Scripts\acadus-exp.exe` in a venv, `%USERPROFILE%\.local\bin`) because the Kotlin code only has `bin/` paths; record in PORT_NOTES as an extension of the Kotlin behaviour.
- **Acceptance:** With acadus-exp both in `.venv/bin` and on PATH, the first is `PATH`; setting the path setting to `/bad/acadus-exp` makes detection list nothing for `configured` and runs fail with the missing notification even though PATH has one.
- **Owner:** C5
- **Plan status:** Same

### RUN-23 acadus-exp run: start and follow
- **Feature:** The runner starts `run <producer> --detach [--target T] [--param NAME=VALUE]... (sorted by name) [--seed N] [--timeout S]`, with a 15 minute limit on the start call (a first run of an environment may install it). The progress text is "Running <producer id> with acadus-exp...". If the answer has no `run_id`: when the progress was cancelled the result is exit 1, stderr "Cancelled", `cancelled: true`; else exit 1 with `<failure message> (<code>)` and failure code `<code>` or `no-answer`; no run exists. With a run id the runner tracks it in `RunMonitorService`, publishes `runsChanged`, and either uses the settled summary as it is or follows the run (RUN-26). The run record is acadus-exp's own in `.acadus/runs/`.
- **Kotlin:** `adapters/exp/AcadusExpRunner.kt`, `adapters/exp/ExpModels.kt`
- **Tests:** AcadusExpRunnerTest (`testTheRunIsStartedDetachedAndPolledUntilItEnds`, `testTargetParamsAndSeedReachTheCommandLine`, `testNoTargetMeansNoTargetFlagSoAcadusExpDecides`, `testRunFailureBeforeAnyRunCarriesTheCode`, `testASettledSummaryAtStartIsNotPolled`)
- **Strings:** "Running <id> with acadus-exp...", "Cancelled"
- **VS Code:** Same argv. `Progress.report({message})` carries the latest log line (RUN-26).
- **Acceptance:** Against the fake: the recorded argv for a request with target `hpc`, param `lr=0.1` and seed 7 is `-q --project <root> run train --detach --target hpc --param lr=0.1 --seed 7` (the `--timeout` flag follows only for a local target, RUN-24); an unknown target gives a notification "<id> was not run" with "(unknown-target)".
- **Owner:** C5
- **Plan status:** Same

### RUN-24 Execution timeout only for local targets
- **Feature:** The user's execution timeout (default 300 s) is passed as `--timeout <seconds>` only when the run goes to a target on this machine. The runner calls `targets list`, picks the request's target, else the producer's `target:`, else the configured default; with no target configured, the implicit local target. A target whose host is `local` gets the timeout; a remote or Slurm target gets none (a queue wait of hours is not a hang). A failing `targets list` means no `--timeout`. A timeout of 0 or less passes none.
- **Kotlin:** `adapters/exp/AcadusExpRunner.kt` (`executionTimeoutFor`)
- **Tests:** AcadusExpRunnerTest (`testTheExecutionTimeoutIsPassedForALocalTargetOnly`)
- **Strings:** none
- **VS Code:** Same.
- **Acceptance:** Fake with a `local` and an `hpc` target: a run on `local` has `--timeout 300` in argv; a run on `hpc` has none.
- **Owner:** C5
- **Plan status:** Same

### RUN-25 Mapping a settled run to a result
- **Feature:** `finished` gives exit code 0. `failed` keeps the summary's exit code, else 1. `cancelled` gives `cancelled: true`. `lost` gives exit 1 and failure code `lost`. stdout and stderr come from the log files the summary names (`stdout_file`, `stderr_file`, read from `.acadus/runs/`; names containing `/` or `\` are ignored), else from the text streamed during the watch. Notes appended to stderr: "Lost contact with run <id>: <reason>. The run was left as it is; Refresh status in the Runs tab shows where it stands." (watch gave up while the run was not settled), "Run <id> is lost: its job is gone without a result.", and for a failed run with empty stderr the summary's `reason` or "Run <id> failed.". No summary at all: exit 1, failure code `no-answer`, stderr the lost-contact text or "acadus-exp gave no answer for the run". Duration is the summary's `duration_ms`, else the elapsed time.
- **Kotlin:** `adapters/exp/AcadusExpRunner.kt` (`toResult`), `adapters/exp/RunWatcher.kt` (`readRunLog`)
- **Tests:** AcadusExpRunnerTest (`testFinishedRunIsASuccessAndKeepsItsLogs`, `testFailedRunKeepsItsExitCodeAndStderr`, `testFailedRunWithoutAnExitCodeIsStillAFailure`, `testCancelledRunIsReportedCancelled`, `testLostRunIsAFailureThatSaysSo`, `testALostConnectionDuringPollingStopsTheWatchAndLeavesTheRun`, `testPropagationWorksOnWhatAnAcadusExpRunLeavesBehind`)
- **Strings:** the three notes above (inline)
- **VS Code:** Same mapping.
- **Acceptance:** One test per state against the fake, asserting exit code, `cancelled`, failure code and the appended stderr note.
- **Owner:** C5
- **Plan status:** Same

### RUN-26 Run watcher: polling, log streaming, back-off
- **Feature:** The watcher polls `status <run>` with a delay that starts at 500 ms, grows by a factor 1.6, and is capped at 5000 ms. After each answer it reads `logs <run> [--stderr] --offset <n> --limit 65536` repeatedly until a chunk is shorter than 65536 bytes, advancing by `next_offset` (else by the chunk's byte length). It reports each state change once. The watch ends on `finished`, `failed`, `cancelled` or `lost` (a `lost` run may still finalize later, but nothing is running that the IDE can watch). `status` answering `run-not-found` ends the watch with that message as the lost-contact reason. Any other answer without a `state` counts as a failed poll; 30 failed polls in a row end the watch with the failure message and leave the run as it is. The progress sub-text is the last non-blank log line cut to 120 characters.
- **Kotlin:** `adapters/exp/RunWatcher.kt`
- **Tests:** AcadusExpRunnerTest (`testTheRunIsStartedDetachedAndPolledUntilItEnds`, `testALostConnectionDuringPollingStopsTheWatchAndLeavesTheRun`), RunMonitorServiceTest
- **Strings:** none
- **VS Code:** `PollPolicy` object replaceable in tests (the Kotlin `RunWatcher.defaultPolicy`), sleeping in 100 ms steps so a cancel is noticed.
- **Acceptance:** Fake that answers `queued`, `running` (twice), `finished`: the progress reports three transitions, stdout equals the concatenated chunks. Fake that never answers JSON: the watch stops after 30 polls and the notification says it lost contact.
- **Owner:** C5
- **Plan status:** Same

### RUN-27 Connection problems on remote targets
- **Feature:** `host-unreachable`, `auth-failed` and `host-key` from `status` are connection problems, not failures: the job keeps running on the host. The watch shows the notice "Connection problem (<code>), the job is still running. Trying again." as progress sub-text, does not count the poll as a failure, backs off up to 30,000 ms, and clears the notice when the host answers. After a cancel was sent, if the host stays unreachable for more than 90,000 ms, the watch stops with "the host could not be reached to confirm the cancel (<code>)". If the run does not stop within 90,000 ms after cancel: "the run did not stop after it was asked to cancel".
- **Kotlin:** `adapters/exp/RunWatcher.kt`
- **Tests:** AcadusExpRunnerTest (`testAConnectionProblemWhileWatchingDoesNotFailTheRunAndPollingGoesOn`, `testEveryConnectionCodeKeepsTheWatchGoing`, `testTheNoticeSaysTheJobIsStillRunningAndClearsWhenTheHostAnswers`, `testCancellingDuringAConnectionProblemStopsWaitingAfterTheGracePeriod`)
- **Strings:** the three texts above (inline)
- **VS Code:** Same policy values.
- **Acceptance:** Fake returning `host-unreachable` for 5 polls then `running`, `finished`: result succeeds, run not marked failed, notice appears and disappears.
- **Owner:** C5
- **Plan status:** Same

### RUN-28 Cancelling an acadus-exp run
- **Feature:** Cancelling the progress sends `cancel <run>` once (checked before each poll and during sleeps), then keeps polling until the run settles, and returns a `cancelled` result. A cancel before a run id exists returns the "Cancelled" result. Cancelling from the Runs tab calls `cancel <run>` and shows the new state after a reload; calling it twice is safe.
- **Kotlin:** `adapters/exp/RunWatcher.kt`, `adapters/exp/RunMonitorService.kt` (`cancel`)
- **Tests:** AcadusExpRunnerTest (`testCancellingTheIndicatorSendsCancelAndReportsCancelled`), RunMonitorServiceTest (`testCancelFromTheRunsTabStopsARunAndIsSafeTwice`, `testCancellingAResumedRunFromTheTaskView`)
- **Strings:** none
- **VS Code:** `withProgress({cancellable: true})`; token cancellation sends the cancel.
- **Acceptance:** Start a slow fake run, press the notification's Cancel: the fake receives exactly one `cancel` and the record ends `cancelled`.
- **Owner:** C5
- **Plan status:** Same

### RUN-29 acadus-exp installer
- **Feature:** Install runs `<uv> tool install git+https://github.com/JetBrains-Research/acadus-exp.git` with stderr merged, a 10 minute limit, line by line output into the progress sub-text (first 120 chars). Outcome ok when exit 0 and no timeout. Without `uv`, nothing runs and the caller shows the command. It never changes a setting. Start failure: "uv could not start: <message>".
- **Kotlin:** `adapters/exp/AcadusExpInstaller.kt`
- **Tests:** RunnerSettingsTest (`testInstallRunsUvToolInstallWithTheRepositoryUrl`, `testAFailedInstallReportsItsOutput`, `testInstallCommandIsTheDocumentedOne`)
- **Strings:** progress title "Installing acadus-exp", text "uv tool install acadus-exp"
- **VS Code:** Same, as a cancellable progress notification.
- **Acceptance:** With a fake `uv` on PATH that records its argv: the argv is `tool install git+https://github.com/JetBrains-Research/acadus-exp.git`.
- **Owner:** C5
- **Plan status:** Same

### RUN-30 Missing and installed notifications
- **Feature:** When a run result has failure code `acadus-exp-missing`, an error notification "acadus-exp is not installed" with the text "The runner is set to acadus-exp, and the plugin found no acadus-exp executable (PATH, ~/.local/bin, the project's .venv/bin), so nothing was run." and actions "Install acadus-exp", "Use the built-in runner", "Open Acadus Settings". Install without uv: warning "uv was not found" with "Install uv (https://docs.astral.sh/uv/), then run:" and the command, action "Copy command". After install: info "acadus-exp installed" with "Found at <path>." (or the text "The install finished, but the plugin still does not find acadus-exp. Set its path in Settings > Tools > Acadus."), or error "Installing acadus-exp failed" with the last 8 output lines, "uv did not finish in time." on timeout, and "Command: <install command>".
- **Kotlin:** `ui/AcadusNotifications.kt`
- **Tests:** RunnerSettingsTest
- **Strings:** inline literals quoted above
- **VS Code:** `vscode.window.showErrorMessage` with action buttons; "Copy command" uses `env.clipboard`.
- **Acceptance:** With acadus-exp removed, regenerate shows the notification with three buttons; "Install acadus-exp" starts a progress notification; "Open Acadus Settings" opens the settings editor filtered to the runner setting.
- **Owner:** E1
- **Plan status:** Same

### RUN-31 Use the built-in runner action
- **Feature:** The notification action sets the project's runner to `built-in` (the only code path that does) and shows info "The built-in runner is selected for this project" with "It runs Python scripts on this machine. Settings > Tools > Acadus switches back to acadus-exp."
- **Kotlin:** `ui/AcadusNotifications.kt` (`useBuiltInRunner`)
- **Tests:** RunnerSettingsTest (`testOnlyTheExplicitActionSwitchesToTheBuiltInRunner`)
- **Strings:** inline, quoted
- **VS Code:** Writes the workspace folder setting (not the user setting). The follow-up text names the VS Code setting.
- **Acceptance:** Click the action: the workspace `.vscode/settings.json` has the runner `built-in`, user settings unchanged.
- **Owner:** E1
- **Plan status:** Same

## Runs that outlive the IDE

### RUN-32 Resuming runs left in flight
- **Feature:** On project open, if `.acadus/jobs/` contains at least one `.json` file (the cheap guard before any process starts) and acadus-exp is the runner and is installed, the plugin runs `runs --active --limit 0` (falling back to `status` with no run when the first call has no JSON line, for an acadus-exp without `--active`) on a pooled thread, and starts one background task per run that is queued or running and not already followed ("Acadus: run <id> (<state>)", cancellable). A `lost` run is shown in the Runs tab and not followed. A run followed by a regenerate is tracked and never resumed twice. The task title is "Run <id>" with sub-text updates "Run <id>: <state>". Cancelling the task cancels the run.
- **Kotlin:** `adapters/exp/RunMonitorService.kt`, `startup/AcadusStartupActivity.kt`
- **Tests:** RunMonitorServiceTest (`testWithNoJobFilesNothingIsAskedOfAcadusExp`, `testARunLeftInFlightIsFoundAgainOnProjectOpen`, `testARunSomeoneIsAlreadyFollowingIsNotResumedTwice`, `testNothingIsResumedWithTheBuiltInRunner`, `testNothingIsResumedWhenAcadusExpIsMissing`, `testFollowingAResumedRunToItsEnd`, `testCancellingAResumedRunFromTheTaskView`, `testAnOlderAcadusExpWithoutRunsActiveIsAskedForStatusInstead`)
- **Strings:** "Acadus: run <id> (<state>)", "Run <id>", "Run <id>: <state>"
- **VS Code:** Activation on `workspaceContains:.acadus/manifest.yaml` triggers `resumeInFlightAsync`; each followed run is a `withProgress` notification (location Notification) with a Cancel button.
- **Acceptance:** Start a long fake run, reload the VS Code window: after activation a progress notification for the run appears, and when the run ends the notification of RUN-33 appears. With an empty `.acadus/jobs/` the fake sees no call.
- **Owner:** C5
- **Plan status:** Same

### RUN-33 Notification when a resumed run ends
- **Feature:** When a followed run that no regenerate waits for ends, a notification says: finished "Run <id> finished" (info, with "Its outputs are in the project. Propagate them to update the manuscript." and the action "Propagate from Current Outputs" when the producer is known), cancelled "Run <id> was cancelled" (info), lost "Run <id> is lost" (warning, "Its job is gone without a result."), failed "Run <id> failed (exit <n>)" (error, the summary's reason), and when the watch lost contact "Lost contact with run <id>" (warning) with "<reason>. The run was left as it is; Refresh status in the Runs tab shows where it stands.". Nothing is propagated without the click.
- **Kotlin:** `ui/AcadusNotifications.kt` (`notifyResumedRunEnded`)
- **Tests:** RunMonitorServiceTest (`testFollowingAResumedRunToItsEnd`)
- **Strings:** inline, quoted
- **VS Code:** Notification with an action button invoking `acadus.propagateFromOutputs` for the producer id.
- **Acceptance:** After a resumed fake run finishes, the notification has exactly one action and clicking it runs propagate-only for that producer (RUN-42).
- **Owner:** E1
- **Plan status:** Same

### RUN-34 Cancel and Refresh Status commands for a run
- **Feature:** `cancel <run>` and `status <run>` (which also finalizes a run that ended) return the run summary or nothing when acadus-exp does not answer; after each, the Runs tab reloads. `hasActiveRecords()` reads `.acadus/runs/*.json` and is true when any record is `queued` or `running`, without starting a process.
- **Kotlin:** `adapters/exp/RunMonitorService.kt`
- **Tests:** RunMonitorServiceTest (`testCancelFromTheRunsTabStopsARunAndIsSafeTwice`, `testRefreshStatusFinalizesARunThatEnded`, `testRefreshOfAnUnknownRunGivesNothing`)
- **Strings:** none
- **VS Code:** Same service methods behind RUN-36.
- **Acceptance:** Refresh a run whose process has ended behind the IDE's back: the record becomes `finished` or `failed` and the Runs view updates.
- **Owner:** C5
- **Plan status:** Same

## Targets

### RUN-35 Target catalog
- **Feature:** `targets list` gives targets with `name`, `valid`, `default`, `summary.{host,scheduler,env}`, `problems`; the list's `default` and `problems` are kept. With no targets configured the list is the single implicit `local` target (host `local`, scheduler `direct`, env `bare`, valid, default), which is not passed to `run --target` (unknown to acadus-exp). `targets check [NAME]` gives `{target, checks:[{check,status: ok|warning|failed,message}], failed, warnings}`; a result with checks is a check result even when its status is failure; a failure line without checks is an error. The implicit local target is checked as the default (no name passed). Preselection order: last target of the producer, else the producer's manifest `target:` (or the experiment's), else the configured default, else the first valid target; invalid targets are never preselected. acadus-exp missing gives the error "acadus-exp is not installed". Timeout for `check` is 180 s.
- **Kotlin:** `adapters/exp/TargetCatalog.kt`, `adapters/exp/ExpModels.kt`
- **Tests:** TargetCatalogTest, RunnerToolsTest
- **Strings:** "acadus-exp is not installed"
- **VS Code:** Same logic in `packages/core`.
- **Acceptance:** Fake with targets `local`, `hpc` (invalid): preselect order test; `check local` with no configured targets runs `targets check` with no name.
- **Owner:** C5
- **Plan status:** Same

### RUN-36 Target picker when regenerating
- **Feature:** When acadus-exp is the runner and more than one valid target exists, regenerating one producer from the UI asks for a target ("Run <producer> on a target": combo of valid targets as `<name> (default)  <host, scheduler, env>`, a comment line "Not offered, invalid: <name> (<first problem>); ...", the button "Check target" which shows "Checking <target>..." and then `[status] check: message` lines with "All checks passed." or "<n> check(s) failed." or "The check did not run.", and the OK button "Run"). With one valid target, the built-in runner, or an error loading targets, no dialog appears and the run uses the remembered, manifest, or default target. The choice is remembered per producer (RUN-38). Loading shows a modal progress "Loading acadus-exp targets". Regenerate All Stale, the intention, and auto-regenerate never ask.
- **Kotlin:** `ui/TargetPicker.kt`, `actions/RegenerateRunner.kt`
- **Tests:** TargetCatalogTest (`testThePickerIsHiddenForTheBuiltInRunnerAndForASingleTarget`, `testPreselectionPrefersTheLastChoiceThenTheManifestThenTheDefault`, `testTheChoiceIsRememberedPerProducer`)
- **Strings:** inline, quoted
- **VS Code:** Quick pick with the target list (description is the summary, detail shows problems); a "Check target" button in the quick pick toolbar opens a result message. Cancelling the quick pick cancels the run. (Plan: forms are E5.)
- **Acceptance:** With two valid targets, "Regenerate and Propagate" shows the picker preselecting the remembered one; Escape starts no run; with one target no picker appears.
- **Owner:** E5
- **Plan status:** Same

### RUN-37 Check Target command
- **Feature:** The Provenance tab's context menu on a producer or artifact has "Regenerate on Target…" (always asks, RUN-36) and "Check Target…", both only when acadus-exp is the runner. Check Target runs `targets check` for the producer's remembered target, else its manifest target, else the default, as a background task "Checking target <name>", and shows an info message titled "Target <name>" with "All checks passed.\n\n" (when ok) plus the check lines, or the error text.
- **Kotlin:** `ui/TargetPicker.kt` (`CheckTargetAction`), `ui/AcadusToolWindowFactory.kt`
- **Tests:** TargetCatalogTest
- **Strings:** "Regenerate on Target…", "Check Target…"
- **VS Code:** Tree item context commands `acadus.regenerateOnTarget` and `acadus.checkTarget` (Proposed ids, no Kotlin action ids), `when: view == acadus.provenance && viewItem =~ /producer|artifact/ && acadus.runner == acadus-exp`.
- **Acceptance:** Right-click a producer in the Provenance view with the built-in runner: neither entry shows; with acadus-exp both do, and "Check Target…" lists the checks.
- **Owner:** E4
- **Plan status:** Same

### RUN-38 Remembered target per producer
- **Feature:** The last target chosen for each producer is stored per user and project, out of git (producer id to target name). Choosing the implicit local target removes the entry (no name passed). `ExecutionService.runScript` uses the remembered target.
- **Kotlin:** `settings/RunnerSettings.kt` (`AcadusWorkspaceSettings`)
- **Tests:** RunnerSettingsTest (`testTheLastTargetPerProducerIsRememberedInTheWorkspaceFile`), TargetCatalogTest
- **Strings:** none
- **VS Code:** `workspaceState` (per workspace folder), key `acadus.lastTargets`. Not in `.vscode/settings.json`.
- **Acceptance:** Choose target `hpc` for producer `train`; reload; the next regenerate preselects `hpc`.
- **Owner:** E1
- **Plan status:** Same

## Propagation after a run

### RUN-39 Regenerate one producer and propagate
- **Feature:** Steps in order: look the producer up (unknown id gives exit code 1 and stderr "Unknown producer: <id>"); snapshot the bindings as rendered before the run; run through the runner (the remembered target when none is given); if the run did not succeed, return its result and do nothing else (no values file, no fingerprint); refresh the output files and clear the hash caches; for each artifact compute old and new output hash and whether it changed; for each changed value artifact with a prior rendered text different from the new one, record old to new; ask the AI rewrite for each affected paragraph (see `rewrites.md`); write the generated values file when LaTeX bindings exist; store the graph fingerprint (RUN-40); rebuild the graph; recompute staleness; publish `propagationCompleted`; trigger the PDF sync (`onValuesWritten`, errors ignored). The result lists artifact updates, proposed rewrites, and the number of rewrite attempts. Progress texts: "Running <producer.runSummary>...".
- **Actions:** Acadus.RegenerateElement
- **Kotlin:** `engine/PropagationService.kt`, `model/PropagationResult.kt`
- **Tests:** PropagationServiceTest, PropagationRewriteTest, LaTeXPropagationTest, AcadusExpRunnerTest (`testPropagationWorksOnWhatAnAcadusExpRunLeavesBehind`)
- **Strings:** "Unknown producer: <id>", "Running <summary>..."
- **VS Code:** Same function in `packages/core`; the review of rewrites goes through `Prompts.review` (E5).
- **Acceptance:** Change a script input, regenerate: the output hash changes, the generated values file has the new value, the graph fingerprint is updated, one rewrite proposal opens in the review editor. A failing script leaves the values file and fingerprint untouched and shows the failure notification (RUN-43).
- **Owner:** C3
- **Plan status:** Same

### RUN-40 Graph fingerprint after propagation
- **Feature:** After a successful run or a propagate-only, a graph fingerprint is stored for the producer in `.acadus/graph.json`: `inputsHash` (version 2, current interpreter's environment), `outputsHash` per artifact (the new hashes of every artifact, including unchanged ones), `producedAtCommit` as the first seven characters of the IDE's current revision (`VcsProvenanceService`, first repository only), `producedAtIso` now, `producedDirty` from the IDE's change list (any staged or listed change), `fingerprintVersion` 2. This differs from the run record's fingerprint (full commit, git-command dirtiness): both exist and must stay as they are. `graph.json` is saved atomically (temp file then replace, working on Windows); unreadable entries are copied to `graph.json.corrupt` with a problem message and do not wipe the other fingerprints.
- **Kotlin:** `engine/PropagationService.kt`, `adapters/VcsProvenanceService.kt`, `engine/ProvenanceGraphService.kt`, `model/ProvenanceModel.kt`
- **Tests:** PropagationServiceTest, ProvenanceGraphServiceTest, StalenessDetectorTest
- **Strings:** problem text ".acadus/graph.json could not be fully read because <reason>. A copy was saved as .acadus/graph.json.corrupt. Artifacts whose fingerprints were lost show as never produced until they are regenerated."
- **VS Code:** `VcsProvenanceService` reads HEAD and dirtiness through the `git` command (the Git extension API is optional), so the 7-character commit and a "dirty if `git status --porcelain` is non-empty" rule replace the IDE change list. Record the dirtiness rule in PORT_NOTES. `.acadus/graph.json` is shared with PyCharm.
- **Acceptance:** After regenerate in a repo, `graph.json` holds a 7-char `producedAtCommit` while the run record holds the 40-char id. Corrupt one fingerprint entry by hand: other fingerprints survive and a problem notification appears.
- **Owner:** C2
- **Plan status:** Same

### RUN-41 Regenerate All Stale
- **Feature:** Takes the current stale artifacts, maps them to producers, expands to every downstream producer (a producer whose declared inputs include another's artifact paths) and orders them topologically. For each producer in order: stop if cancelled; skip a producer that was not initially stale and is not stale by a live recheck (`fresh=true`, so an upstream run that left a byte-identical output does not trigger a rerun); if an upstream producer failed, add a "not run" result with "Not run because upstream producer '<id>' did not finish." and block its downstream too; otherwise regenerate (the remembered or default target, never a prompt); stop after a cancelled result; a failed producer blocks its downstream. All results go to the review flow together.
- **Actions:** Acadus.RegenerateAllStale
- **Kotlin:** `engine/PropagationService.kt` (`regenerateAllStale`), `engine/ProvenanceGraphService.kt` (`producerDag`, `topologicalOrder`)
- **Tests:** PropagationServiceTest, ProvenanceGraphServiceTest
- **Strings:** AcadusBundle `action.regenerateAll`; "Not run because upstream producer '<id>' did not finish."
- **VS Code:** Same in core; a cycle in the DAG is a graph problem reported elsewhere (see provenance.md).
- **Acceptance:** A chain `a -> b -> c` where `a` is stale: the order is a, b, c; if `a` fails, b and c are reported "was not run" with the upstream text and never executed; if `a` reruns to byte-identical output, b and c are skipped.
- **Owner:** C3
- **Plan status:** Same

### RUN-42 Propagate from current outputs
- **Feature:** Without running anything: refresh the files, clear caches, compute old and new output hashes of each artifact of the producer, rewrite the generated values file when LaTeX bindings exist, store the graph fingerprint (RUN-40), rebuild, recompute staleness, publish `propagationCompleted`. It proposes no rewrites and produces no run record. The result is a success with exit code 0 and empty streams. An unknown producer gives "Unknown producer: <id>". Used for `OUTPUT_DRIFTED` artifacts (outputs copied from a cluster) and by RUN-33.
- **Actions:** Acadus.PropagateFromOutputs
- **Kotlin:** `engine/PropagationService.kt` (`propagateOnly`), `actions/PropagateFromOutputsAction.kt`
- **Tests:** PropagationServiceTest
- **Strings:** AcadusBundle `toolWindow.propagateFromOutputs` ("Propagate from Current Outputs"); progress "Propagating from current outputs for <summary>..."
- **VS Code:** Same in core.
- **Acceptance:** Overwrite an output file by hand, then run the command on its producer: the Issues entry `OUTPUT_DRIFTED` disappears, the values file has the new value, no new file in `.acadus/runs/`, no rewrite dialog.
- **Owner:** C3
- **Plan status:** Same

### RUN-43 Result handling after regenerate
- **Feature:** After a regenerate, failures are reported first (each by a notification), then each proposed rewrite is shown for approval (see `rewrites.md`), then one summary notification: "Regenerated <n> producer(s), <m> artifact(s) updated, <k> rewrite(s) proposed" or, when the AI backend ran and changed nothing, "AI rewrite checked <n> passage(s), no wording change needed". Failure notifications: missing acadus-exp (RUN-30); "<id> was not run" (warning when upstream blocked, error when a failure code exists and no run id); "<id> was cancelled" (info); "<id> timed out after <s> s" (error, with "Raise the execution timeout in Settings > Tools > Acadus if the script needs longer."); else "<id> failed (exit <n>)" (error, "See stderr for details"). The action "Open stderr" opens the run's stderr file when there is one.
- **Kotlin:** `ui/AcadusNotifications.kt` (`notifyRunFailure`, `notifyRunSuccess`), `ui/RewriteApprovalFlow.kt`
- **Tests:** none for the texts (covered indirectly by PropagationRewriteTest)
- **Strings:** inline, quoted
- **VS Code:** Notifications with an "Open stderr" action that opens the file in a text editor.
- **Acceptance:** A script that exits 3 shows "<id> failed (exit 3)" with an "Open stderr" action; a two-producer regenerate ending in success shows "Regenerated 2 producers, 1 artifact updated, 0 rewrites proposed".
- **Owner:** E1
- **Plan status:** Same

### RUN-44 Regenerate commands and entry points
- **Feature:** "Regenerate All Stale Artifacts" (title icon and header play button of the tool window, Tools menu, Overview links "Regenerate all" and "Regenerate stale", the missing values file notification "Generate Now") runs RUN-41 as a cancellable background task titled "Regenerate All Stale Artifacts". "Regenerate and Propagate" reads the line at the caret: `% acadus:figure id=<id>` or `\acadusvalue{<id>}` (ids `[A-Za-z0-9_]+`, figure comment tried first), finds the producer of the artifact, and regenerates it through the target picker (RUN-36); with no binding on the line or no producer it does nothing. "Propagate from Current Outputs" (command, Provenance and Issues context menus, Overview link "Use current outputs") on a binding line or a given producer. The tool window's header buttons are the regenerate-all play button and the help button.
- **Actions:** Acadus.RegenerateAllStale, Acadus.RegenerateElement, Acadus.PropagateFromOutputs
- **Kotlin:** `actions/RegenerateAllStaleAction.kt`, `actions/RegenerateElementAction.kt`, `actions/RegenerateRunner.kt`, `actions/PropagateFromOutputsAction.kt`, `ui/OverviewPanel.kt`, `ui/AcadusToolWindowFactory.kt`
- **Tests:** none for the actions themselves
- **Strings:** AcadusBundle `action.regenerateAll`, `action.regenerateElement`, `toolWindow.propagateFromOutputs`
- **VS Code:** Commands `acadus.regenerateAllStale`, `acadus.regenerateElement`, `acadus.propagateFromOutputs`; view title button on the Overview view; CodeLens on bindings (E2); `when` of the caret-based commands: `editorLangId == latex`. Command titles are the AcadusBundle strings. See `actions.md` for the placement table.
- **Acceptance:** In a `.tex` file with the caret on `\acadusvalue{acc}`, "Acadus: Regenerate and Propagate" (via the palette) reruns the producer of `acc`; on a line with no binding it does nothing and shows no error. The Overview "Regenerate all" link runs the same command as the palette entry.
- **Owner:** E1
- **Plan status:** Same

### RUN-45 Regenerate intention and code action
- **Feature:** An intention "Regenerate and Propagate" (family "Acadus") is offered in a `.tex` file only when the caret line holds a figure comment or value macro whose artifact has a producer and whose staleness reason is not `NONE`. Invoking it runs the producer without the target picker, in a cancellable background task, then the review flow.
- **Kotlin:** `intention/RegenerateIntention.kt`
- **Tests:** none
- **Strings:** AcadusBundle `action.regenerateElement`
- **VS Code:** Code action (quick fix kind `quickfix`) on the binding line, offered when the artifact is stale, calling `acadus.regenerateElement` without the picker.
- **Acceptance:** On a stale value binding the lightbulb offers the action; on a fresh one it does not.
- **Owner:** E2
- **Plan status:** Same

### RUN-46 Auto-regenerate on save
- **Feature:** Opt-in (user setting `autoRegenOnSave`, default off; `autoRegenMaxSeconds`, default 30). Before a document is saved, for each open project: if the file is inside the project and is an input of at least one producer (`dependentsOf(relativePath)`), the producers that are currently stale and whose most recent finished run record took at most `autoRegenMaxSeconds` seconds are regenerated on a pooled thread (one after another, a placeholder progress that is never cancelled), and each result goes to the rewrite review. A producer with no finished record counts as too slow (never auto-run). "Most recent" is decided by the record timestamp among files whose name starts with the producer id.
- **Kotlin:** `startup/AutoRegenOnSaveListener.kt`
- **Tests:** none
- **Strings:** none
- **VS Code:** `onWillSaveTextDocument` or `onDidSaveTextDocument`; use the save-after event so the file is on disk when staleness is computed (see PORT_NOTES candidate: the Kotlin listener runs before the save, so the check sees the previous disk content). Debounce bursts; only the active workspace folder.
- **Acceptance:** With the setting on, save an input of a producer whose last run took 3 s: the producer reruns once and a rewrite proposal appears. A producer whose last run took 60 s does not rerun. With the setting off nothing runs.
- **Owner:** E2
- **Plan status:** Same

### RUN-47 Producers that only acadus-exp can run
- **Feature:** A producer with `run:` of kind `command` (or another kind added by an acadus-exp plugin) has no script. The built-in runner refuses it (RUN-04). acadus-exp runs it with `run <producer> --detach`. The producer list shows its run kind. `producer.runSummary` is the text used in progress ("Running <summary>...").
- **Kotlin:** `model/ProvenanceModel.kt`, `engine/ArtifactManifestParser.kt`
- **Tests:** RunnerToolsTest (`testACommandProducerRunsThroughAcadusExpAndIsRefusedByTheBuiltInRunner`, `testListProducersShowsTheRunKindTheTargetAndParams`)
- **Strings:** none
- **VS Code:** Same model.
- **Acceptance:** A command producer regenerates under acadus-exp and is refused under the built-in runner with the RUN-04 text.
- **Owner:** C2
- **Plan status:** Same

## The Runs tab

### RUN-48 Runs view
- **Feature:** The "Runs" tab lists up to 200 records of `.acadus/runs/*.json`, newest first by `timestamp` (records that fail to parse are skipped). Columns: Producer (with the file type icon of the script), Started (`MMM d, HH:mm`, English month names, local time zone; the raw text when it does not parse), State (`queued`, `running`, `finished`, `cancelled`, `lost`; `failed` shows "failed, exit <n>" or "failed" or "timed out"), Runner, Target (the record's target name, else the host kind; `local` for a built-in record), Detail (scheduler keys, RUN-49), Duration (`%.1f s`, root locale). Empty text "No runs yet" with the sub-text "Regenerating an artifact runs its producer and records the run here.". The file read happens off the UI thread. The view reloads on `runsChanged` and every 4 s while it is visible and a record is `queued` or `running`. The first time a failed run is visible a one-time hint "Double-click a failed run to open its error output." appears (key `acadus.gotit.failedrun`). Double-click opens the run's stderr file, else its stdout file, in an editor; nothing opens when neither exists.
- **Kotlin:** `ui/AcadusToolWindowFactory.kt` (`RunsPanel`), `ui/RunRecordDisplay.kt`
- **Tests:** RunRecordDisplayTest, RunMonitorServiceTest (`testTheTabSeesSchedulerKeysItDoesNotKnow`)
- **Strings:** AcadusBundle `toolWindow.runs`; others inline, quoted
- **VS Code:** A webview view "Runs" (E4 kit): table with sortable columns, codicon state icons (passed, failed, circle-slash, question, running), a file watcher on `.acadus/runs` (debounced) instead of a 4 s timer plus the same event. Double-click or Enter opens the log file.
- **Acceptance:** With three fixture records (finished, failed exit 2, running) the table shows them newest first with the texts above; start a run: the row appears as `running` within 5 s and turns `finished` without a manual refresh; a malformed `.json` is skipped without an error.
- **Owner:** E4
- **Plan status:** Same

### RUN-49 Scheduler detail of a run
- **Feature:** The Detail column shows `key: value` pairs, joined by `, `, taken from the record's top-level keys (and its `scheduler` object and its `target.scheduler` object) where the lower-cased key contains `slurm` or `pending` or starts with `scheduler_` and the value is a non-blank scalar; underscores in the key become spaces (`scheduler state: PENDING, scheduler detail: Priority`). The target column is the target's `name`, else its `host.kind`.
- **Kotlin:** `adapters/exp/ExpModels.kt` (`extraStatus`), `ui/RunRecordDisplay.kt`
- **Tests:** RunRecordDisplayTest, RunMonitorServiceTest (`testTheTabSeesSchedulerKeysItDoesNotKnow`)
- **Strings:** none
- **VS Code:** Same pure functions; the keys are not known in advance.
- **Acceptance:** Record with `scheduler_state: PENDING`, `scheduler_detail: Priority`, and a `slurm_job: 12` key shows all three; a record with none shows an empty cell.
- **Owner:** C5
- **Plan status:** Same

### RUN-50 Runs view context menu
- **Feature:** Right-click a run: for an acadus-exp run, "Cancel Run" (enabled only when queued or running; background task "Cancelling run") and "Refresh Status" (background task "Refreshing run status"), then a separator; for every run, "Export Run for acadus-kb" (AcadusBundle `toolWindow.exportRun`). The table reloads after each background action.
- **Kotlin:** `ui/AcadusToolWindowFactory.kt`
- **Tests:** none
- **Strings:** AcadusBundle `toolWindow.exportRun`; "Cancel Run", "Refresh Status" inline
- **VS Code:** `view/item/context` commands `acadus.cancelRun`, `acadus.refreshRunStatus`, `acadus.exportRun` (Proposed ids; the Kotlin ones are menu items without action ids), `when: view == acadus.runs && viewItem =~ /acadus-exp/` for the first two.
- **Acceptance:** On a finished built-in run only "Export Run for acadus-kb" shows; on a running acadus-exp run "Cancel Run" is enabled and cancels it.
- **Owner:** E4
- **Plan status:** Same

### RUN-51 Run logs in the Experiments and Runs views
- **Feature:** Opening a run's logs means: read `.acadus/runs/<run id>.json`, take `stderr_file`, else `stdout_file`, open that file from `.acadus/runs/` in an editor; false when the record is unreadable or names neither. The Experiments tab shows "Run <id> has no log files yet." when nothing opens.
- **Kotlin:** `ui/AcadusToolWindowFactory.kt` (`openRunLogFile`, `openRunLogs`)
- **Tests:** none
- **Strings:** "Run <id> has no log files yet." (Experiments tab), "Run <id> has no log files." (trajectory)
- **VS Code:** `openRunLogs(runId)` helper shared by the Runs, Experiments and Trajectory views.
- **Acceptance:** Double-click a failed run: the `.err` file opens; a run with no logs shows the message in the Experiments view.
- **Owner:** E4
- **Plan status:** Same

## Run export for acadus-kb

### RUN-52 Run export content and checks
- **Feature:** The export `acadus-run/2` (or `/1` on request) is built from the run record alone: `project` (manifest top-level `project:` else the project folder name; characters outside `A-Za-z0-9._:+-` become `-`, leading `. _ : + -` dropped, at most 128, `project` when empty), `producer` (id, script, inputs, artifacts as recorded), `run` (record fields: `run_id`, `exit_code` (0 when absent), `timestamp`, `duration_ms`, `env_signature` as `python_version` and `deps_hash`, `timed_out`, `cancelled`, `in_git`, `repo` for a nested repository inside the project; `/2` adds `runner`, `state`, `experiment_id`, `environment_identity` as `kind` and `identity`, `target` reduced to its name and the kinds of host, scheduler and environment, `params`, `seed`), `fingerprint` (`producerId`, `inputsHash`, `outputsHash` limited to declared artifacts, `producedAtCommit` (the one null the format requires), `producedAtIso`, `producedDirty`; `/2` adds `fingerprintVersion` and `patchHash`), `tests` (from the record). Refusals, checked in this order, each with a stable code and message: `invalid-name` (id, project, producer, artifact outside `^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$`), `not-finished` ("Run '<id>' is <state>; only a finished, failed, or cancelled run can be exported."), `no-fingerprint`, `inputs-hash-too-long` (over 256), `path-invalid` (empty or over 500), `path-absolute` (leading `/` or a drive), `path-escapes` (`..`), `too-many-artifacts` (over 200), `too-many-inputs` (over 1000), `no-script`, `no-commit-clean-tree`, `bad-commit` (not a full object id), `too-many-tests` (over 100), `too-large`; plus `no-such-run` and `invalid-name` for the id argument. Backslashes in paths become `/`. `repo` is dropped when it is absolute, has a drive, has `..`, is blank, or is over 500 chars.
- **Kotlin:** `engine/RunExportService.kt`
- **Tests:** RunExportServiceTest, RunFormatFixturesTest (`testExportCases`)
- **Strings:** the refusal messages are inline in `RunExportService.kt` (exact text in the source; the port copies them)
- **VS Code:** Pure core function `buildExport(projectName, record, fileId, tests, version)` plus the same error class with `code`.
- **Acceptance:** All export fixtures from acadus-exp pass; each refusal has a test with its code; an export of a record without `tests` has `"tests": []`.
- **Owner:** C1
- **Plan status:** Same

### RUN-53 Export file writing
- **Feature:** `export(runId, version = /2)` finds the record whose file name or `run_id` equals the id (unreadable records skipped, file order by name), builds the export, encodes it as UTF-8 JSON with a four-space indent and a trailing newline (keys in the model's order; `producedAtCommit` always present, null outside git; absent optional values left out), refuses when over 1,000,000 bytes (`too-large`, message "The export of run '<id>' is <n> bytes, over the 1000000-byte limit of the format."), creates `.acadus/exports/` and writes `<run id>.json` atomically. Exporting again gives the same file. A project made by Acadus ignores `.acadus/exports/` in git; for an existing project the user adds the line. Version `/1` leaves out the `/2` keys.
- **Kotlin:** `engine/RunExportService.kt`
- **Tests:** RunExportServiceTest (`testServiceWritesTheFileUnderExportsAndTakesTestsFromTheRecordNotTheManifest`, `testExportingAgainGivesTheSameFile`, `testExportOverTheSizeLimitIsRefusedAndNothingIsWritten`, `testExportVersionIsSelectableAndVersion1KeepsItsKeys`, `testProjectNameIsTheManifestsOrTheFolderNotTheIdeProjectName`, `testUnknownRunAndBadRunIdAreRefused`, `testRecordWithoutARunIdIsFoundByFileName`), `engine/JsonSchemaCheck` helper (schema from acadus-exp)
- **Strings:** see RUN-52
- **VS Code:** Same; validate the output against acadus-exp's JSON Schema in tests.
- **Acceptance:** Export a finished fixture run; the file validates against the `acadus-run/2` schema, and byte-equals the expected fixture; a 1.2 MB export fails with `too-large` and no file.
- **Owner:** C1
- **Plan status:** Same

### RUN-54 Export Run for acadus-kb command
- **Feature:** From the Runs tab context menu (and by agents through `acadus_export_run`): background task "Exporting run for acadus-kb", then info "Run exported for acadus-kb" with the project-relative path (forward slashes), or warning "Run not exported" with the refusal's message.
- **Kotlin:** `ui/AcadusToolWindowFactory.kt` (`ExportRunAction`), `ui/AcadusNotifications.kt`
- **Tests:** none for the UI; RunExportServiceTest for the service
- **Strings:** AcadusBundle `toolWindow.exportRun`; "Run exported for acadus-kb", "Run not exported" inline
- **VS Code:** Command `acadus.exportRun` with a run id argument (Proposed id), invoked from the Runs view item menu; notification with an "Open file" action (Proposed addition).
- **Acceptance:** Export a finished run: the info notification shows `.acadus/exports/<run id>.json`; export a `running` run: the warning shows the `not-finished` message.
- **Owner:** E4
- **Plan status:** Same

## Remote development and process environment

### RUN-55 Remote development
- **Feature:** Not present in the plugin (it follows the IDE's remote mechanisms). In VS Code the extension host runs where the workspace is, so producers, git, acadus-exp and LaTeX run there.
- **Kotlin:** n/a
- **Tests:** none
- **Strings:** n/a
- **VS Code:** Mark the extension `extensionKind: ["workspace"]`; no UI-side code reads files or starts processes.
- **Acceptance:** Open a project over Remote SSH: a regenerate runs the script on the remote host (print `socket.gethostname()`), and the record's `host_name` is the remote's.
- **Owner:** E1
- **Plan status:** New

## Unclear behaviour

- `adapters/ExecutionService.kt`: `runBuiltIn` writes the record before the process starts with `exit_code` absent, but `finishRun` swallows any exception while writing the final record (empty catch), leaving the `running` record on disk with the run over. Unclear whether this is intended; the port keeps the best-effort write and a test should show the resulting state.
- `startup/AutoRegenOnSaveListener.kt`: the listener runs in `beforeDocumentSaving`, so the staleness check may see the file as it was before the save, and `lastRunDurationMs` matches records by `name.startsWith(producerId)`, which also matches producers whose id begins with the same text. Both look like defects; behaviour of the port is left to the lead (PORT_NOTES candidates).
- `engine/runformat/CanonicalJson.kt` and `RunRecords.encode`: the indent of the record file (two spaces in the comment, the kotlinx default of four in `prettyPrint`) is not stated in the code; the fixtures in `src/test/testData/run-format/` decide the byte form.
- `adapters/VcsProvenanceService.kt`: `producedDirty` for graph fingerprints depends on the IDE's change list and staging area; the exact rule cannot be reproduced without the IDE (RUN-40 proposes a git-command rule).
- `engine/FingerprintService.kt` version 1 walk (`VfsTree(legacyWalk = true)`): it uses the IDE's ignore setting, which a VS Code port cannot read (RUN-14).
