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

### Figure comment lookup keeps its binding (FIXED)

- Kind: kotlin-looks-wrong
- Area: MAN-02
- Kotlin: `engine/latex/LaTeXBindingParser.kt`:115 (`parseFigureCommentBindings`)
- TypeScript: `packages/core/src/latex/LaTeXBindingParser.ts` (`parseFigureCommentBindings`)
- What differs or looks wrong: After `% acadus:figure id=X` the Kotlin code searches the rest of the file for an `\includegraphics{...}` without options, and only when none exists anywhere later does it look for `\includegraphics[...]{...}`. A comment followed by an include with options therefore lost its binding, silently, whenever an option-less include appeared later in the same file.
- What was done: FIXED. The nearer of the two forms after the comment is the one that is checked. The other rules (only whitespace between the comment and the command, no binding without an include) are unchanged. A test covers the case (`FIXED: a comment before an include with options keeps its binding ...`).
- Workstream: C3

### Backslash in a generated value is written and read back correctly (FIXED)

- Kind: kotlin-looks-wrong
- Area: MAN-10, DSK-25
- Kotlin: `engine/latex/LaTeXValuePropagator.kt`:85 (`escapeForLaTeX`, `unescapeFromLaTeX`)
- TypeScript: `packages/core/src/latex/escaping.ts`
- What differs or looks wrong: The Kotlin escape turns `\` into `\textbackslash{}`, then escapes the braces of that replacement, so `a\b` is written as `a\textbackslash\{\}b`. LaTeX prints that as `a\{}b`, and `unescapeFromLaTeX` does not reverse it. The final replacement of `\textbackslash{}` by `\textbackslash ` never matches because the braces were escaped before it.
- What was done: FIXED. One pass over the characters writes a backslash as `\textbackslash ` (with the space the Kotlin step intended, which has no brace and so survives the values reader that stops at the first `}`). Values without a backslash come out byte for byte as before. The unescape works in one pass and also reads `\textbackslash{}` and the form the Kotlin plugin wrote, so values files from the plugin stay readable.
- Workstream: C3

### The values reader ends a value at the first closing brace

- Kind: kotlin-looks-wrong
- Area: MAN-06
- Kotlin: `engine/latex/LaTeXBindingParser.kt`:230 (`parseGeneratedValuesContent`)
- TypeScript: `packages/core/src/latex/generatedValues.ts`
- What differs or looks wrong: Both definition forms are read with `\{([^}]*)\}`, so a value that contains a brace ends at it. The escapes of `{`, `}` (`\{`, `\}`) and of `~` and `^` (`\textasciitilde{}`, `\textasciicircum{}`) contain braces, so such a value is read back cut short: `{a}` reads as `{a\`. Grounding then reports a mismatch against the artifact's real value.
- What was done: Ported as it is, to stay byte compatible with what the plugin reads and writes. The file itself compiles correctly because LaTeX reads the whole definition.
- Workstream: C3

### Paragraph boundaries accept CRLF and space-only blank lines

- Kind: difference
- Area: MAN-07, RWR-10
- Kotlin: `engine/latex/LaTeXBindingParser.kt`:192 (`paragraphAround`)
- TypeScript: `packages/core/src/latex/LaTeXBindingParser.ts` (`paragraphAround`)
- What differs or looks wrong: Kotlin recognises only an exact `\n\n` as the end of a paragraph, so a line that holds spaces or tabs, or a CRLF line break, does not end it and the "paragraph" runs to the next exact blank line or the end of the file.
- What was done: A blank line is a line break, then only spaces, tabs and carriage returns, then a line break. The rest is as in Kotlin (a blank line is the only boundary, leading whitespace of the paragraph is trimmed, the last paragraph ends at the end of the text). Manuscript text comes from `Documents`, which gives `\n` only, so the CRLF case matters for text read from other sources.
- Workstream: C3

### `.tex` file discovery without an IDE index

- Kind: difference
- Area: MAN-05, XC-35
- Kotlin: `engine/latex/TexFiles.kt`
- TypeScript: `packages/core/src/latex/TexFiles.ts`
- What differs or looks wrong: Kotlin walks the IDE's virtual file system (children in the index's order, folders excluded through IDE settings) and learns of structure changes from `BulkFileListener` events with a kind (create, delete, move, rename). VS Code's `filesChanged` event carries paths only.
- What was done: The walk is depth first with children sorted by name, and `TexFiles.setExclusion` takes the predicate the extension builds from `files.exclude` and `search.exclude`. An event path counts as a structure change when a `.tex` file appeared or went (compared with the last walk), or a folder appeared inside a walked folder or a walked folder went. Paths in hidden or skipped folders are ignored, and an event with more than 500 paths invalidates the list at once. Content changes never walk again. The first file with `\documentclass` or a magic comment wins in walk order, so the order can differ from the IDE's when file names differ in case.
- Workstream: C3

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

### A rewrite reply that fails validation is returned unchanged

- Kind: kotlin-looks-wrong
- Area: RWR-06, RWR-09
- Kotlin: `adapters/ai/RewriteReplyValidator.kt:25`, `:34`, `:41`; `adapters/AiRewriteService.kt:70`
- TypeScript: `packages/core/src/ai/RewriteReplyValidator.ts`, `packages/core/src/ai/AiRewriteService.ts`
- What differs or looks wrong: `validate` returns the masked input, without the value substituted, for an empty reply, a reply without the new value and a reply that drops a sentinel. `AiRewriteService` says "substitution fallback already applied inside the backend", and the parity acceptance for RWR-09 expects "the substitution text". `PropagationService` then sees a rewrite equal to the paragraph and proposes nothing, so a bad model reply loses the proposal (a notification names the reason). Only `degrade` (timeouts, failed jobs) substitutes.
- What was done: Ported as it is, and the tests pin the unchanged text. Substituting in these three cases is a one-line change in `RewriteReplyValidator.validate`; the lead decides whether to treat it as a data-loss style bug (decision L1) and fix it in both IDEs.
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

### Compile cancellation stops latexmk and its children, and a timeout is its own result (FIXED)

- Kind: kotlin-looks-wrong
- Area: MAN-39
- Kotlin: `engine/latex/LaTeXCompilationService.kt`:148 (`runProcess`), `engine/latex/LaTeXPdfSyncService.kt` (`compileIfIdle`)
- TypeScript: `packages/core/src/latex/LaTeXCompilationService.ts`, `packages/core/src/latex/CompilationResult.ts`
- What differs or looks wrong: The progress indicator of a compile is used for text only, so cancelling does not stop latexmk and it runs until the timeout. A process killed by the timeout comes back as an ordinary result with an unspecified exit code, and the log of a half-finished run is parsed as if it were complete.
- What was done: FIXED. The operation's token goes to the process runner, which ends the whole process group (latexmk, the engine, biber), and a cancelled compile returns at once with `cancelled: true` and no parsing. A time limit sets `timedOut` and `timeoutSeconds`, `success` is false for both, and `failureSummary` reads `LaTeX timed out after N seconds` and `LaTeX compilation was cancelled`. Tests with a real fake `latexmk` that starts a child check that the child is gone.
- Workstream: C3

### `-file-line-error` hides TeX errors from the log parser

- Kind: kotlin-looks-wrong
- Area: MAN-38, MAN-41
- Kotlin: `engine/latex/LaTeXCompilationService.kt`:189 (`buildCommandLine`), `engine/latex/LaTeXLogParser.kt`:26
- TypeScript: `packages/core/src/latex/LaTeXLogParser.ts`, `packages/core/src/latex/LaTeXLogDiagnostics.ts`
- What differs or looks wrong: pdflatex, xelatex and lualatex run with `-file-line-error`, which replaces the `! message` line of an error with `./file.tex:15: message`. The parser only reads `! message`, so a compile with these engines reports no parsed errors, and a compile that wrote a PDF in spite of an error counts as a clean success. latexmk does not pass the option and is not affected.
- What was done: `parseLatexLog` is ported as it is, so the entries match Kotlin. The structured diagnostics for the Problems panel (decision L13, `parseLogDiagnostics`) also read the `file:line: message` form, so the editor shows these errors. An integration test with a real pdflatex covers both sides.
- Workstream: C3

### The failure log prints "Line null"

- Kind: kotlin-looks-wrong
- Area: MAN-47
- Kotlin: `engine/latex/LaTeXPdfSyncService.kt`:304 (`formatFailureLog`)
- TypeScript: `packages/core/src/latex/CompilationResult.ts` (`formatFailureLog`)
- What differs or looks wrong: An error without a line number is listed as `Line null: <message>`, because the template prints the null.
- What was done: Ported as it is, with a test that pins it. The text appears in the compile log that the preview shows.
- Workstream: C3

### Style files are refreshed by the first version line only

- Kind: kotlin-looks-wrong
- Area: MAN-14, DSK-26
- Kotlin: `engine/latex/LaTeXCompilationService.kt`:247 (`extractStyVersion`)
- TypeScript: `packages/core/src/latex/LaTeXCompilationService.ts` (`ensureStyPresent`)
- What differs or looks wrong: The copy next to the manuscript is replaced when the first line among the first ten that contains `ProvidesPackage` or `Version` differs. In `acadus.sty` that is the header line `%% Version 0.1.0, ...`, and the `\ProvidesPackage` line is the fifteenth, so a change that touches only `\ProvidesPackage` does not refresh existing copies.
- What was done: Ported as it is. The bundled files stay unchanged (decision L14), so the rule applies to them as before.
- Workstream: C3

### The compile-inputs hash reads bytes from disk

- Kind: difference
- Area: MAN-48, DSK-08
- Kotlin: `engine/latex/LaTeXPdfSyncService.kt`:215 (`computeCompileInputsHash`)
- TypeScript: `packages/core/src/latex/LaTeXPdfSyncService.ts`
- What differs or looks wrong: Kotlin reads the include closure and the file bytes through the virtual file system, which holds the saved content. Core reads manuscripts through `Documents`, which includes unsaved editor text.
- What was done: The closure and the bytes of the hash come from disk (`resolveIncludedFiles(root, { fromDisk: true })` and `FileSystem.readFile`), in the closure order of Kotlin, so the hash equals the one the PyCharm plugin computes and an unsaved edit does not mark the PDF out of date before it is saved. Root document detection and bindings read the editor text.
- Workstream: C3

### SyncTeX paths are read from the PDF folder first

- Kind: difference
- Area: MAN-62
- Kotlin: `engine/latex/SyncTeXService.kt`:130 (`resolveTexPath`)
- TypeScript: `packages/core/src/latex/SyncTeXService.ts` (`inverse`)
- What differs or looks wrong: Kotlin makes a relative `Input:` path of `synctex edit` absolute against the project root. TeX ran in the PDF's folder, so for a manuscript in `paper/` the relative path does not exist at the project root.
- What was done: A relative path is tried against the PDF's folder first, then the project root; an absolute path is normalised. A path that resolves nowhere is returned as printed, as in Kotlin. On macOS synctex prints `/private/tmp/...` for a project under `/tmp`, so the extension compares real paths.
- Workstream: C3

### A failing rewrite call or values step does not fail a propagation or a compile

- Kind: difference
- Area: MAN-11, MAN-17
- Kotlin: `engine/PropagationService.kt`:261 (`rewritesForChangedValues`), `engine/latex/LaTeXCompilationService.kt`:74
- TypeScript: `packages/core/src/propagation/PropagationServiceImpl.ts`, `packages/core/src/latex/LaTeXCompilationService.ts`
- What differs or looks wrong: In Kotlin an exception from the rewrite service ends `regenerateProducer` after the producer ran, before the values file and the fingerprint are written, and an exception while writing the missing values file stops the compile.
- What was done: The error is logged and the step is skipped: the attempt counts in `rewriteAttempts`, the values file and the fingerprint are still written, and a compile still runs. A cancelled operation stops asking the model for the remaining paragraphs and finishes the propagation.
- Workstream: C3

### Propagation reads the repository state through its own small interface

- Kind: difference
- Area: MAN-16
- Kotlin: `adapters/VcsProvenanceService.kt`, `engine/PropagationService.kt`:99
- TypeScript: `packages/core/src/propagation/VcsProvenance.ts`
- What differs or looks wrong: Kotlin asks the IDE's Git integration for the current revision (first 7 characters) and whether staged or tracked changes exist. Core has no port for it.
- What was done: `VcsProvenance` (`currentCommit`, `isDirty`) with a default over `git rev-parse HEAD` and `git status --porcelain --untracked-files=no`, run in the workspace folder. Untracked files do not make a run dirty, as in the IDE's change list. The fingerprint version is written as 2, a constant in the propagation code until workstream C1 exports one.
- Workstream: C3

### A magic comment must name a file

- Kind: difference
- Area: MAN-35, MAN-36
- Kotlin: `engine/latex/LaTeXProjectService.kt`:53, `:144`
- TypeScript: `packages/core/src/latex/LaTeXProjectService.ts`
- What differs or looks wrong: `% !TEX root = <path>` that resolves to a folder yields that folder as the root document in Kotlin, which then fails to compile.
- What was done: A target that is not a file counts as unresolved, and detection continues as for a missing target.
- Workstream: C3

### The toolchain signature keeps an empty first line

- Kind: kotlin-looks-wrong
- Area: MAN-45
- Kotlin: `engine/latex/LaTeXCompilationService.kt`:167 (`resolveToolchainSignature`)
- TypeScript: `packages/core/src/latex/LaTeXToolchainCheck.ts`
- What differs or looks wrong: `lines().firstOrNull()` of an empty output is the empty string, so the `unknown` fallback never applies and the signature reads `latexmk:`.
- What was done: Ported as it is. The signature is only used by tests.
- Workstream: C3

### Figure binding from the agent tool and the editor action differ

- Kind: kotlin-looks-wrong
- Area: MAN-28, AGT-44
- Kotlin: `actions/BindFigureAction.kt`, `mcp/ManuscriptToolset.kt`:63
- TypeScript: `packages/core/src/latex/ManuscriptOps.ts` (`bindFigure`)
- What differs or looks wrong: The editor action inserts the comment at column 0 and does not look for an existing binding; the tool keeps the line's indentation and refuses a bound line.
- What was done: Core implements the tool's version (`bindFigure`). The editor action is part of the extension's editor features (E2), which can call the same function after picking the artifact, as the checklist proposes.
- Workstream: C3
