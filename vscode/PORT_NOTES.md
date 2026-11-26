# Port notes

One entry for each deliberate difference from the Kotlin plugin, and for each place where the Kotlin behaviour looks wrong and was ported as it is. Newest entries go at the end.

## Entry format

```markdown
### <short title>

- Kind: difference | kotlin-looks-wrong
- Area: <feature or checklist ID, for example MAN-07>
- Kotlin: <path under acadus-plugin/src/main/kotlin/com/jetbrains/acadus/>:<line>
- TypeScript: <path in this repository>
- What differs or looks wrong: <plain description>
- What was done: <what the port does, and why>
- Workstream: <ID, for example C2>
```

Use `kind: difference` when VS Code forces a change. Use `kotlin-looks-wrong` when the Kotlin behaviour is ported unchanged. Leave "Kotlin" out only for features that exist only in VS Code.

## Entries

### Settings layer through VS Code scopes

- Kind: difference
- Area: SET-03, SET-04
- Kotlin: `settings/AcadusProjectSettings.kt` (`ensureSeeded`), `settings/RunnerSettings.kt` (`AcadusRunnerSettings.runner`, `executablePath`)
- TypeScript: `packages/core/src/contracts/settingsRegistry.ts`, `packages/core/src/contracts/resolveSettings.ts`
- What differs or looks wrong: The plugin keeps application settings and project settings, and copies four application values into a project on first access. A blank project runner or executable falls back to the application value at read time.
- What was done: One registry of `acadus.*` settings. VS Code's own layering (folder over workspace over user over default) replaces both the seeding and the fallback, so a user-level value is the default of every workspace until the workspace sets its own. Executable paths use scope `machine-overridable` and are restricted in untrusted workspaces (decision L7). Settings are never read from `.idea/`.
- Workstream: F3

### Agent jobs carry an environment and MCP server headers

