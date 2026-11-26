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