- Kind: difference
- Area: AGT-22, MCP host spike
- Kotlin: `agents/AgentJob.kt` (`AgentJob`, `McpServerConfig.Http`)
- TypeScript: `packages/core/src/model/agents.ts`
- What differs or looks wrong: The Kotlin job has no environment map, and the HTTP MCP server entry has only a name and a URL, so neither can carry a token.
- What was done: `AgentJob.env` (variables for the engine's child process) and `McpServerConfig.Http.headers` (values may refer to `${NAME}`) were added, so the extension's own MCP server can authenticate without putting a token into a command line or a config file.
- Workstream: F3

### A failed commit of leftover work is not reported

- Kind: kotlin-looks-wrong
- Area: IMP-12
- Kotlin: `implementation/ImplementationService.kt` (`finalize`, the `leftovers` variable and the empty `if (!leftovers) { }`)
- TypeScript: `packages/core/src/implementation/implementationService.ts` (`finalize`)
- What differs or looks wrong: Before the checks, Acadus stages and commits what the agent left uncommitted. When that fails, the Kotlin code stores `false` in `leftovers`, and the `if (!leftovers)` block that follows has an empty body, so nobody is told. The checks then run on what is committed, and the record names the head commit as it is.
- What was done: Ported as it is: the failure does not change the record or the outcome. The port writes a warning to the log (`Logger.warn`) so the reason can be found. It does not add a warning to the outcome, since that would change what agents and the UI see.
- Workstream: C8

### The smoke run's record lookup matches by name prefix

- Kind: kotlin-looks-wrong
- Area: IMP-14
- Kotlin: `implementation/SmokeRunner.kt` (`builtIn`, the `.acadus/runs` listing with `f.name.startsWith(producer.id)`)
- TypeScript: `packages/core/src/implementation/smokeRunner.ts` (`newestRunRecord`)
- What differs or looks wrong: After a built-in smoke run the message names the newest `.acadus/runs/<producer>*.json` written since the start. A producer `probe` also matches the records of `probe2` and `probe-fast`.
- What was done: Ported as it is. The run id only appears in the check's message, so a wrong name does not lose data.
- Workstream: C8

### A failing git command names its first argument

- Kind: kotlin-looks-wrong
- Area: IMP-09
- Kotlin: `implementation/GitWork.kt` (`must`)
- TypeScript: `packages/core/src/implementation/gitWork.ts` (`must`)
- What differs or looks wrong: The failure text is `git <first argument> failed: <stderr or stdout>`. Commits run as `git -c user.useConfigOnly=false commit ...`, so a failed commit reads "git -c failed: ...".
- What was done: Ported as it is, so messages match what PyCharm users see. Every other command names its subcommand.
- Workstream: C8

### Git that cannot start is a failure with a message

- Kind: difference
- Area: IMP-09
- Kotlin: `implementation/GitWork.kt` (`run`)
- TypeScript: `packages/core/src/implementation/gitWork.ts` (`run`)
- What differs or looks wrong: Kotlin starts git with `ProcessBuilder`, which throws an `IOException` when git is missing. The process runner of the port reports a program that cannot start as a result.
- What was done: `GitWork.run` throws a `GitFailure` with the text `git <args> could not start: <reason>`. The tool layer reports it as an error with that text.
- Workstream: C8

### Plan text keeps timestamps and parameter values as written

- Kind: difference
- Area: IMP-02, DSK-19
- Kotlin: `implementation/Plans.kt` (`parse`, `stamp`, `parseSmoke`)
- TypeScript: `packages/core/src/implementation/plans.ts` (`scalarText`, `parsePlan`)
- What differs or looks wrong: SnakeYAML reads an unquoted timestamp as a `Date`, and Kotlin prints it back as a UTC instant, so `2026-10-31T11:00:00+02:00` becomes `2026-10-31T09:00:00Z` and a date without time gets a time. It reads `5.0`, `0x10` and `True` in a parameter as a number or boolean and prints the converted value. The `yaml` package reads YAML 1.2, which has no timestamps and no `yes` and `no` booleans.
- What was done: The port returns the text of a plain scalar as it stands in the file (`2026-10-31T11:00:00+02:00`, `5.0`, `0x10`, `True`). The parity checklist asks for exactly this for timestamps. Plans written by Acadus use UTC instants with a `Z`, which both read the same way.
- Workstream: C8

### The implementation record reader accepts what acadus-exp's schema allows

- Kind: difference
- Area: IMP-25
- Kotlin: `implementation/ImplementationRecord.kt` (`read`)
- TypeScript: `packages/core/src/implementation/record.ts` (`decodeRecord`)
- What differs or looks wrong: Kotlin's decoder refuses a record that lacks `agent.model`, `head_commit`, `ended_at` or a check's `message`, although the JSON Schema allows `model` and `message` to be missing.
- What was done: The port reads a missing value of those four fields as null. Unknown keys are ignored as in Kotlin. The writer is unchanged: every key is written, in class order, with null for no value.
- Workstream: C8

### Plans, records and summaries are written atomically

- Kind: difference
- Area: IMP-02, IMP-25, DSK-14
- Kotlin: `implementation/PlanService.kt` (`write`), `implementation/ImplementationRecord.kt` (`write`), `implementation/ImplementationService.kt` (`saveSummary`)
- TypeScript: `packages/core/src/implementation/planService.ts`, `record.ts`, `implementationService.ts`
- What differs or looks wrong: The plugin writes a plan and a summary in place with `writeText`, and a record through `<id>.json.tmp` and a move. Contract rule 7 requires files under `.acadus/` that other tools read to go through `FileSystem.writeFileAtomic`.
- What was done: All three use `writeFileAtomic`, so the temporary name is `.<name>.<random>.tmp` and a reader never sees a partial file. The bytes are the same as the plugin's.
- Workstream: C8

### The MCP server of an implement job is named acadus-ide

- Kind: difference
- Area: AGT-17, IMP-11
- Kotlin: `implementation/ImplementationService.kt` (`mcpServers`, `IdeMcp`)
- TypeScript: `packages/core/src/implementation/implementationService.ts` (`mcpServers`)
- What differs or looks wrong: The plugin reads the IDE's MCP server URL by reflection and passes an HTTP server named `acadus-ide` without credentials. The extension's own server needs a token, and `McpEndpoint.serverConfig()` names its entry `acadus`.
- What was done: The job gets `McpEndpoint.serverConfig()` with the name changed to `acadus-ide` (the name AGT-17 and the job records use), and `McpEndpoint.environment()` as `AgentJob.env`. The token reaches the engine through that environment and never through argv or a config file. Nothing is denied for this server, as in Kotlin.
- Workstream: C8

### The language count does not follow links to folders

- Kind: difference
- Area: IMP-04
- Kotlin: `implementation/PlanService.kt` (`languages`)
- TypeScript: `packages/core/src/implementation/planService.ts` (`languages`)
- What differs or looks wrong: `File.walkTopDown` follows a symbolic link to a folder, so a link that points to a parent folder walks until the 20,000 file limit and counts the same files again.
- What was done: The port counts files behind links to files and does not enter links to folders. The walk also stops at 20,000 files seen, as the Kotlin counter does, instead of continuing to list the rest.
- Workstream: C8

### Messages name the VS Code settings

- Kind: difference
- Area: IMP-08, IMP-14
- Kotlin: `implementation/ImplementationService.kt` (`prepare`), `implementation/SmokeRunner.kt`
- TypeScript: `packages/core/src/implementation/implementationService.ts`, `smokeRunner.ts`
- What differs or looks wrong: The Kotlin texts say "Choose a folder outside it in Settings > Tools > Acadus." and "Select acadus-exp as the runner in Settings > Tools > Acadus."
- What was done: The port says "in the Acadus settings (acadus.implementation.worktreeRoot)" and "in the Acadus settings (acadus.runner.kind)". The rest of each text is unchanged.
- Workstream: C8

### The feedback drafts follow the code, not the documentation

- Kind: kotlin-looks-wrong
- Area: IMP-16, IMP-12
- Kotlin: `implementation/Feedback.kt` (`draft`), `docs/implementation.md`
- TypeScript: `packages/core/src/implementation/feedback.ts` (`draftProposals`)
- What differs or looks wrong: `docs/implementation.md` says every changed assumption becomes an `ideation-suggest` of type `assumption`. The code does that only when the agent gave no revised statement; with one, the assumptions go into the edit's rationale. The page also says leftover work is committed "in a commit named after the implementation", and the code names it "Commit the remaining changes of implementation <id>".
- What was done: Ported the code, which the Kotlin tests pin. The plugin's documentation needs the fix.
- Workstream: C8

### A relative worktree folder is read from the project folder

- Kind: difference
- Area: IMP-08, SET-08
- Kotlin: `implementation/ImplementationService.kt` (`worktreeRoot`)
- TypeScript: `packages/core/src/implementation/implementationService.ts` (`worktreeRoot`)
- What differs or looks wrong: The plugin uses a configured folder with `File(configured)`, so a relative path means the working directory of the IDE process, which nobody controls.
- What was done: A relative `acadus.implementation.worktreeRoot` is resolved against the project folder. `wt` therefore lies inside the project and is refused with the "inside the project" text, and `../worktrees` lies beside it.
- Workstream: C8

### Dirty flag of graph fingerprints comes from git

- Kind: difference
- Area: RUN-40
- Kotlin: `adapters/VcsProvenanceService.kt:14-31`
- TypeScript: `packages/core/src/git/VcsProvenanceService.ts`
- What differs or looks wrong: The Kotlin service asks the IDE's Git integration for the first repository's current revision and takes `producedDirty` from the IDE change list and staging area. VS Code gives core no such list, and the plugin looks at the first repository the IDE knows, which can be a repository other than the project's.
- What was done: The commit is the first seven characters of `git rev-parse HEAD` in the repository that contains the workspace folder. The flag is true when `git status --porcelain=v1 --untracked-files=no` lists a line, which covers staged and unstaged changes of tracked files and leaves untracked files out, as the change list does. The run record keeps its own stricter rule (full commit, own files, patch hash) in `GitHead.inspect`. Outside git the commit is `null` and the flag false.
- Workstream: C1

### FIXED: last run of a producer is looked up by producer id

- Kind: kotlin-looks-wrong
- Area: RUN-46, decision L1
- Kotlin: `startup/AutoRegenOnSaveListener.kt:96-107` (`lastRunDurationMs`)
- TypeScript: `packages/core/src/records/RunRecordStore.ts` (`lastFinishedRun`, `lastRunDurationMs`)
- What differs or looks wrong: The lookup selects record files with `name.startsWith(producerId)`, so the records of `train_big` count for `train`, and the newest of them decides whether `train` is fast enough to regenerate on save.
- What was done: Files are narrowed by the name prefix `<producer id>-` and then kept only when the record's `producer_id` equals the producer id. Only finished records count, newest by `timestamp`, and a producer with none is too slow (`Number.MAX_SAFE_INTEGER`), as in Kotlin. FIXED so the plugin can take the same change.
- Workstream: C1

### Version 1 fingerprints are checked with this machine's signatures

- Kind: difference
- Area: RUN-14, PRV-27, PRV-28, decision L2
- Kotlin: `engine/FingerprintService.kt:75-100`, `engine/ProvenanceGraphService.kt:264-320`, `engine/runformat/ProjectTree.kt` (`VfsTree`)
- TypeScript: `packages/core/src/runformat/FingerprintService.ts`, `packages/core/src/runformat/InterpreterLocator.ts`
- What differs or looks wrong: A version 1 hash ends with `interpreter:<path>;version:<text>`, or for the oldest fingerprints `interpreter:<project SDK>;version:<text>;latex-engine:<engine>`. The path is the IDE's SDK and the engine is an IDE setting, and the version 1 walk used the IDE's own ignore list. A VS Code extension can read none of these.
- What was done: Both signatures are rebuilt from the interpreter an `InterpreterLocator` gives (the Python extension's choice once E1 registers one; by default the producer's own `interpreter`, else `.venv` or `venv` in the project). The oldest form is tried with each of the four LaTeX engines. The version 2 walk is used for version 1 hashes. A version 1 fingerprint recorded in PyCharm will usually not match, so `FingerprintService.check` returns `recordedByAnotherEnvironment: true` for any version 1 mismatch. The hash cannot tell a changed input from another environment, so the Explain Freshness text says the fingerprint may have been recorded elsewhere and offers to regenerate, which records a version 2 fingerprint.
- Workstream: C1

### Interpreter is not read from the IDE's SDK table

- Kind: difference
- Area: PRV-27, RUN-17
- Kotlin: `adapters/ExecutionService.kt:238-255` (`configuredInterpreter`)
- TypeScript: `packages/core/src/runformat/InterpreterLocator.ts`
- What differs or looks wrong: The plugin uses the module SDK and then the project SDK. VS Code has the Python extension's selected environment instead.
- What was done: `InterpreterLocator` is the seam. Without a registered one, a producer's own `interpreter` is used as written (not checked to exist, as in Kotlin) and otherwise a virtual environment folder in the project. With none found the identity is `python=unknown`. The version of an interpreter is probed once per path per workspace with `<python> --version`, standard output and standard error read together.
- Workstream: C1

### Numbers and key order in records read through JSON.parse

- Kind: difference
- Area: RUN-11, RUN-15, DSK-09
- Kotlin: `model/RunRecords.kt:57-87` (`parse`, kotlinx `JsonElement`)
- TypeScript: `packages/core/src/records/RunRecords.ts`
- What differs or looks wrong: kotlinx keeps the text of every number and the order of every object key. JavaScript's `JSON.parse` rounds integers beyond 2^53 and moves keys that look like array indexes (`"10"`, `"2"`) to the front in ascending order.
- What was done: Selectors, canonical JSON of text, and the fixture runner use a lossless reader (`LosslessJson`), so hashes of values and params from text are exact. Records read through `JSON.parse`, so a rewritten record writes `1.0` in `params`, `target` or an unknown key as `1`, and an artifact id or `outputs_hash` key made only of digits is written first. Canonical JSON of a JavaScript number refuses a whole number beyond 2^53 - 1 that prints as plain digits; from 1e21 on it reads as a double, since an integer literal cannot be told from a double there. acadus-exp refuses large integers in params, so no record holds one.
- Workstream: C1

### An invalid input glob is a fingerprint error

- Kind: difference
- Area: RUN-13
- Kotlin: `engine/runformat/InputsHash.kt:33` (`getPathMatcher`)
- TypeScript: `packages/core/src/runformat/InputsHash.ts`, `packages/core/src/runformat/globMatcher.ts`
- What differs or looks wrong: A glob the JDK refuses (`data/[abc`, a nested group) throws a `PatternSyntaxException` out of the inputs hash, to whichever caller happens to be running.
- What was done: The glob translation follows `sun.nio.fs.Globs`, and a pattern it refuses becomes a `FingerprintError` that names the producer, so callers handle one error type. The run fingerprint of a producer with such a glob is `null`, like any other fingerprint failure.
- Workstream: C1

### Pathspecs that start with two dots are dropped

- Kind: kotlin-looks-wrong
- Area: RUN-18
- Kotlin: `adapters/GitHead.kt:130-137` (`pathspec`)
- TypeScript: `packages/core/src/git/GitHead.ts` (`pathspec`)
- What differs or looks wrong: An own file is left out when its repository-relative path starts with `..`, to catch paths outside the repository. A file named `..data/x.py` inside the repository starts with the same two characters and is left out too, so an untracked file there does not make the run dirty.
- What was done: Ported as it is. A test pins it.
- Workstream: C1

### Shown value formats beyond the fixed set

- Kind: difference
- Area: RUN-16
- Kotlin: `engine/JsonSelector.kt:58-92` (`formatValue`)
- TypeScript: `packages/core/src/runformat/javaFormat.ts`
- What differs or looks wrong: The shown form of a value runs Java's `String.format` for any conversion Java allows on a double. JavaScript has no formatter, and `Double.toString` and `%a` have Java-specific forms.
- What was done: `javaFormatDouble` implements `f e E g G s S b B h H a A n %` with Java's flags, width, grouping and half-up rounding on the shortest digits of the double. Everything Java rejects keeps the raw text, as in Kotlin. `%a` with a precision is not implemented and keeps the raw text. The hashed form accepts only the fixed set, so no hash depends on these.
- Workstream: C1

### Timestamps of a fingerprint have millisecond precision

- Kind: difference
- Area: RUN-10
- Kotlin: `adapters/ExecutionService.kt:380` (`Instant.now().toString()`)
- TypeScript: `packages/core/src/runformat/RunFingerprinter.ts`
- What differs or looks wrong: `Instant.toString()` writes microseconds on platforms whose clock has them, so `produced_at` varies in length.
- What was done: `produced_at` uses the same millisecond form as every other instant of a record (`yyyy-MM-ddTHH:mm:ss.SSSZ`). Readers accept both.
- Workstream: C1

### Agent, rewrite and config messages name VS Code settings

- Kind: difference
- Area: AGT-03, AGT-12, RWR-02, RWR-03
- Kotlin: `resources/messages/AcadusBundle.properties` (`agent.error.engineUnavailable`, `agent.error.engineNotInstalled`, `agent.error.missingCapabilities`), `adapters/AiRewriteService.kt:122`, `agents/openai/OpenAiCompatibleEngine.kt` (messages that name Settings)
- TypeScript: `packages/core/src/agents/messages.ts`, `packages/core/src/ai/AiRewriteService.ts`, `packages/core/src/agents/openai/OpenAiCompatibleEngine.ts`
- What differs or looks wrong: The Kotlin texts send people to "Settings > Tools > Acadus > Agents" and "Settings > Tools > Acadus", which do not exist in VS Code.
- What was done: The texts name the VS Code settings instead (`the Acadus agent settings (acadus.agents.roles)`, `the Acadus settings (acadus.ai.http.baseUrl, acadus.ai.http.model)`). The rest of each sentence is unchanged, so the engine, role and installed-engine names appear as before.
- Workstream: C4

### The "agent job failed" message prints the engine id

- Kind: kotlin-looks-wrong
- Area: AGT-03
- Kotlin: `agents/AgentService.kt:84`
- TypeScript: `packages/core/src/agents/AgentService.ts` (`execute`), `packages/core/src/agents/messages.ts` (`failed`)
- What differs or looks wrong: A failed job with no error text gets `agent.error.failed` ("The agent job failed: {0}") with the engine id as `{0}`, so the text reads "The agent job failed: claude-cli" where a reason belongs.
- What was done: Ported as it is, with a test that pins the text.
- Workstream: C4

### FIXED: a rewrite reply that fails validation is returned unchanged

- Kind: kotlin-looks-wrong
- Area: RWR-06, RWR-09
- Kotlin: `adapters/ai/RewriteReplyValidator.kt:25`, `:34`, `:41`; `adapters/AiRewriteService.kt:70`
- TypeScript: `packages/core/src/ai/RewriteReplyValidator.ts`
- What differs or looks wrong: `validate` returns the masked input, without the value substituted, for an empty reply, a reply without the new value and a reply that drops a sentinel. `AiRewriteService` says "substitution fallback already applied inside the backend", and the parity acceptance for RWR-09 expects "the substitution text". `PropagationService` then sees a rewrite equal to the paragraph and proposes nothing, so a bad model reply loses the proposal. Only `degrade` (timeouts, failed jobs) substitutes.
- What was done: FIXED (decision L1). The three cases go through `degrade`, so the first occurrence of the old value is replaced by the new one (a macro-masked value has nothing to replace and stays as it is), and the reason is unchanged. Tests in `test/ai/rewriteReplyValidator.test.ts` and `test/ai/aiRewriteService.test.ts`. The plugin needs the same one-line change in each of the three returns.
- Workstream: C4

### An explicit blank in a config file hides the bundled default

- Kind: kotlin-looks-wrong
- Area: RWR-02, XC-73
- Kotlin: `settings/AcadusConfig.kt:154` (`layered`)
- TypeScript: `packages/core/src/config/AcadusConfig.ts` (`layered`)
- What differs or looks wrong: `layered` skips a blank value in a config file, then a blank setting, then reads the full configuration, where the blank in the file beats `reference.conf`. With a blank setting and `executable-path = ""` in a file the result is the empty string, where the parity acceptance for RWR-02 expects `claude`.
- What was done: Ported as it is. In VS Code the setting is never blank when it reaches `layered`, because `resolveSettings` turns a blank path into `claude`, so the case needs both a blank file value and a bypass of `resolveSettings`.
- Workstream: C4

### Config reads fail in the way the plugin's do

- Kind: kotlin-looks-wrong
- Area: RWR-12, XC-73
- Kotlin: `settings/AcadusConfig.kt:113`
- TypeScript: `packages/core/src/config/AcadusConfig.ts` (`buildLayeredConfig`, `full`)
- What differs or looks wrong: `buildConfig` calls `resolve()` outside its `runCatching`. A layer with a required substitution that has no value (`a = ${NOPE}`) makes every accessor of the full configuration throw, while a layer with a syntax error is dropped without a message. The accessors that catch their own errors (`aiContext`, `knowledgeBasePath`, the explicit overrides, `layered`) keep working.
- What was done: Ported as it is (tests `a layer with an unresolvable required substitution ...`). A layer that does not parse is also ignored without a message; the extension can show it as a diagnostic on the file later.
- Workstream: C4

### The HOCON reader differs from Typesafe Config in six cases

- Kind: difference
- Area: RWR-12, DSK-04 to DSK-06, decision L15
- Kotlin: `settings/AcadusConfig.kt` (Typesafe Config 1.4.3)
- TypeScript: `packages/core/src/config/HoconConfigReader.ts`, `packages/core/test/config/typesafeSnapshot.test.ts`
- What differs or looks wrong: `@o3co/ts.hocon` 1.14.3 matches Typesafe on 109 of the 115 spike cases through the reader (every Acadus case). The six known divergences are marked as known tests: an unquoted `https://...` value, `a =` followed by another line, a nested key followed by `= ${?UNSET}` (takes the fallback layer value), an integer beyond 64 bits (number, not string), 1us as 0.001 ms, and `getInt` on 2.5 (an error, where Typesafe truncates). `withoutPath` (used to drop the api-key from the project layer) resolves that layer alone, so a substitution in it that points into another layer is dropped when the layer holds the key.
- What was done: The library is pinned to 1.14.3 behind `ConfigReader`. The divergences are tests that must fail (`it.fails`), so the test run reports when the library is fixed. An own parser can replace the library behind the same interface.
- Workstream: C4

### The paragraph context of a rewrite never takes effect

- Kind: kotlin-looks-wrong
- Area: RWR-09
- Kotlin: `engine/PropagationService.kt:304`, `adapters/AiRewriteService.kt:55`
- TypeScript: `packages/core/src/ai/AiRewriteService.ts`
- What differs or looks wrong: `PropagationService` passes the whole paragraph as `sentence` and `paragraph = null`, so `acadus.ai.context = "paragraph"` and the "Surrounding paragraph" block of the prompt are never used in the IDE flow.
- What was done: Ported as it is. The service supports `paragraph` and `valueContext`; its tests cover both.
- Workstream: C4

### Anchor protection is dead code that stays

- Kind: kotlin-looks-wrong
- Area: MAN-20, RWR-08
- Kotlin: `engine/AnchorProtector.kt:11`
- TypeScript: `packages/core/src/ai/AnchorProtector.ts`
- What differs or looks wrong: The protector masks `<!--acadus:...-->` comments of the removed Markdown support. For LaTeX manuscripts it finds nothing.
- What was done: Ported with its tests, because the sentinel validation of rewrites expects `⟦A<n>⟧` tokens to be possible.
- Workstream: C4

### A LaTeX rewrite waits for the LaTeX protector

- Kind: difference
- Area: RWR-07, RWR-09
- Kotlin: `adapters/AiRewriteService.kt:45`
- TypeScript: `packages/core/src/ai/LatexRewriteProtector.ts`, `packages/core/src/ai/AiRewriteService.ts`
- What differs or looks wrong: In Kotlin `AiRewriteService` calls the `LaTeXRewriteProtector` object directly. Workstream C3 ports that object, so core has a `LatexRewriteProtector` interface and a service key (`acadus.latex.rewriteProtector`) that C3 registers.
- What was done: With `isLaTeX` and no protector registered, the service substitutes the value and raises the usual notice, so LaTeX is never sent to a model unmasked.
- Workstream: C4

### Agent job records are written through the file system seam

- Kind: difference
- Area: AGT-06, DSK-13
- Kotlin: `agents/AgentJobRecord.kt:49`
- TypeScript: `packages/core/src/agents/AgentJobRecords.ts`
- What differs or looks wrong: Kotlin writes `<id>.json.tmp` and moves it over the target. The port uses `FileSystem.writeFileAtomic`, whose temporary file is `.<id>.json.<random>.tmp` (contract rule 7). Readers that list `*.json` see no difference.
- What was done: The text is the same as the Kotlin encoder's: four-space indent, declaration order, nulls left out, `schema` and `mcpServers` always present, `Double.toString` number form (`4.0E-4`, `2.0`), `java.time.Instant` times, final newline.
- Workstream: C4

### Agent waiting is event driven

- Kind: difference
- Area: AGT-04
- Kotlin: `agents/CompletableAgentHandle.kt:58`
- TypeScript: `packages/core/src/agents/CompletableAgentHandle.ts`
- What differs or looks wrong: Kotlin polls the result every 100 ms. The port reacts to the result, the token and the timer. Results, messages and the 5 second grace period after a stop are the same.
- What was done: As described, with tests for each stop reason.
- Workstream: C4

### Engine details that differ from the JVM clients

- Kind: difference
- Area: AGT-11, AGT-12, AGT-13
- Kotlin: `agents/openai/OpenAiCompatibleEngine.kt`, `agents/openai/EndpointScrub.kt`, `agents/codexcli/CodexCliEngine.kt:325`
- TypeScript: `packages/core/src/agents/openai/`, `packages/core/src/agents/codexcli/`
- What differs or looks wrong: (1) `EndpointScrub` splits URLs itself instead of using `java.net.URI`, so an explicit default port such as `:443` stays as written. (2) `fetch` refuses a URL with credentials, so the engine strips them before the request; the password is still scrubbed from messages. (3) The request timeout covers headers and body, where Java's `HttpRequest.timeout` stops at the headers. (4) The cap of 6 repairs in the request loop cannot be reached (only 4 repairs exist), as in Kotlin. (5) For Codex, a blank failure text falls through to stderr and the generic reasons, and a process killed by a signal reads "no exit code" instead of "exit null". (6) Codex MCP servers with a `${NAME}` bearer header use `bearer_token_env_var`; other header values use `env_http_headers` (a pure reference) and `http_headers` (a literal), which are new and were not checked against a real Codex release (decision L16).
- What was done: As described, each with a test.
- Workstream: C4

### Retired engines and the default engine setting

- Kind: difference
- Area: SET-06
- Kotlin: `settings/AgentRolesSettingsGroup.kt`
- TypeScript: `packages/core/src/agents/AgentRoleResolver.ts` (`engineChoices`)
- What differs or looks wrong: The IDE combo keeps a saved engine that is no longer installed. The `acadus.agents.defaultEngine` setting is an enum of the three shipped engines, so a value outside it reads as the default. Role rows (`acadus.agents.roles`) take any engine name, and so does `acadus.agents.default-engine` in a config file.
- What was done: `engineChoices(installed, saved)` returns the list a picker shows, with the saved choice appended when it is not installed.
- Workstream: C4

### Knowledge base tab: reverse proxy design

- Kind: difference
- Area: KB-34, KB-35, KB-36, decision L8
- Kotlin: `ui/kb/KnowledgeBaseEditor.kt`
- TypeScript: `packages/core/src/kb/KbProxy.ts`
- What differs or looks wrong: JCEF adds the token header to every request of the tab. A VS Code webview cannot add headers to the pages it loads.
- What was done: A proxy in core (`KbReverseProxy`) listens on `127.0.0.1` on a random port and forwards to one fixed target, adding `X-Acadus-Token` (local server) or `Authorization: Bearer` (hosted server). E6 shows `asExternalUri(proxy.url(route))` in an iframe. The design: (1) the proxy's own session token is the first path segment (`/<token>/...`), because acadus-kb's page uses relative paths; the header `X-Acadus-Proxy-Token` and the cookie `acadus_kbproxy_<port>` (set when the page is served, so absolute links such as `/kb/<slug>/` of a hosted server work) are the other ways to present it; everything else gets 403, compared in constant time. (2) The `Host` header must name the machine (`127.0.0.1`, `localhost`, `[::1]`) or a host given in `allowedHosts`, against DNS rebinding; `allowAnyHost` exists for tunnels that rewrite it. (3) The credentials of the webview (`Cookie`, `Authorization`, `X-Acadus-Token`, `Origin`, `Referer`) are dropped, `Set-Cookie` of the target is dropped, and redirects are never followed; a `Location` into the knowledge base is rewritten to the proxy's address. (4) `X-Frame-Options`, the `frame-ancestors` part of the CSP, and `Strict-Transport-Security` of a hosted server are removed so the page can be embedded. (5) acadus-kb's web UI uses server-sent events (`api/stream/<id>`) and no websockets; event streams are passed through as they arrive and end the upstream request when the client leaves. A websocket upgrade is tunnelled through the same checks. (6) The proxy serves `<prefix>/__acadus/bridge.js` and injects it into HTML pages (the page's CSP allows scripts from its own origin): it applies the theme (`?acadus-theme=light|dark`, or a `{type: 'acadus-theme', theme}` message from the parent frame) and moves the page to a route (`{type: 'acadus-route', route}`), which covers KB-35's theme rule and KB-34's route change without a reload. The web server's own token stays in memory and goes to the target only.
- Workstream: C6

### External knowledge base path is a workspace setting

- Kind: difference
- Area: KB-07, SET-14
- Kotlin: `engine/kb/KnowledgeBaseService.kt` (`link`)
- TypeScript: `packages/core/src/kb/KnowledgeBaseServiceImpl.ts`
- What differs or looks wrong: The plugin stores the external path in the project's IDE settings, which belong to the user. VS Code has no per-user project setting that stays out of `.vscode/settings.json`.
- What was done: `acadus.knowledgeBase.externalPath` (scope `machine-overridable`) is written to the workspace target. Clearing it removes the workspace value and, when a user-level value would still show, writes an empty workspace value over it.
- Workstream: C6

### acadus.knowledge-base.path is read by a stand-in until the config reader is wired

- Kind: difference
- Area: KB-01, KB-09, SET-22
- Kotlin: `settings/AcadusConfig.kt` (`knowledgeBasePath`)
- TypeScript: `packages/core/src/kb/KbProjectConfig.ts`
- What differs or looks wrong: The layered HOCON reader belongs to C4 (`config/`). The knowledge base reads one key only.
- What was done: `FileKbProjectConfig` scans `.acadus/acadus.conf` over `~/.acadus/acadus.conf` for the key (dotted or nested, quoted or bare, `#` and `//` comments, a later assignment wins, a layer that sets a blank value wins and reads as `literature`). It sits behind `KbProjectConfigKey`, so the lead can register an adapter over C4's config instead. Substitutions and includes are not followed.
- Workstream: C6

### Files edited by Connect Agents and Link keep their line endings

- Kind: difference
- Area: KB-09, KB-11
- Kotlin: `engine/kb/KnowledgeBaseService.kt` (`withKnowledgeBasePath`, `appendClaudeMdSection`)
- TypeScript: `packages/core/src/kb/KnowledgeBaseServiceImpl.ts`
- What differs or looks wrong: Kotlin writes `CLAUDE.md` and `acadus.conf` with `writeText` and appends `\n` lines, so a CRLF file ends up with mixed endings, and unsaved edits in an open editor are overwritten.
- What was done: Both files are read and written through `Documents`, which hands over `\n` text and writes the file's own style back (decision L10), as one undo step in an open editor. The section text and the replaced or appended line are the same as in Kotlin.
- Workstream: C6

### Reconnect detection compares versions only after `--version` ran

- Kind: kotlin-looks-wrong
- Area: KB-11
- Kotlin: `engine/kb/KnowledgeBaseService.kt:169` (`status`, `cachedTool`)
- TypeScript: `packages/core/src/kb/KnowledgeBaseServiceImpl.ts` (`status`)
- What differs or looks wrong: `agentsNeedReconnect` compares the stored acadus-kb version with the cached one only when `--version` has already run in this session, so right after startup a changed version is not reported until something calls `tool()`.
- What was done: Ported as it is, with a test that pins the behaviour. A caller that wants the answer at once calls `tool()` first.
- Workstream: C6

### The web server's token is on its command line

- Kind: kotlin-looks-wrong
- Area: KB-23
- Kotlin: `adapters/kb/KbWebServerRegistry.kt:107`
- TypeScript: `packages/core/src/kb/KbWebServerRegistry.ts`
- What differs or looks wrong: `acadus-kb serve web --port <p> --token <t>` shows the per-session token in the process list. acadus-kb also reads `ACADUS_WEB_TOKEN`, but a knowledge base's `.env` may set that variable too, and which one wins is not documented.
- What was done: Ported as it is. The token is random (24 bytes), lives for one server process, is valid for a loopback server only, and is never the access token of an org server (those travel in the environment only, KB-14).
- Workstream: C6

### Server and connection texts that name Java

- Kind: difference
- Area: KB-17, KB-18
- Kotlin: `adapters/kb/KbServers.kt`, `adapters/kb/KbServerClient.kt`
- TypeScript: `packages/core/src/kb/KbServers.ts`, `packages/core/src/kb/KbServerClient.ts`
- What differs or looks wrong: (1) `java.net.URI` decides which addresses are valid. The port parses addresses with the same rules by hand (a host name with an underscore has no host, a space is illegal, `user@` is credentials). (2) "Could not reach <server>: <ExceptionName>: <message>" names the Java exception; the port names the Node error code and message (`ECONNREFUSED: connect ECONNREFUSED 127.0.0.1:1`). (3) The Kotlin client has 10 s to connect and 20 s per request; `fetch` has one limit of 20 s for the whole request.
- What was done: As described, with tests for each rule.
- Workstream: C6

### Trajectory times keep the text the file wrote

- Kind: difference
- Area: IDX-25, IDX-26
- Kotlin: `trajectory/ProjectSide.kt`, `trajectory/TrajectoryJoin.kt`
- TypeScript: `packages/core/src/trajectory/ProjectSide.ts`
- What differs or looks wrong: SnakeYAML turns an unquoted timestamp in a plan's front matter into a `Date` and the plugin prints it back with `Instant.toString()`, which normalises the offset to UTC and pads the fraction to three digits. The `yaml` package keeps the text.
- What was done: A plan's `created_at` shows as written (`2026-10-31T19:37:44.5Z` stays so; with an offset it stays with the offset). Sorting parses both forms, so the order is the same. Instants are held as milliseconds with a fraction, so nanosecond digits keep the order of events but not their exact text.
- Workstream: C6

### Probe caches live as long as the workspace

- Kind: difference
- Area: KB-04, KB-05, KB-21
- Kotlin: `engine/kb/KnowledgeBaseService.kt` (`versions`, `contribute`, `ideation`, `seeding`, `readOnlyMcp` in the companion object)
- TypeScript: `packages/core/src/kb/KnowledgeBaseServiceImpl.ts`
- What differs or looks wrong: The Kotlin caches (the version of an executable, and whether it has `contribute`, `ideation`, `--seed` or `serve --read-only`) are static, so they last for the IDE session and are shared by every project.
- What was done: Each workspace folder keeps its own, so a window with several folders runs `--version` once per folder. The answers are asked for once per executable and prefix, as before.
- Workstream: C6

### Notices of the Discuss Result flow have no title

- Kind: difference
- Area: IDX-35
- Kotlin: `ui/DiscussResultFlow.kt`
- TypeScript: `packages/core/src/trajectory/DiscussResultFlow.ts`
- What differs or looks wrong: IntelliJ notifications have a title ("Result recorded", "Discuss a result"); VS Code messages have none.
- What was done: The title is the start of the message (`Result recorded: Recorded <id>.`, `Discuss a result: <text>`). The confirmation keeps its title "Send the result as a turn", buttons "Send" and "Not now", and level `cost`.
- Workstream: C6

### Recording a result repeats with the git user when acadus-kb asks who is acting

- Kind: difference
- Area: IDX-20, IDX-23
- Kotlin: `engine/kb/KnowledgeBaseService.kt:102` (`recordResult`, `recordResultWithArgs`)
- TypeScript: `packages/core/src/kb/KnowledgeBaseServiceImpl.ts`
- What differs or looks wrong: `ideation result add` records who acted, like `suggest`, `propose-edit`, `session new` and `say`. The plugin runs the other four through `asSomeone`, which answers "who is acting?" with the project's git `user.email` as `--user`. `recordResult` and `recordResultWithArgs` run the command once, so a knowledge base with no git user of its own (a linked folder outside a repository) refuses every result.
- What was done: Both use the same retry. Without a git user the refusal comes back as it did. The arguments of the first call are the ones the Kotlin tests pin.
- Workstream: C6
