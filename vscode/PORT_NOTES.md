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

### FIXED: the last synced Overleaf commit advanced past unresolved conflicts (OVL-11)

- Kind: kotlin-looks-wrong
- Area: OVL-11, OVL-07, OVL-09, XC-50
- Kotlin: `adapters/OverleafSyncAdapter.kt:249` (`mergeRemoteIntoLocal`, the assignment to `overleafLastSyncedCommit` after the file loop)
- TypeScript: `packages/core/src/overleaf/OverleafSyncService.ts`
- What differs or looks wrong: After a merge that found conflicts the Kotlin code still sets the last synced commit to the remote tip. The conflicting file then looks like a local-only change against the new base, so the next push sends the local text and overwrites the Overleaf edit without any prompt. The automatic pull, which shows nothing, makes this likely. A dismissed review also meant "keep local".
- What was done (decision L1): the base stays where it was while conflicts exist. The service remembers the remote tip the conflicts were found against and the remote hash of each conflicting path. `applyConflictResolutions` records each resolved path, and when the last one is resolved the base moves to that tip. A resolved path whose remote version has not changed is not reported again while other conflicts stay open. Until then every pull reports the conflicts again and every push stops at them and sends nothing. Discarding the review leaves the conflicts open, which also differs from the Kotlin "discard means keep local". The open-conflict memory is in the service, not persisted: after a restart the next pull reports the unresolved conflicts again, which is safe.
- Workstream: C7

### Overleaf base commit recovered from the shadow clone

- Kind: difference
- Area: OVL-04, OVL-07, DSK-22, decision L2
- Kotlin: `adapters/OverleafSyncAdapter.kt:205` (`ps.overleafLastSyncedCommit.ifBlank { null }`)
- TypeScript: `packages/core/src/overleaf/OverleafSyncService.ts` (`baseCommit`)
- What differs or looks wrong: The last synced commit is IDE state, so a project opened in VS Code after PyCharm has none, and every file that differs on both sides would count as a conflict.
- What was done: with no stored commit and a shadow clone that has a HEAD, that HEAD is the base. It is logged and no prompt is shown. A stored commit always wins. A shadow clone without a commit (just created) gives no base, as before.
- Workstream: C7

### Overleaf automatic pull re-arms and does not overlap

- Kind: difference
- Area: XC-50, OVL-11 (automatic pull), SET-11
- Kotlin: `startup/OverleafAutoPullScheduler.kt`
- TypeScript: `packages/core/src/overleaf/OverleafAutoPull.ts`
- What differs or looks wrong: The Kotlin scheduler reads the interval once when the project opens and does not guard against a tick that starts while a pull or push still runs.
- What was done: the timer is armed from `acadus.overleaf.autoPullMinutes` and re-armed when that setting changes (0 stops it). The first pull is one full interval after arming. A tick is skipped while a pull, push or resolution runs; all three also run one at a time inside the service, since two git processes in the shadow clone would corrupt it. The timer runs even without a remote and does nothing on a tick until one is set.
- Workstream: C7

### Overleaf URL normalizer drops user info up to the first @

- Kind: kotlin-looks-wrong
- Area: OVL-01
- Kotlin: `adapters/OverleafUrlNormalizer.kt:22` (`substringAfter('@', ...)`)
- TypeScript: `packages/core/src/overleaf/OverleafUrlNormalizer.ts`
- What differs or looks wrong: `docs/parity/overleaf.md` says user info is dropped up to the last `@`. The code uses `substringAfter`, which splits at the first one. A path that contains an `@` after the host loses its start. Project ids and tokens do not contain `@`, so real input is not affected.
- What was done: ported as the code behaves (first `@`), with a test.
- Workstream: C7

### Overleaf remote URL: only Overleaf forms are normalized when read

- Kind: difference
- Area: SET-11, OVL-01
- Kotlin: `settings/AcadusConfigurable.kt` (normalizes on Apply), `adapters/OverleafSyncAdapter.kt` (uses the stored text)
- TypeScript: `packages/core/src/overleaf/OverleafUrlNormalizer.ts` (`effectiveOverleafUrl`)
- What differs or looks wrong: VS Code has no Apply step, so a pasted form can sit in settings JSON. Normalizing every value would also turn a `file://` remote (used by the tests) or an `ssh://` one into a broken `https://` URL.
- What was done: the adapter normalizes a bare project id and `http(s)` URLs when it reads the setting, and uses anything else as written. `Connect` stores the normalized form.
- Workstream: C7

### Overleaf sync details that differ from the Kotlin adapter

- Kind: difference
- Area: OVL-03, OVL-05, OVL-10, OVL-08
- Kotlin: `adapters/OverleafSyncAdapter.kt` (`runGit`, `localSyncEntries`, `snapshotOfDir`, `applyConflictResolutions`)
- TypeScript: `packages/core/src/overleaf/OverleafSyncService.ts`, `packages/core/src/migration/DirDiff.ts`
- What differs or looks wrong: (1) git runs with `GIT_TERMINAL_PROMPT=0`, so a missing or wrong token fails at once instead of waiting for a prompt. (2) The token is also removed from the text of an error if git echoes it. (3) File lists are sorted by path, so conflict order is stable. (4) Symbolic links to folders are not entered when walking the manuscript or the shadow clone (the Kotlin walk follows them and can loop). (5) A resolution whose path is the sync root itself is refused (Kotlin would fail with an exception). (6) A cancelled operation ends as a failed result with the text "The Overleaf sync was cancelled." (7) A figure artifact or values file that is a folder is ignored; only files are synced. (8) The "No project directory" failure does not exist, since a workspace always has a folder.
- What was done: as listed.
- Workstream: C7

### Overleaf base hashes of binary files come from decoded text

- Kind: kotlin-looks-wrong
- Area: OVL-07
- Kotlin: `adapters/OverleafSyncAdapter.kt:375` (`snapshotAtCommit`)
- TypeScript: `packages/core/src/overleaf/OverleafSyncService.ts` (`snapshotAtCommit`)
- What differs or looks wrong: The base hash of a file is the SHA-256 of `git show` output decoded as text, while local and remote hashes are taken from bytes. For a binary file the two can differ, which can cause one spurious update or conflict, never data loss, since transfers copy bytes.
- What was done: ported as it is. The process runner returns text, so the same decoding happens (invalid sequences become U+FFFD, as with the JVM).
- Workstream: C7

### FIXED: a zotero-references.json with extra fields read as empty and was then overwritten (REF-11)

- Kind: kotlin-looks-wrong
- Area: REF-11, DSK-21
- Kotlin: `adapters/BibSyncService.kt:106` (`trackedReferences`, `json.decodeFromString` without `ignoreUnknownKeys`), `model/ZoteroModel.kt:71` (`TrackedReference`)
- TypeScript: `packages/core/src/references/BibSyncService.ts`, `packages/core/src/schemas/zoteroReferences.ts`
- What differs or looks wrong: The Kotlin decoder rejects an object with a field it does not know, the `catch` turns that into an empty list, and the next add writes a new file with only the new reference, so the tracking of every earlier reference is lost. A file written by a newer plugin version, or by hand, is enough.
- What was done (decision L1): unknown fields are accepted on read and written back unchanged after the known fields, in their original order. The known fields are written in the Kotlin order, with the three library fields left out when they hold their defaults, with 4-space indentation and no trailing newline, so a file saved here diffs cleanly against one saved by PyCharm. A file that is not valid JSON, or whose elements lack a required field or have a field of the wrong type, still reads as empty, as in Kotlin (the next write replaces it).
- Workstream: C7

### The sidecar is replaced atomically

- Kind: difference
- Area: DSK-21, REF-11
- Kotlin: `adapters/BibSyncService.kt:112` (`file.writeText`)
- TypeScript: `packages/core/src/references/BibSyncService.ts`
- What differs or looks wrong: Kotlin writes `.acadus/zotero-references.json` in place. The file is shared with the other IDE, and the contracts require `writeFileAtomic` for such files.
- What was done: the sidecar goes through `FileSystem.writeFileAtomic`. The `.bib` file is written in place (a user file; replacing it could replace a symbolic link).
- Workstream: C7

### Zotero collection and item pages that are not valid JSON throw

- Kind: kotlin-looks-wrong
- Area: REF-04, REF-05, REF-06, REF-07
- Kotlin: `adapters/ZoteroAdapter.kt:160` and `:187` (parsing outside the `try`)
- TypeScript: `packages/core/src/references/ZoteroAdapter.ts`, `packages/core/src/references/ZoteroParsers.ts`
- What differs or looks wrong: A collection page or a collection-items page that is not valid JSON, or has a field of the wrong type, makes `fetchCollections` and `fetchCollectionItems` throw, while a failed request is reported quietly. Search, group discovery and the manual group lookup catch the same error.
- What was done: ported as it is. The parsers follow kotlinx.serialization with unknown keys ignored: a wrong type (a number for a string, a `null`) is an error and a missing field takes its default. Callers of these two methods must handle a rejection.
- Workstream: C7

### Zotero requests use one 10 second limit

- Kind: difference
- Area: REF-02 to REF-08
- Kotlin: `adapters/ZoteroAdapter.kt:39` (5 second connect timeout), `:203` (10 second request timeout)
- TypeScript: `packages/core/src/references/ZoteroAdapter.ts` (`createZoteroHttp`)
- What differs or looks wrong: Node's `fetch` has no separate connect timeout.
- What was done: one `AbortSignal.timeout` of 10 seconds per request. The HTTP function is injectable, so tests use a function or a local server.
- Workstream: C7

### Zotero collection items are never reported as truncated with the default limits

- Kind: kotlin-looks-wrong
- Area: REF-05
- Kotlin: `adapters/ZoteroAdapter.kt:193` (`truncated = items.size > maxItems`)
- TypeScript: `packages/core/src/references/ZoteroAdapter.ts` (`fetchCollectionItems`)
- What differs or looks wrong: With the default `maxItems` of 500 and pages of 100, the collected count cannot exceed 500, so `truncated` is never true and the "first 500 shown" text of the Zotero view never appears. The Kotlin test covers only `maxItems = 5`.
- What was done: ported as it is, with a test for the default and one for `maxItems = 5`.
- Workstream: C7

### BibSyncService quirks ported as they are

- Kind: kotlin-looks-wrong
- Area: REF-09, REF-12, REF-14, REF-16
- Kotlin: `adapters/BibSyncService.kt` (`bibFile`, `addReferences`, `detectConflicts`), `engine/latex/LaTeXBibliographyCheck.kt`
- TypeScript: `packages/core/src/references/BibSyncService.ts`, `packages/core/src/references/LaTeXBibliographyCheck.ts`
- What differs or looks wrong: (1) The `zoteroBibPath` setting comment says "relative to the project root"; the code, the docs and the port use the root document's folder, then the manuscript root, then the project root. (2) An item that is already tracked counts as a successful add, so the `.bib` file (an empty one if it was missing) and the sidecar are written again with unchanged content. (3) `detectConflicts` compares a tracked entry with the last entry of that cite key in the file, while remove and replace act on the first. (4) `\bibliography{}` and `\addbibresource{}` in a comment count as declared. (5) Parsing the `.bib` file ignores braces in quoted strings and escaped braces, and stops at the first unmatched brace.
- What was done: ported as it is.
- Workstream: C7

### The LaTeX root document and includes come through a seam

- Kind: difference
- Area: REF-09, REF-16, SUP-23, SUP-25
- Kotlin: `engine/latex/LaTeXProjectService.kt` (`findRootDocument`, `resolveIncludedFiles`), `engine/latex/LaTeXCompilationService.kt`, `engine/latex/LaTeXPdfSyncService.kt`
- TypeScript: `packages/core/src/references/ManuscriptLatex.ts`
- What differs or looks wrong: The root document lookup, the include walk and the compile belong to the LaTeX engine (C3), which has no port in `contracts/`.
- What was done: `ManuscriptLatex` is a small interface with a service key. The LaTeX engine can register an implementation. Without one, `FallbackManuscriptLatex` finds the root document (the `acadus.latex.rootDocument` setting, else the first `.tex` file with a `\documentclass`, manuscript folder first) and follows `\input`, `\include`, `\subfile`, `\import` and `\subimport`; it cannot compile, so a template migration then reports the compile as failed. It does not read `% !TEX root` magic comments.
- Workstream: C7

### Overleaf tokens are VS Code secrets, not shared with PyCharm

- Kind: difference
- Area: OVL-02, AGT-46
- Kotlin: `settings/OverleafCredentials.kt`
- TypeScript: `packages/core/src/overleaf/OverleafCredentials.ts`
- What differs or looks wrong: The Kotlin tokens are in the IDE password safe, which VS Code cannot read.
- What was done: the same two logical keys (`acadus.overleaf.token:<url>` and `acadus.overleaf.token:default`) in the `SecretStore`, so the first use asks for the token again. Zotero's local API needs no key, so there is no Zotero secret.
- Workstream: C7

### ARS local scripts: a cancelled first run does not stop the second

- Kind: kotlin-looks-wrong
- Area: REF-19
- Kotlin: `adapters/ArsAdapter.kt:143` (the `--json` run, whose cancellation is not checked)
- TypeScript: `packages/core/src/references/ArsAdapter.ts`
- What differs or looks wrong: If the first (`--json`) run is cancelled, the second run starts anyway, and only its own cancellation is reported.
- What was done: ported as it is. With the same cancelled token the second run ends at once and the result is "The citation check was cancelled."
- Workstream: C7

### Conflict reviews use Prompts.review

- Kind: difference
- Area: REF-15, OVL-10, decision L11
- Kotlin: `ui/OverleafConflictFlow.kt`, `ui/ZoteroReferencesPanel.kt` (`PartialAcceptDiffDialog`, `DiffCandidate`)
- TypeScript: `packages/core/src/overleaf/OverleafSyncService.ts` (`conflictReview`, `reviewConflicts`), `packages/core/src/references/BibSyncService.ts` (`conflictReview`, `resolutionsFromReview`, `reviewConflicts`)
- What differs or looks wrong: The Kotlin services return data and the UI builds the dialog.
- What was done: the services build the `ReviewRequest` and apply the returned contents, since both flows are small. Overleaf files keep their sync-root-relative path, local text as `current` and Overleaf text as `incoming`. `.bib` conflicts are labelled `<key> (deleted)` or `<key> (modified)` as in the Kotlin dialog (the label is not a file path), with the current text as `current` and the tracked text as `incoming`.
- Workstream: C7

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

### FIXED: Initialize reported "Regenerated 0 producers, N artifacts updated"

- Kind: kotlin-looks-wrong
- Area: ACT-01, SUP-02 (completion of Initialize Research Project)
- Kotlin: `actions/InitializeAcadusProjectAction.kt:67` (`notifyRunSuccess(project, 0, result.created.size, 0)`), `ui/AcadusNotifications.kt:66`
- TypeScript: `packages/core/src/scaffold/ProjectScaffolder.ts` (`initializeNotificationText`, `initializeSummaryText`)
- What differs or looks wrong: Initialize reuses the balloon of a regeneration, so a scaffold reads "Regenerated 0 producers, N artifacts updated", which describes something that did not happen.
- What was done (decision L1): a neutral text, "Initialized the Acadus project: N items created." (singular for 1). The "Acadus: Project Initialized" dialog text ("Created N item(s). Skipped M existing item(s)." or "Nothing to create.") is unchanged. The extension shows these texts; the helpers are in core.
- Workstream: C7

### FIXED: an unreadable .claude/settings.json was replaced by the ARS configuration

- Kind: kotlin-looks-wrong
- Area: SUP-06, DSK-34
- Kotlin: `engine/ProjectScaffolder.kt:313` (`runCatching { Json.parseToJsonElement(...).jsonObject }.getOrNull()`, then `tmp.renameTo(f)`)
- TypeScript: `packages/core/src/scaffold/ProjectScaffolder.ts` (`mergeArsClaudeSettings`)
- What differs or looks wrong: When `.claude/settings.json` exists but is not a JSON object (a syntax error, a comment, an array), the Kotlin code treats it as absent and writes a new file over it, so whatever the user wrote there is lost.
- What was done (decision L1, the rule for code that overwrites user data): such a file is left as it is and reported as skipped. The ARS plugin is then not registered until the file is fixed. A file that parses is merged as in Kotlin (other keys kept, `extraKnownMarketplaces` then `enabledPlugins` added at the end, nothing written when the marketplace key is already there). The merged file is pretty printed with 4 spaces from parsed JSON, so a number written as `1.0` comes back as `1`.
- Workstream: C7

### Scaffolder texts that the Kotlin plugin keeps in source are TypeScript constants

- Kind: difference
- Area: AGT-33, SUP-04, SUP-05, SUP-07, SUP-08, SUP-12, SUP-13, DSK-30
- Kotlin: `engine/ProjectScaffolder.kt:60` (`ACADUS_SKILL_MD`), `:217` (`ACADUS_CLAUDE_MD_SNIPPET`) and the manifest, config, example producer and `.gitignore` texts in `scaffold`
- TypeScript: `packages/core/src/scaffold/texts.ts`
- What differs or looks wrong: These six texts are not resource files in the plugin, so they cannot be copied with `git ls-files` (decision L14).
- What was done: they were extracted from the Kotlin source with `trimIndent` and the `${'$'}` escape applied and are TypeScript constants. A test compares the SHA-256 of each with the value computed from the Kotlin source (`packages/core/test/scaffold/kotlinHashes.json`), so the skill and the `.gitignore` block stay identical to what PyCharm writes. The em dash in the config comment and in the skill is data.
- Workstream: C7

### ProjectScaffolder quirks ported as they are

- Kind: kotlin-looks-wrong
- Area: SUP-03, SUP-08, SUP-13, SUP-15, SUP-16, DSK-37
- Kotlin: `engine/ProjectScaffolder.kt` (`appendFile` at `:285`, `createDir`, the `git init` call at `:453`)
- TypeScript: `packages/core/src/scaffold/ProjectScaffolder.ts`
- What differs or looks wrong: (1) A file that `appendFile` creates gets the text as it is, so a new `CLAUDE.md` and a new `.gitignore` have no trailing newline, while an append adds one. (2) The "already contains" test is a plain substring check, so a commented-out `.gitignore` line counts as present. (3) The exit code of `git init` is not checked; only a program that cannot start gives ".git/ (init failed)". (4) `createDir` trims the trailing `/` of the manuscript root, but file paths and result strings use the root as passed, so a root of `paper/` gives `paper//main.tex` in the result strings. (5) CRLF files are not special-cased.
- What was done: ported as it is, with tests.
- Workstream: C7

### TemplateMigrationService quirks ported as they are

- Kind: kotlin-looks-wrong
- Area: SUP-23, SUP-25, SUP-28, DSK-31, DSK-35
- Kotlin: `engine/TemplateMigrationService.kt:286` (`style-` folders), `:314` (the appended snippet)
- TypeScript: `packages/core/src/migration/TemplateMigrationService.ts`
- What differs or looks wrong: (1) Every `.claude/skills/style-*` folder other than the target's is deleted, including one the user made by hand. (2) When `CLAUDE.md` is missing and the target is a venue, the new text is `"" + "\n\n" + snippet + "\n"`, so the file starts with two blank lines. (3) A snippet is removed only on an exact match, so an edited one stays next to the new one. (4) The agent summary strings contain an em dash; they are program text and are kept as they are.
- What was done: ported as it is, with tests.
- Workstream: C7

### Template migration returns a rejection where Kotlin returns a Result

- Kind: difference
- Area: SUP-23
- Kotlin: `engine/TemplateMigrationService.kt:104` (`Result<MigrationPreview>` from `runCatching`)
- TypeScript: `packages/core/src/migration/TemplateMigrationService.ts` (`prepareMigration`)
- What differs or looks wrong: Kotlin catches every throwable and returns it in a `Result`, and the action shows "Acadus: Template Migration Failed".
- What was done: `prepareMigration` rejects with the error (including a cancellation), and the caller shows the same dialog. A compile that fails to run counts as a failed compile, as in Kotlin. The review of content changes is built by `reviewRequest` for `Prompts.review` (decision L11) instead of a dialog.
- Workstream: C7

### Manifest writes keep comments, key order, layout and quoting

- Kind: difference
- Area: PRV-14, PRV-10, DSK-02
- Kotlin: `engine/ManifestWriteService.kt:221` (`save`)
- TypeScript: `packages/core/src/manifest/ManifestWriteServiceImpl.ts`
- What differs or looks wrong: The Kotlin writer loads the manifest into maps and dumps the whole document again with SnakeYAML, which drops every comment, the blank lines, the flow style (`inputs: [a, b]`) and the original quoting.
- What was done: The writer edits the document with the `yaml` package's Document API, so everything it did not touch stays as it was, byte for byte (a test appends an artifact to the iris example and compares with the original text plus the new entry). It also keeps the file's line endings (CRLF), a byte order mark, the indentation step, and whether lists sit at their key's indentation (`producers:` then `- id:`, as SnakeYAML writes them). A new entry is written in block style with plain scalars where YAML allows them, so `selector: $.acc` and `format: .2%` are not quoted, while `"%d"`, `"yes"` and `"1e3"` are. A flow list that holds maps (or nothing) becomes a block list when an entry is appended to it, so the new entry is laid out like the others; a flow list of strings is left alone. A manifest of only comments (the scaffold's skeleton has `producers:` with example comments below it) keeps its comments. The result reads the same by the parser of the plugin and by acadus-exp 0.2.0 (an opt-in test runs `acadus-exp manifest check` on the output).
- Workstream: C2

### Manifest write: the graph is rebuilt before the call returns

- Kind: difference
- Area: PRV-10, PRV-11, PRV-12, AGT-41
- Kotlin: `engine/ManifestWriteService.kt:253` (`triggerRebuild`)
- TypeScript: `packages/core/src/manifest/ManifestWriteServiceImpl.ts`
- What differs or looks wrong: The Kotlin service starts the rebuild on a pooled thread and publishes `graphRebuilt` itself; only the MCP tools rebuild synchronously afterwards.
- What was done: Every write awaits `rebuild()` (which raises `graphRebuilt`), so the next call, from a tool or from the editor, sees the write. A rebuild that fails is logged and does not undo the write. Writes run one at a time, so two calls in a row do not lose an update.
- Workstream: C2

### ManifestWriteService quirks ported as they are

- Kind: kotlin-looks-wrong
- Area: PRV-10, PRV-11, PRV-12
- Kotlin: `engine/ManifestWriteService.kt:65` (`collectArtifactIds`), `:86` (`registerProducer`), `:136` (`declareExperimentValue`), `:162` (`repointArtifact`)
- TypeScript: `packages/core/src/manifest/ManifestWriteServiceImpl.ts`
- What differs or looks wrong: (1) The collision check for a new artifact id looks only at `artifacts` entries with an explicit `id`; the artifacts a `kind: values` shorthand or a producer-level `values` block expand to are not seen, so a declared id can repeat one of them and the graph then reports a duplicate. (2) `registerProducer` for a new producer makes the ids unique against the manifest before the producer is added, so two artifacts with the same id in one call both keep it. (3) For a new producer it writes only `id`, `script`, `interpreter` (when not `project`), `inputs` and `artifacts`; `args`, `env`, `cwd`, `tests` and `run` of the given producer are dropped. (4) `declareExperimentValue` reuses an artifact whose `path` and `selector` match, and an artifact without a selector counts as matching a null one. (5) `repointArtifact` returns true for every artifact it found, also when the path did not change, and then writes and rebuilds.
- What was done: ported as they are, with tests. A write that would produce the same text as the file holds is skipped (no new modification time), which Kotlin does not do.
- Workstream: C2

### Manifest reading uses the `yaml` package in YAML 1.1 mode

- Kind: difference
- Area: PRV-01, PRV-02, PRV-05, PRV-07
- Kotlin: `engine/ArtifactManifestParser.kt:51` (`parseYamlContent`, `Yaml().load`)
- TypeScript: `packages/core/src/manifest/yamlValues.ts`, `packages/core/src/manifest/ManifestParser.ts`
- What differs or looks wrong: SnakeYAML builds `String`, `Int`, `Long`, `Double`, `Boolean`, `List` and `Map`; the problem texts and the `env` values use their `toString()`. The `yaml` package builds JavaScript values.
- What was done: The loader keeps an integer and a float apart (`2` and `2.0` read differently, and `env: {A: 2.0}` gives `"2.0"` as in Kotlin), keeps maps in insertion order with the first position and the last value of a repeated key, expands aliases and `<<` merge keys, and turns `yes`, `no`, `on`, `off` and `true`/`false` in their three spellings into booleans but not a bare `y` or `n` (SnakeYAML and PyYAML do not either; the `yaml` package's 1.1 schema does). Known differences: a YAML syntax error message is the `yaml` package's, not SnakeYAML's; a manifest that is not a mapping gives "Failed to read manifest: the manifest must be a YAML mapping" where Kotlin gives a class cast message; `1e3` (no dot) reads as a number here and may read as a string in older SnakeYAML; an integer beyond 2^53 loses digits in the kept `run` and `params` JSON.
- Workstream: C2

### graph.json is written like kotlinx writes it, with two small differences

- Kind: difference
- Area: PRV-24, DSK-07
- Kotlin: `engine/ProvenanceGraphService.kt:362` (`saveCache`)
- TypeScript: `packages/core/src/graph/graphJson.ts`, `packages/core/src/graph/ProvenanceGraphServiceImpl.ts`
- What differs or looks wrong: The Kotlin save writes `graph.json.tmp` and renames it, and writes the file on every rebuild. A YAML float with an integral value in a producer's `run` or `params` is written as `2.0` by Kotlin (`Double`).
- What was done: The bytes follow kotlinx (four-space indent, `[]` and `{}`, no trailing newline, default-valued properties left out; a test reproduces a file the plugin wrote, and a hand-written expectation covers every optional property). The save goes through `FileSystem.writeFileAtomic` (temporary name `.graph.json.<random>.tmp`, as every shared file does), and a rebuild whose text is the same as the last write leaves the file alone. A float with an integral value is written as `2`, since the kept JSON has JavaScript numbers; the producers of `graph.json` are never read back, so only the text differs.
- Workstream: C2

### The graph announces problems through its own service; paths are native

- Kind: difference
- Area: XC-05, PRV-09, XC-36
- Kotlin: `engine/ProvenanceGraphService.kt:104` (`publishProblems`)
- TypeScript: `packages/core/src/graph/ProvenanceGraphServiceImpl.ts`
- What differs or looks wrong: Kotlin notifies from the service through `AcadusNotifications`. `AcadusEventMap` has no `problemsChanged` event yet.
- What was done: `GraphProblemAnnouncementsKey` (the same instance as the graph) has `onDidAnnounceProblems`, which fires with `{ added, all }` when a rebuild finds a problem that was not in the previous set, and not otherwise. The `path` of a problem is the native absolute path of the file, not the IDE's `/` path. A rebuild that is overtaken by a newer call stops and gives the newer result, and raises one `graphRebuilt` (XC-36). The bindings come from a `BindingSource` that workstream C3 registers (`graph/bindingSource.ts`); without one the graph has none.
- Workstream: C2

### Staleness snapshot rules differ in two details

- Kind: difference
- Area: PRV-32, XC-31
- Kotlin: `engine/StalenessDetector.kt:59` (`recomputeAfterChange`), `:96` (`computeAndSnapshot`)
- TypeScript: `packages/core/src/staleness/StalenessDetectorImpl.ts`
- What differs or looks wrong: Kotlin merges whatever a pass computed into the snapshot when it ends, so a slow pass that started before a newer one can overwrite the newer result, or put back an entry that a fingerprint write just dropped. The listener raises `stalenessChanged` with the statuses it recomputed; `StalenessDetector` itself raises nothing.
- What was done: A pass that started before a newer one never overwrites it, and an entry dropped by `invalidateSnapshotForProducer` is not put back by a pass that started before the drop. `recomputeAfterChange` raises `stalenessUpdated` itself, with every artifact that is not fresh (the contract's wording); `recomputeAll` and `allStale` raise nothing, as in Kotlin. The inputs hash of a producer is checked once per pass however many artifacts it has, and `outputHash` is computed only for an artifact with a recorded hash, which gives the same status with less work.
- Workstream: C2

### Explain Freshness texts

- Kind: difference
- Area: PRV-33, RUN-19, decision L2
- Kotlin: `ui/ExplainFreshnessDialog.kt:50`
- TypeScript: `packages/core/src/staleness/explainFreshness.ts`
- What differs or looks wrong: (1) A row of a missing input shows `missing…` in Kotlin (the code appends the ellipsis to every cell); the checklist says `missing`. (2) For a producer that never ran, the dialog says `Inputs hash CHANGED (fingerprint version 2)` with `Recorded: N/A…`. (3) The dialog has no text for a version 1 fingerprint recorded elsewhere.
- What was done: (1) `missing` without the ellipsis, as the checklist says. (2) Ported as it is. (3) A version 1 fingerprint that does not match, where `FingerprintServiceDetails.check` says `recordedByAnotherEnvironment`, gets the text `VERSION_1_ENVIRONMENT_NOTE` after the hash lines and `offerRegenerate: true` (also set for a version this build cannot check). The report is data plus the text of the dialog; the extension renders it.
- Workstream: C2

### Manifest completion: the list-item rule and the walk

- Kind: kotlin-looks-wrong
- Area: PRV-15
- Kotlin: `completion/ManifestCompletionContributor.kt:41`, `engine/latex/TexFiles.kt:76` (`shouldEnter`)
- TypeScript: `packages/core/src/manifest/completion.ts`
- What differs or looks wrong: Any line that starts with `- ` (after the indentation) offers file paths, also `- id:` and `- kind:`, where an id or a kind is expected. The walk skips every name that starts with `.` (files too) except the `.acadus` folder at the root.
- What was done: ported as it is. The IDE's excluded folders become a callback (`isExcluded`) that the extension fills from `files.exclude` and `search.exclude`.
- Workstream: C2

### PythonArtifactHeuristics reports what it finds without checking that a file is written

- Kind: kotlin-looks-wrong
- Area: PRV-19, PRV-17, PRV-18, AGT-41
- Kotlin: `engine/PythonArtifactHeuristics.kt:54` (`fromCall`)
- TypeScript: `packages/core/src/python/rules.ts`
- What differs or looks wrong: (1) A read is reported as an artifact: `pd.read_csv("data/in.csv")` and `open("data/raw.txt")` give value candidates, since the extension fallback has no write check. (2) Any call whose first string literal ends in a known extension matches, including `print("Saved to out.png")`, which gives a figure with the path `Saved to out.png`. (3) Paths built in code are missed (`Path("results") / "m.json"`, `os.path.join("results", "a.png")`, a variable); two accidental hits follow from (2): `Path("results/m.json").write_text(s)` through the `Path(...)` call and `os.path.join(OUT, "a.png")` through the inner `join`. (4) Keyword arguments never match (`df.to_csv(path_or_buf="a.csv")`), and `np.save("a.npy", x)` and every path without `png`, `svg`, `pdf`, `jpg`, `jpeg`, `json`, `csv`, `tsv` or `txt` finds nothing. (5) A Windows path in a raw string keeps its backslashes in the id (only `/` splits the name).
- What was done: ported as they are; the cases are in `packages/core/test/python/cases.ts` (68, from the spike).
- Workstream: C2

### PythonArtifactHeuristics: PSI assumptions and the parser

- Kind: difference
- Area: PRV-19, decision L17
- Kotlin: `engine/PythonArtifactHeuristics.kt`
- TypeScript: `packages/core/src/python/TreeSitterDetector.ts`, `packages/core/src/python/literal.ts`
- What differs or looks wrong: The plugin reads PyCharm's PSI. Two of its behaviours were read from the platform's code and not run (the spike lists them): `PyStringLiteralExpression.stringValue` of an f-string keeps the replacement field text, and a decorator is a `PyCallExpression`.
- What was done: The port parses with web-tree-sitter and tree-sitter-python (WebAssembly, loaded on first use), behind the `PythonArtifactDetector` interface. It keeps both assumptions: `plt.savefig(f"figures/{name}.png")` is a figure with the path `figures/{name}.png` and the id `fig_{name}`, and `@register("results/x.json")` is found. If a Kotlin test shows otherwise, only `literal.ts` and the case table change. A source above 2 MiB is not scanned. `candidateAt` takes the nearest enclosing call of a position and does not climb to an outer call when that one is no candidate.
- Workstream: C2

### The staleness benchmark always runs

- Kind: difference
- Area: XC-31, PRV-31, RUN-20
- Kotlin: `StalenessBenchmarkTest.kt` (`ACADUS_BENCH=1`)
- TypeScript: `packages/core/test/staleness/StalenessBenchmark.test.ts`
- What differs or looks wrong: The Kotlin benchmark runs only with `ACADUS_BENCH=1` and has no assertion about time.
- What was done: The port always runs (about a second) and fails when a warm pass takes more than 500 ms, a cold one more than 3 seconds, or when one pass lists a folder more than once (one walk per pass). With `ACADUS_BENCH=1` it prints the timings. On the Kotlin shape (10 producers, 20 artifacts, 20 CSV inputs matched by one glob, 5,000 files in `.venv`, version 1 fingerprints) a pass took about 28 ms warm and 32 ms cold, with 109 folders listed per pass (one walk), on the development machine (macOS, Node 24). The Kotlin figure was not measured: the plugin's test needs the IDE.
- Workstream: C2

### FIXED: summary files in the jobs folder are counted as unreadable records

- Kind: kotlin-looks-wrong
- Area: AGT-52, DSK-13, decision L1
- Kotlin: `mcp/AgentsToolset.kt` (`AgentsOps.jobs`, the `listFiles` filter on the `json` extension)
- TypeScript: `packages/core/src/agents/AgentsOps.ts`
- What differs or looks wrong: The implementation workflow writes `<job id>.summary.json` next to the job records. `acadus_agent_jobs` reads every `*.json` file as a record, so each summary is counted in `unreadable`.
- What was done: FIXED. `AgentsOps.jobs` skips names that end in `.summary.json` (the folder has no other reader in core). Tests in `test/agents/agentsOps.test.ts` and `test/implementation/callers.test.ts`. The plugin needs the same filter.
- Workstream: C4

### Import settings from PyCharm

- Kind: difference
- Area: SET-28, DSK-49, DSK-50, decision L2
- Kotlin: `settings/AcadusProjectSettings.kt`, `settings/RunnerSettings.kt` (`AcadusRunnerSettings`)
- TypeScript: `packages/extension/src/import/`
- What differs or looks wrong: The plugin keeps project settings in `.idea/acadus.xml` and `.idea/acadus-runner.xml`. The extension never reads `.idea` on its own (decision D1).
- What was done: The command `Acadus: Import Settings from PyCharm` reads only those two files, shows what it would set, and writes VS Code workspace settings and workspace state after confirmation. It adds and never overwrites (a value is skipped when VS Code already has it or the workspace sets another), never writes `.idea`, never imports secrets, and is offered once by a notification. Dropped options: `seededFromAppSettings` (settings layer live), `compileAfterPropagate` (decision L12), `texifySuggestionDismissed` (no TeXiFy suggestion). `overleafLastSyncedCommit` is imported into workspace state as well as being recoverable from the shadow clone (decision L2). The guard test for `.idea` mentions exempts this folder.
- Workstream: E1

### Notification texts and actions

- Kind: difference
- Area: XC-01 to XC-14, RWR-11
- Kotlin: `ui/AcadusNotifications.kt`
- TypeScript: `packages/extension/src/notifications/`
- What differs or looks wrong: VS Code messages have no HTML and cannot be expired. Some texts name the plugin's settings page.
- What was done: HTML is dropped (`<br>` becomes a new line, `<code>` is removed). `Settings > Tools > Acadus` becomes the setting key in the Settings editor, "the plugin" becomes "Acadus", and the Runs "tab" becomes "view". The Overleaf not-connected text reads `Connect to Overleaf first (Acadus: Connect to Overleaf).` with an added `Connect to Overleaf…` button. The Initialize result has its own message (`Created N items. Skipped M existing items.`) instead of the run summary (see the next entry). Every notification is also written to the `Acadus` log (XC-01).
- Workstream: E1

### Initialize reported "Regenerated 0 producers"

- Kind: kotlin-looks-wrong (FIXED, decision L1)
- Area: ACT-01, XC-03, XC-24
- Kotlin: `actions/InitializeAcadusProjectAction.kt` (`notifyRunSuccess(project, 0, created, 0)`)
- TypeScript: `packages/extension/src/notifications/texts.ts` (`projectInitialized`)
- What differs or looks wrong: Initialize ends with the regeneration summary, which reads "Regenerated 0 producers, N artifacts updated" for created files.
- What was done: `projectInitialized(created, skipped)` says what was created and what existed. Fix the plugin the same way.
- Workstream: E1

### Problem announcements keep the last announced set

- Kind: difference
- Area: XC-04, XC-05
- Kotlin: `engine/ProvenanceGraphService.kt` (`publishProblems`)
- TypeScript: `packages/extension/src/notifications/ProblemAnnouncer.ts`
- What differs or looks wrong: The announcement is made by the shell from the problems of a rebuild, not by the graph service.
- What was done: The memory is the set last announced, not the set last seen. A shrinking set does not announce again; an empty set resets the memory, so the same problem announced later is new again. The message still lists every current problem.
- Workstream: E1

### Documentation topics for runs and implementation

- Kind: difference
- Area: XC-27, XC-28, ACT-46
- Kotlin: `settings/AcadusWebHelpProvider.kt`
- TypeScript: `packages/extension/src/help/docs.ts`
- What differs or looks wrong: No topic maps to `running.html` or `implementation.html`, although both pages exist. The Runs tab opens `artifacts.html`.
- What was done: Topics `running` and `implementation` were added, and the Runs view opens `running.html`. The help base address is one constant.
- Workstream: E1

### The Acadus menu is a submenu of the Overview, and its sections follow the intent

- Kind: difference
- Area: ACT-36 to ACT-41
- Kotlin: `META-INF/plugin.xml` (`Acadus.Actions`)
- TypeScript: `packages/extension/src/contributes/menus.ts`
- What differs or looks wrong: Extensions cannot add to the Tools menu. In `plugin.xml` the `Overleaf` separator precedes Idea Trajectory and the Implementation submenu, which puts them under the wrong heading.
- What was done: The menu is the submenu `acadus.menu` in the `...` menu of the Overview. Idea Trajectory and Implementation form their own section (`5_ideas`) and Overleaf has the three Overleaf commands. Every command also stays in the Command Palette.
- Workstream: E1

### The Set up Acadus suggestion and the TeXiFy suggestion

- Kind: difference
- Area: XC-12, XC-13, ACT-89, ACT-90, decision L6
- Kotlin: `startup/AcadusStartupActivity.kt` (`maybePromptInit`, `maybeSuggestTexify`)
- TypeScript: `packages/extension/src/contributes/views.ts` (`VIEWS_WELCOME`)
- What differs or looks wrong: The plugin scans for `.py` and `.tex` files at project open and shows a notification. Activation is limited to `workspaceContains:.acadus/manifest.yaml` and commands, so a folder without a manifest never runs the extension.
- What was done: The Acadus view container is always contributed. Without a manifest its Provenance view shows a welcome with Initialize Research Project, the PyCharm import, the walkthrough and the documentation. No scan runs and no `doNotAskAboutInit` flag is needed (the state key exists for the commands that use it). The TeXiFy suggestion is dropped because no extra extension is needed.
- Workstream: E1

### Untrusted workspaces

- Kind: difference
- Area: L7 (executable settings)
- Kotlin: none
- TypeScript: `packages/extension/src/contributes/generate.ts`, `packages/extension/src/platform/TrustedProcessRunner.ts`
- What differs or looks wrong: The plugin has no notion of workspace trust.
- What was done: The extension declares limited support. The settings that choose programs to run are listed in `restrictedConfigurations`, and the process runner starts nothing in an untrusted workspace (a start error with code `EPERM` that says to trust the workspace).
- Workstream: E1

### State kept per folder, and file events for renames

- Kind: difference
- Area: SET-17, XC-70
- Kotlin: `settings/AcadusProjectSettings.kt`, `startup/AcadusVfsListener.kt`
- TypeScript: `packages/extension/src/platform/MementoStateStore.ts`, `packages/extension/src/platform/watchers/`
- What differs or looks wrong: VS Code's `workspaceState` is shared by every folder of a window, where the plugin's project state belongs to one project. The Kotlin listener ignores moves, so a renamed script keeps its producer fresh until the next content change.
- What was done: Workspace-scoped state is stored as `<key>@<folder uri>`. A rename arrives as a delete and a create, so both paths are reported. The listener also drops the folders `node_modules`, `.venv`, `venv`, `.git`, `.idea`, caches and `files.watcherExclude` folders, and the temporary files of atomic writes.
- Workstream: E1

### About text names the extension's repository

- Kind: difference
- Area: ACT-31, XC-30
- Kotlin: `actions/AboutAcadusAction.kt`, `ui/AboutAcadusDialog.kt`
- TypeScript: `packages/extension/src/help/docs.ts` (`aboutText`)
- What differs or looks wrong: The Kotlin text links the plugin repository and a JetBrains Slack channel.
- What was done: The links are the documentation site, the issue tracker and the repository of `JetBrains-Research/acadus-vscode`. The notice that Acadus is an internal project without a support team is kept.
- Workstream: E1

### Compile Manuscript command

- Kind: difference
- Area: MAN-50, ACT-82, decision L13
- Kotlin: `engine/latex/LaTeXPdfSyncService.kt`
- TypeScript: `packages/extension/src/contributes/commands.ts`
- What differs or looks wrong: The plugin compiles only from banners, notifications and automatic modes. MAN-50 proposes the id `acadus.compileManuscript`, actions.md and the walkthrough use `acadus.compile`.
- What was done: The command is `acadus.compile` with the title `Compile Manuscript`, in the Command Palette, the editor title of LaTeX files and the Acadus menu. Its handler belongs to E3.
- Workstream: E1

### The vscode-lm agent engine

- Kind: difference
- Area: AGT-15
- Kotlin: none (engines `claude-cli`, `codex-cli`, `openai-compatible`)
- TypeScript: `packages/extension/src/lm/`
- What differs or looks wrong: The plugin has no engine on the editor's language models.
- What was done: Engine `vscode-lm` with the capabilities `completion` and `structured_output`, registered in the engine registry of each workspace only while the editor offers a language model, and never the default. A job that needs more than completion is refused with a clear message. A JSON schema is sent as an instruction to answer in JSON only; the agent layer validates the reply. The system prompt goes as the first user message, since the language model API has no system role. Consent is VS Code's own prompt.
- Workstream: E1

> > > > > > > ws/e1-shell

### PDF inverse sync works with double-click and Cmd or Ctrl and click

- Kind: difference
- Area: MAN-64, ACT-83, decision L18
- Kotlin: `ui/latex/PdfPreviewPanel.kt` (`handleDoubleClick`)
- TypeScript: `packages/webview-ui/src/pdf/controller.ts` (`inverseAt`), `packages/webview-ui/src/pdf/model/syncMath.ts` (`isSyncModifier`)
- What differs or looks wrong: The plugin jumps to the source on a double-click only. The viewer has a text layer, where a double-click selects a word.
- What was done: A double-click and a Cmd click (macOS) or Ctrl click (other systems) both jump to the source, and both clear the text selection they made. In a PDF with SyncTeX data a word cannot be selected by double-click; drag selection and copy work as usual. The first-use hint names both gestures.
- Workstream: E3

### One PDF preview serves a PDF

- Kind: difference
- Area: MAN-53, MAN-59, ACT-81
- Kotlin: `ui/latex/AcadusLaTeXEditorWithPreview.kt`, `ui/latex/LaTeXPreviewFileEditorProvider.kt`
- TypeScript: `packages/extension/src/pdf/preview.ts` (`openPreview`)
- What differs or looks wrong: The plugin makes a preview panel for each `.tex` file, every one resolving to the root PDF. VS Code cannot hide its text editor, so the preview is a side panel.
- What was done: The command `acadus.openPdfPreview` opens one preview per PDF and reveals it when it exists, so two `.tex` files of one manuscript show the same preview at the same position. The preview opens automatically beside the first `.tex` editor of a session only when `acadus.pdf.openPreviewAutomatically` is on. The panel title is `PDF Preview`.
- Workstream: E3

### The Compile button compiles the folder of its preview

- Kind: kotlin-looks-wrong
- Area: MAN-55, ACT-82
- Kotlin: `ui/latex/PdfPreviewPanel.kt` (`StaleBanner`)
- TypeScript: `packages/extension/src/pdf/register.ts` (`acadus.compile`), `packages/webview-ui/src/pdf/controller.ts` (`compile`)
- What differs or looks wrong: The banner's Compile button picks `ProjectManager.openProjects.firstOrNull()`, which is the wrong project when several are open.
- What was done: The button runs `acadus.compile` with the PDF's path, and the command compiles the workspace folder that holds that path. Without an argument it uses the folder of the active editor, then the only open folder.
- Workstream: E3

### Page cache budget of the PDF viewer

- Kind: difference
- Area: MAN-57, XC-40, decision L18
- Kotlin: `ui/latex/PdfPreviewPanel.kt:107` (`RENDER_CACHE_BYTES`), `CHANGELOG.md`
- TypeScript: `packages/webview-ui/src/pdf/model/cache.ts`, `packages/webview-ui/src/pdf/PdfViewer.ts`
- What differs or looks wrong: The working tree caps the page cache at 128 MB and commit d4e8d2c and the changelog say 192 MB; one of them is stale. The plugin also keeps at most 12 pages and drops the cache after 30 s hidden.
- What was done: 96 MB of canvases per viewer (measured in docs/spikes/pdf-viewer.md), pages in the render window are never released, and the farthest pages go first. There is no page count limit. A hidden viewer is destroyed by VS Code (`retainContextWhenHidden` is false) and restores its page, fraction and zoom from `getState`, so no 30 s timer exists.
- Workstream: E3

### Forward SyncTeX follows the caret line for scrolling too

- Kind: kotlin-looks-wrong
- Area: MAN-63, XC-41
- Kotlin: `ui/latex/AcadusLaTeXEditorWithPreview.kt` (`scheduleSync`), `docs/manuscript.md`
- TypeScript: `packages/extension/src/pdf/ForwardSyncScheduler.ts`
- What differs or looks wrong: The documentation says the PDF follows the line at the middle of the source view while scrolling; the code uses the caret line for both triggers.
- What was done: Ported as the code behaves (decision L18). A scroll event right after a caret move is ignored, and a scroll for a line already shown at the same PDF version runs no `synctex` process. The setting `acadus.pdf.followCaret` (default on) turns following off, since following every caret move is disruptive when a PDF is read alone.
- Workstream: E3

### The PDF viewer ships no character maps and no standard font files

- Kind: difference
- Area: MAN-57, decision L18
- Kotlin: `ui/latex/PdfPreviewPanel.kt` (PDF box renders with its own font handling)
- TypeScript: `packages/webview-ui/src/pdf/model/binaryData.ts`, `packages/webview-ui/src/pdf/loader.ts`
- What differs or looks wrong: pdf.js reads `cmaps/` (1.2 MB) and `standard_fonts/` (0.8 MB) for documents that do not embed what they need. LaTeX output embeds its fonts.
- What was done: Neither folder is bundled. The binary data factory serves the wasm decoders and refuses the other two kinds, so pdf.js falls back to a system font and the viewer shows a banner that says the PDF uses fonts or character maps that are not embedded, with a button that opens the file in the system viewer. In a browser pdf.js uses system fonts for the standard 14 fonts, so in practice the banner shows for predefined CJK character maps and for Symbol and ZapfDingbats.
- Workstream: E3

### The `.pdf` editor has priority option, and two commands switch the default

- Kind: difference
- Area: MAN-60, decision L18
- Kotlin: `ui/latex/AcadusPdfFileEditorProvider.kt`
- TypeScript: `packages/extension/contributions/pdf.json`, `packages/extension/src/pdf/defaultViewer.ts`
- What differs or looks wrong: The plugin registers its viewer for every PDF unless the marketplace viewer is installed. A VS Code custom editor with priority `default` would replace the viewer a user already has.
- What was done: Priority `option`. Acadus opens PDFs itself from its own actions (`Open PDF` in the compile notification, `Open in Acadus PDF Viewer` in the Explorer and the editor tab menu). `Acadus: Use Acadus PDF Viewer for PDF Files` sets `workbench.editorAssociations` for `*.pdf` in the user settings after a confirmation, and `Acadus: Use VS Code's Default for PDF Files` removes it. A setting that steps aside for LaTeX Workshop's viewer is not needed, since nothing is replaced unless the user asks.
- Workstream: E3

### The last view of each PDF is kept in workspace state

- Kind: difference
- Area: MAN-59
- Kotlin: `engine/latex/LaTeXPdfViewStateService.kt`
- TypeScript: `packages/extension/src/pdf/ViewStateStore.ts`
- What differs or looks wrong: The plugin keeps the last page and offset in memory only, so a restart opens page 1 again.
- What was done: The viewer saves page, fraction of the page and zoom for each PDF (100 PDFs at most, the least recently used go first) in `workspaceState` a moment after the last scroll, and mirrors the page and offset into core's `LaTeXPdfViewStateService`. A new preview and a restarted window open there. The webview's own `getState` wins for a viewer that was hidden and shown again.
- Workstream: E3

### Forward SyncTeX band uses the width of the box

- Kind: difference
- Area: MAN-63
- Kotlin: `engine/latex/SyncTeXService.kt` (`parseViewOutput`)
- TypeScript: `packages/extension/src/pdf/CoreLatexBackend.ts`, `packages/webview-ui/src/pdf/model/syncMath.ts`
- What differs or looks wrong: The plugin's `parseViewOutput` ignores the `W:` line of `synctex view`, so its band spans the page width.
- What was done: C3's `SyncTeXService.forward` returns `width` (the `W:` box) when synctex prints one. The viewer limits the band to that box, which matters in a two-column paper, and uses the full line width when `width` is absent.
- Workstream: E3

### The review editor chooses per change and does not edit the current text

- Kind: difference
- Area: ACT-101, RWR-20, OVL-16, REF-31, SUP-26
- Kotlin: `ui/PartialAcceptDiffPanel.kt`, `ui/PartialAcceptDiffDialog.kt`
- TypeScript: `packages/extension/src/review/`, `packages/webview-ui/src/review/`
- What differs or looks wrong: The plugin shows the current text as an editable side of the IDE diff viewer next to the incoming text and the user pulls hunks across with transfer arrows. The result is the edited text, so the user can also type into it.
- What was done: The review is a webview with side by side and inline modes. Each hunk has Accept and Reject, there are Accept All and Reject All per file and overall, and the result is the current text with the accepted hunks of the incoming text applied (`ReviewResult`, decision L11). Typing into the current text is not possible in the review; the user edits the file afterwards. VS Code's diff editor has no per-hunk accept in its stable API, which is why the review is a webview.
- Workstream: E5

### Review texts without the plugin's dashes

- Kind: difference
- Area: OVL-16, SUP-22, SUP-26
- Kotlin: `ui/PartialAcceptDiffPanel.kt` (instruction line), `actions/MigrateTemplateAction.kt` (uncommitted changes warning), `ui/TemplateMigrationReviewDialog.kt` (compile status)
- TypeScript: `packages/webview-ui/src/review/ReviewApp.tsx`, `packages/extension/src/forms/templateFlow.ts`, `packages/extension/src/forms/migrationText.ts`
- What differs or looks wrong: The plugin texts use a dash in the review instruction ("transfer arrows ... [dash] nothing outside ..."), in the warning ("overwrites the real files [dash] commit your work first") and in the compile warning ("did NOT compile cleanly [dash] review before applying").
- What was done: The review line reads "Accept the changes you want. Changes you do not accept are left as they are." (the transfer arrows do not exist here). The other two texts use a full stop instead of the dash. The wording is otherwise the plugin's.
- Workstream: E5

### Closing the review tab discards

- Kind: difference
- Area: ACT-101, OVL-16
- Kotlin: `ui/PartialAcceptDiffDialog.kt` (`DialogWrapper` cancel)
- TypeScript: `packages/extension/src/review/ReviewPanel.ts`
- What differs or looks wrong: Closing the plugin's dialog with the window button or Escape is Cancel, which is Discard.
- What was done: Closing the tab, the title bar Discard button and the Discard button all resolve `Prompts.review` with `undefined`. The review is one tab per request, so several reviews can be open; the title bar buttons act on the one in front.
- Workstream: E5

### Files the review cannot show are left alone

- Kind: difference
- Area: ACT-101
- Kotlin: `ui/PartialAcceptDiffPanel.kt`
- TypeScript: `packages/extension/src/review/session.ts` (`classify`)
- What differs or looks wrong: The plugin passes every file to the IDE text diff, which has no notion of a binary file in its own code.
- What was done: A file with a NUL character on either side is shown as not reviewable and keeps its current state (an added binary file is not added, a removed one is not removed). The result for such a file never changes its content. Added and removed text files get the plugin's checkbox (`Add this file`, `Delete this file`), off by default.
- Workstream: E5

### Line diff details of the review

- Kind: difference
- Area: RWR-20
- Kotlin: `ui/PartialAcceptDiffPanel.kt` (IntelliJ `ComparisonManager`)
- TypeScript: `packages/extension/src/review/hunks.ts`
- What differs or looks wrong: IntelliJ compares lines without their terminators and aligns changes with its own heuristics.
- What was done: The review splits text into lines that keep their terminator (`\n`, `\r\n`, `\r`) and compares them whole, so a line that differs only in its ending is a change (shown as `Line endings only`) and a missing final newline is a change of the last line. Any selection of hunks joins back without losing or doubling a terminator. The diff is Myers' algorithm with the common start and end trimmed; above an edit distance of 1800 the differing middle is one hunk, flagged in the file header. Alignment of ambiguous changes can differ from IntelliJ's.
- Workstream: E5

### Initialize form preview follows the manuscript root

- Kind: difference
- Area: SUP-02
- Kotlin: `ui/InitializeProjectDialog.kt` (`updatePreview` is not called for the root field)
- TypeScript: `packages/webview-ui/src/forms/InitializeForm.tsx`
- What differs or looks wrong: The plugin refreshes its preview on every template and checkbox change but not when the manuscript root text changes, so after editing the root the preview lists the old folder until another option changes.
- What was done: The form refreshes the preview (after 120 ms) when the root changes too. The classification of paths into "Will create", "Will add a section to" and "Already there, left as it is" is the plugin's (`packages/extension/src/forms/preview.ts`). Connect to Overleaf still does not change the preview, since it adds no files.
- Workstream: E5

### Register Producer and Declare Artifact offer a kind list

- Kind: difference
- Area: PRV-17
- Kotlin: `ui/RegisterProducerDialog.kt` (kind cell), `ui/DeclareArtifactDialog.kt`
- TypeScript: `packages/webview-ui/src/forms/RegisterProducerForm.tsx`, `packages/extension/src/forms/values.ts` (`artifactKind`)
- What differs or looks wrong: The plugin's table cell is free text where `figure` means a figure and anything else a value.
- What was done: The form offers the two kinds in a list. The host still reads a kind the plugin way (`figure` in any case is a figure, anything else a value), so a message from elsewhere gets the same result. Fields are trimmed and a blank selector or format is left out, as in the plugin. The plugin's dialogs have no validation, so the forms have none either.
- Workstream: E5

### Zotero search is a quick pick

- Kind: difference
- Area: ACT-10
- Kotlin: `ui/ZoteroSearchDialog.kt` (wraps the references panel)
- TypeScript: `packages/extension/src/forms/quickPicks.ts` (`searchZotero`)
- What differs or looks wrong: The plugin opens its references panel in a dialog.
- What was done: The Zotero view (E4) is the list. `searchZotero` is the alternative named in the plan: a quick pick that queries as you type (300 ms after the last key, stale answers dropped) and returns the picked items, which the caller adds to the bibliography. It is wired to `acadus.searchZoteroLibrary` (the plugin's Search Zotero Library, which opens a search dialog); the search box of E4's Zotero view stays as it is.
- Workstream: E5

### Explain Freshness can regenerate

- Kind: difference
- Area: PRV-33, decision L2
- Kotlin: `ui/ExplainFreshnessDialog.kt` (only an OK button)
- TypeScript: `packages/webview-ui/src/forms/ExplainFreshnessForm.tsx`
- What differs or looks wrong: The plugin's dialog has only OK.
- What was done: The view has Refresh (it builds the report again) and, when C2's report says `offerRegenerate` (a version 1 fingerprint that does not match, or a version this build cannot check), Regenerate, which runs `acadus.regenerateElement` for the producer and refreshes. The text and the table are the report of C2's `explainFreshness`.
- Workstream: E5

### Change Paper Template asks before overwriting with the cancel button first

- Kind: difference
- Area: SUP-22
- Kotlin: `actions/MigrateTemplateAction.kt` (`showYesNoDialog`)
- TypeScript: `packages/extension/src/forms/templateFlow.ts`
- What differs or looks wrong: The uncommitted-changes warning is a Yes/No dialog.
- What was done: The warning is a modal at level `danger`, so Cancel is the default button and Enter does not proceed. The buttons are `Proceed Anyway` and `Cancel`; the count is in the text. The template pick is a quick pick with a description per template.
- Workstream: E5

### A manifest write that fails for another reason than an unreadable manifest propagates

- Kind: kotlin-looks-wrong
- Area: PRV-17, A1
- Kotlin: `actions/RegisterProducerAction.kt`, `intention/DeclareArtifactIntention.kt`
- TypeScript: `packages/extension/src/forms/producerFlows.ts`
- What differs or looks wrong: Only `ManifestUnreadableException` is caught; any other exception (a file system error while writing) escapes the action and the user gets no message from Acadus.
- What was done: Ported as it is: only `ManifestUnreadableError` becomes the message "Producer not registered" or "Artifact not declared"; other errors propagate to the command registry, which reports a failing command.
- Workstream: E5

### Compile results reach the Problems panel and the notification through one hook

- Kind: difference
- Area: MAN-47, MAN-50, decision L13
- Kotlin: `engine/latex/LaTeXPdfSyncService.kt` (`notifySuccess`, `notifyFailure`)
- TypeScript: `packages/extension/src/latex/CompileHub.ts`, `packages/extension/src/latex/CompileReporter.ts`, `packages/extension/src/latex/handlers.ts`
- What differs or looks wrong: The `compileFinished` event does not carry the diagnostics, and the plugin has no compile command.
- What was done: The extension wraps `LaTeXCompilationService.compileFile` when a workspace builds it, so the result of every compile (command, PDF sync, agent tool) reaches one reporter. It writes the errors and warnings with a line into the `Acadus LaTeX` diagnostic collection (replacing the earlier ones of that folder) and shows the result notification on `compileFinished`: success, a PDF with errors (warning), or a failure with `Show log`. At most one compile notification is open at a time; a result that arrives while one is unanswered goes to the log only. `Acadus: Compile Manuscript` runs `LaTeXPdfSyncService.compile` under a cancellable progress notification.
- Workstream: E1

### Regenerate flows: empty runs, the Overview link and rewrite approval

- Kind: difference
- Area: ACT-04, ACT-05, ACT-06, RWR-17
- Kotlin: `actions/RegenerateAllStaleAction.kt`, `actions/PropagateFromOutputsAction.kt`, `ui/RewriteApprovalFlow.kt`
- TypeScript: `packages/extension/src/run/`
- What differs or looks wrong: (1) Regenerate All Stale with nothing stale ends with no message. (2) Propagate from Current Outputs reads the producer from the caret line and does nothing without an editor, so the Overview link does nothing (kotlin-looks-wrong). (3) The approval dialog lets the user edit the proposed passage.
- What was done: (1) The command says `Nothing is stale.` (2) Without a producer argument and without a binding on the caret line, a quick pick asks for the producer. (3) Each rewrite is shown with `Prompts.approveDiff` (approve or reject, no editing) until the review editor of E5 replaces it. Failures and the summary follow the Kotlin flow; the `acadus-exp` target picker is not offered yet (it needs workstream C5).
- Workstream: E1

### A push blocked by conflicts is reported, not looped

- Kind: difference
- Area: OVL-15, OVL-11
- Kotlin: `actions/PushToOverleafAction.kt`
- TypeScript: `packages/extension/src/overleaf/handlers.ts`
- What differs or looks wrong: The Kotlin action reviews the conflicts and pushes again, up to 5 rounds.
- What was done: A push that finds conflicts sends nothing. The notification shows C7's `overleafPushBlockedMessage` with the action `Pull from Overleaf`, which runs the Pull command and its review. `OVERLEAF_RESOLVE_COMMAND` in core was changed from `Acadus: Sync Overleaf Now` to `Acadus: Pull from Overleaf`, the title the palette shows (a test compares them).
- Workstream: E1

### The `.tex` file list leaves out what the editor hides

- Kind: difference
- Area: MAN-17 (file discovery), decision L13
- Kotlin: `engine/latex/TexFiles.kt`
- TypeScript: `packages/extension/src/latex/glob.ts`, `packages/extension/src/latex/texExclusions.ts`
- What differs or looks wrong: The plugin skips the IDE's excluded content folders. VS Code has `files.exclude` and `search.exclude`.
- What was done: `TexFiles.setExclusion` receives a predicate built from the enabled patterns of both settings (a small glob matcher for `**`, `*`, `?`, classes and alternatives; conditional entries count as off) and is rebuilt when either setting changes.
- Workstream: E1

### Runner messages name the VS Code setting

- Kind: difference
- Area: RUN-01, RUN-04, XC-09
- Kotlin: `adapters/exp/AcadusExpRunner.kt:101` (`MISSING_MESSAGE`), `adapters/ExecutionService.kt:68` and `:74` (the two built-in refusals), `adapters/exp/AcadusExpInstaller.kt` and `ui/AcadusNotifications.kt:212` (`notifyAcadusExpInstalled`)
- TypeScript: `packages/core/src/exp/AcadusExpRunner.ts` (`MISSING_MESSAGE`), `packages/core/src/exec/BuiltInRunner.ts`, `packages/core/src/exp/AcadusExpInstaller.ts`
- What differs or looks wrong: The Kotlin texts end with "Settings > Tools > Acadus", which does not exist in VS Code.
- What was done: The missing-executable text ends "choose the built-in runner in the Acadus settings (acadus.runner.kind)." and the two refusals end "Select acadus-exp as the runner in the Acadus settings (acadus.runner.kind).", the same hint as the implementation smoke runner. The install notification names `acadus.runner.acadusExpExecutable`. Everything else, including the failure codes `acadus-exp-missing` and `not-supported`, is as in Kotlin. The "No project base path" refusal is not ported: a workspace always has a root.
- Workstream: C5

### A process that a signal ends is recorded with 128 plus the signal number

- Kind: difference
- Area: RUN-09, RUN-06
- Kotlin: `adapters/ExecutionService.kt:121` (`output.exitCode`), `:301`
- TypeScript: `packages/core/src/exec/exitCode.ts`, `packages/core/src/exec/ProcessLauncher.ts`
- What differs or looks wrong: A built-in run that times out or is cancelled is killed, and the JVM reports exit code 143 (128 plus SIGTERM) or 137 for it. Node reports no exit code and a signal name. `ProcessResult.exitCode` is `null` in that case, and a run record's `exit_code` and `ExecutionResult.exitCode` are numbers.
- What was done: The recorded exit code is 128 plus the signal number (143 for SIGTERM, 137 for SIGKILL), as on the JVM and in a POSIX shell, so a timed-out run reads the same in both IDEs. A process that never started has no exit code in its record (state `failed`, as in Kotlin) and `ExecutionResult.exitCode` 1. The same rule gives acadus-exp commands an exit code for `failureMessage` ("acadus-exp exited with code 137"). On Windows the process tree is ended with `taskkill /T /F`, which gives exit code 1 and no signal; that path is not covered by tests on Linux and macOS.
- Workstream: C5

### The built-in runner starts its command with its own launcher

- Kind: difference
- Area: RUN-06, XC-43
- Kotlin: `adapters/ExecutionService.kt:117-123` (`redirectOutput`, `redirectError`, `CapturingProcessHandler`)
- TypeScript: `packages/core/src/exec/ProcessLauncher.ts`
- What differs or looks wrong: The run record hashes the exact bytes the command wrote, so the plugin redirects the process's streams straight into `<run id>.out` and `<run id>.err`. `ProcessRunner` captures text (decoded as UTF-8 with invalid bytes replaced, and cut at 8 MiB), so it cannot give those bytes, and `ProcessSpec` has no way to redirect to a file.
- What was done: `exec/ProcessLauncher.ts` is a seam (`ProcessLauncher`) with a default on `node:child_process` that hands file descriptors to the child, in its own process group on POSIX, with the timeout, the cancellation token and the kill grace of `ProcessRunner`. The environment is the platform environment plus the producer's variables. Standard input is closed. A contract change that folds this into `ProcessSpec` (`stdoutFile`, `stderrFile`) would remove the seam; the lead decides.
- Workstream: C5

### A declared interpreter that is a relative path is the project's

- Kind: difference
- Area: RUN-05
- Kotlin: `adapters/ExecutionService.kt:77` (`File(it).exists()`)
- TypeScript: `packages/core/src/exec/BuiltInRunner.ts`
- What differs or looks wrong: Kotlin checks a producer's `interpreter` path with `File(path).exists()`, which resolves a relative path against the IDE's working directory, a folder with no meaning for the project.
- What was done: A relative `interpreter` is resolved against the project root, checked there, and run from there (the record's `command` holds the resolved path). An absolute path is used as it is. A configured interpreter that does not exist is skipped before the PATH probe, as in Kotlin.
- Workstream: C5

### acadus-exp detection also looks where Windows puts it

- Kind: difference
- Area: RUN-22, DSK-46
- Kotlin: `adapters/exp/AcadusExpCli.kt:41-55` (`detect`, `resolveConfigured`)
- TypeScript: `packages/core/src/exp/AcadusExpCli.ts`
- What differs or looks wrong: The Kotlin code looks in `bin/` of a virtual environment only, and takes a configured path with a separator from the IDE's working directory.
- What was done: Order and sources are unchanged (`configured`, `PATH`, `uv tool`, `project venv`). On Windows the project's `.venv` and `venv` are also searched in `Scripts`, `PATHEXT` extensions apply, and a configured path with a backslash is a path. `~/.local/bin` is where `uv tool install` puts programs on every platform. A relative configured path is taken from the project root. `uv` is found the same way (`PATH`, `~/.local/bin`, `~/.cargo/bin`). C8's executable lookup for the acadus-exp MCP server uses `findExecutable` with extra folders, which differs in two ways (it also searches the extra folders for a configured bare name and does not look in `venv/bin`); it should call `AcadusExpKey.resolve()`.
- Workstream: C5

### A closing window leaves followed runs and experiments going

- Kind: difference
- Area: RUN-28, RUN-32, IDX-10
- Kotlin: `adapters/exp/RunWatcher.kt:77-82`, `adapters/exp/ExperimentService.kt:178`
- TypeScript: `packages/core/src/exp/RunWatcher.ts` (`mayCancel`), `packages/core/src/exp/RunMonitorService.ts`, `packages/core/src/exp/ExperimentService.ts` (`followToEnd`)
- What differs or looks wrong: The experiment follow already skips `experiment cancel` when the project is closing. The run watcher sends `cancel` whenever its indicator is cancelled, and IntelliJ cancels the tasks of a closing project, so closing the IDE during a regenerate cancelled a detached run that is meant to outlive the IDE.
- What was done: When the workspace is disposed (the window closes or the extension deactivates) a watch ends without sending `cancel` and leaves the run as it is; the next activation follows it again. A cancel the person asks for, from the progress notification, is sent once as before.
- Workstream: C5

### Run and experiment waits are driven by the clock and woken by a cancel

- Kind: difference
- Area: RUN-26, XC-45, IDX-10
- Kotlin: `adapters/exp/RunWatcher.kt:158-166` (`sleep`), `adapters/exp/ExperimentService.kt:182`
- TypeScript: `packages/core/src/exp/RunWatcher.ts`, `packages/core/src/exp/ExperimentService.ts`
- What differs or looks wrong: Kotlin sleeps in steps of 100 ms and tests the indicator between steps, and `RunWatcher.defaultPolicy` is a global that tests overwrite.
- What was done: `Clock.sleep(delay, token)` ends at once when the token is cancelled, and the loop then sends the one `cancel`; after it was sent the waits run to their end. The delays are the same (500 ms, factor 1.6, cap 5 s; 30 s while a host cannot be reached; 30 failed polls; 90 s of grace after a cancel). The policy is a service (`PollPolicyKey`) that `createExpRegistration({ pollPolicy })` sets, so no global is mutated, and tests drive it over virtual time with `ManualClock`.
- Workstream: C5

### Parameter values in experiment tables print through JavaScript

- Kind: difference
- Area: IDX-07
- Kotlin: `adapters/exp/ExperimentModels.kt:331` (`ExperimentFormat.params`), `JsonPrimitive.contentOrNull`
- TypeScript: `packages/core/src/exp/ExperimentFormat.ts` (`params`), `packages/core/src/exp/jsonAccess.ts`
- What differs or looks wrong: kotlinx keeps the text of a number (`1e-05`), so the Experiments view shows `lr=1e-05` for a parameter acadus-exp wrote that way. `JSON.parse` has lost the text, and a number prints as `0.00001`. The same applies to a number read as text by `getString`.
- What was done: Numbers print through `String(number)`. Only the text shown in the view and in tool results is affected: the pinned-run file keeps the parameters as acadus-exp wrote them (it is read with the lossless reader), and `ExperimentFormat.number` follows Java's `BigDecimal` rules exactly (decision L9).
- Workstream: C5

### Installing acadus-exp asks first and merges the output lines in arrival order

- Kind: difference
- Area: XC-09, RUN-29
- Kotlin: `adapters/exp/AcadusExpInstaller.kt:30-49`, `ui/AcadusNotifications.kt:185`
- TypeScript: `packages/core/src/exp/AcadusExpInstaller.ts`
- What differs or looks wrong: Kotlin installs when the person clicks "Install acadus-exp", with no further question, and merges standard error into standard output with `withRedirectErrorStream`. `ProcessRunner` has no merged stream.
- What was done: `install()` asks through `Prompts.confirm` (level `danger`: it runs a command that fetches code from GitHub) unless the caller passes `confirm: false`. Output lines from both streams, trimmed and without blank lines, are joined in the order the callbacks saw them, so the order of lines across the two streams is the order in which they arrived. The messages, the eight-line tail and the "Copy command" action are as in Kotlin; the shell writes the clipboard through the `copyCommand` option.
- Workstream: C5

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

### Knowledge base tab: a webview page with a frame, and two additions to the proxy's bridge

- Kind: difference
- Area: KB-34, KB-35, KB-36, ACT-79, ACT-80
- Kotlin: `ui/kb/KnowledgeBaseEditor.kt`
- TypeScript: `packages/extension/src/kb/KnowledgeBaseTabs.ts`, `packages/extension/src/kb/KbTabController.ts`, `packages/webview-ui/src/kbtab/`, `packages/core/src/kb/KbProxy.ts` (bridge script, `allowHost`)
- What differs or looks wrong: The plugin embeds a browser (JCEF) and adds the token header to its requests, intercepts navigation and popups, and reads the page's address for the Plan from idea and Trajectory buttons. A webview cannot do any of that for a page it frames.
- What was done: The tab is a webview panel with a toolbar page of the kit and a frame that loads the page from the reverse proxy of core (decision L8, `asExternalUri` of the proxy's address, `frame-src` in the page's policy names exactly that origin). The page tells the frame the theme and the route by `postMessage` (no reload). Two additions to the proxy's bridge script, which runs in the framed page: it reports its location (`#/...`) on load and on each hash change, so the toolbar knows the idea on screen (parity item KB-36), and it hands clicks on links and `window.open` calls that leave its origin to the parent (`acadus-open-external`), which opens them in the system browser and keeps the tab where it is (KB-35). `KbReverseProxy.allowHost` accepts the host name of a forwarded address after the proxy has started, since a forwarded address can contain the port. These three edits are in core (workstream C6's folder) and are covered by `packages/core/test/kb/KbProxyBridge.test.ts`. The frame is sandboxed without `allow-popups` and `allow-top-navigation`. The panel keeps its page while hidden (`retainContextWhenHidden`), since the page is a live application with running jobs; it has no serializer, so it is not restored after a reload. A start failure shows a screen with the buttons that fit the reason (Retry, Copy Install Command and Open Settings when acadus-kb is missing, Sign In when the server rejects the token).
- Workstream: E6

### Set Up Literature Knowledge Base asks with a quick pick

- Kind: difference
- Area: KB-25
- Kotlin: `actions/kb/KnowledgeBaseActions.kt:103` (`SetUpKnowledgeBaseAction`)
- TypeScript: `packages/extension/src/kb/flows.ts` (`setUpKnowledgeBase`)
- What differs or looks wrong: The plugin shows one dialog with the explanation and three buttons (Create in ..., Link Existing..., Cancel). `Prompts` has a two-button `confirm` and no three-button message.
- What was done: A quick pick with two rows, "Create in <path>" and "Link Existing...", whose title carries the explanation. Dismissing it is Cancel. The texts of the other prompts and notices are the plugin's. The no-subscription message of Open Subscribed Knowledge Base names the command Update Knowledge Base Subscriptions in place of the plugin's "Settings > Tools > Acadus" path.
- Workstream: E6

### Server sign-in checks the token before it keeps it

- Kind: difference
- Area: ACT-108, KB-19
- Kotlin: `settings/AcadusConfigurable.kt` (`testKbServer`, `signOutOfKbServer`, `updateKbSubscriptions`), `settings/KbServerCredentials.kt`
- TypeScript: `packages/extension/src/kb/accounts.ts`
- What differs or looks wrong: The settings page keeps the typed token in the form and stores it when the settings are applied, and Test connection is a separate button. VS Code has no such form.
- What was done: Sign In to Knowledge Base Server asks for the address and the token, checks the token with `/api/me`, and stores it in SecretStorage only when the server accepts it. A rejected, unreachable or malformed answer stores nothing and reports the server's own message, which never contains the token. The report is the plugin's text (`Signed in as <email>; N knowledge base(s) readable.`). Sign Out and Update Knowledge Base Subscriptions follow the plugin (confirmation, token and list entry removed, subscriptions kept; subscribe the checked ones and unsubscribe the unchecked ones that were subscribed).
- Workstream: E6

### Plan and record banners are CodeLenses that read the editor

- Kind: difference
- Area: IMP-22, IMP-23, XC-25
- Kotlin: `ui/implementation/PlanEditorNotification.kt`, `ui/implementation/ImplementationRecordNotification.kt`
- TypeScript: `packages/extension/src/implementation/lensModel.ts`, `packages/extension/src/implementation/codeLens.ts`
- What differs or looks wrong: IntelliJ shows an editor banner with links. VS Code has no banner API.
- What was done: CodeLenses on line 1 with the banner's texts: the sentence as the first lens, without a command, then one lens per action. The lenses are computed from the text of the editor, so a status edited in the front matter changes them as it is typed, where the plugin reads the file from disk when it opens. Changes on disk refresh them (debounced by 150 ms). Approve Plan saves the plan file first when the editor holds unsaved edits, so the approval reads what the person sees.
- Workstream: E6

### Offering "Mark plan implemented" repeats until the branch is merged (FIXED)

- Kind: kotlin-looks-wrong
- Area: IMP-21, XC-52
- Kotlin: `ui/implementation/ImplementationFlows.kt:193` (`offerMerged`)
- TypeScript: `packages/extension/src/implementation/flows.ts` (`MergedOffer`)
- What differs or looks wrong: `offerMerged` adds a plan to its once-per-session set (`offered.add(plan.id)`) before it asks `isMerged`. A plan that is not merged at the first repository change is therefore never offered again in that session, so the notification never appears for the common case of merging after the first commit or checkout.
- What was done: FIXED. A plan joins the set when its offer is made, so it is checked again at every later change until it is merged and offered once. A check that fails counts as not merged and is repeated. Checks that arrive while one runs are merged into one more run. Tests: `FIXED: a plan that was not merged at the first check is offered once it is merged`.
- Workstream: E6

### Review Implementation and the commit range diff open in the read-only review editor

- Kind: difference
- Area: IMP-19, IDX-31, ACT-23
- Kotlin: `ui/implementation/ReviewDiff.kt`, `ui/implementation/ImplementationFlows.kt` (`review`)
- TypeScript: `packages/extension/src/implementation/branchDiff.ts`
- What differs or looks wrong: The plugin opens one IDE diff per changed file with the titles "Base <8>" and "Branch <8>".
- What was done: One review editor in read-only mode (decision L11, `ReviewService.review(request, { readOnly: true })`) with one entry per changed file, the base content on the current side and the branch content on the incoming side (`null` for a file that is added or deleted). The record files under `.acadus/implementations/` are left out as before, and the summary names the first 8 characters of both commits. Nothing is applied from it.
- Workstream: E6

### Trajectory targets that reach other views use their commands

- Kind: difference
- Area: IDX-31, ACT-77
- Kotlin: `ui/TrajectoryTab.kt` (`TrajectoryNavigator`)
- TypeScript: `packages/extension/src/kb/runtime.ts` (`trajectoryEnvironment`), `packages/extension/src/kb/trajectory/flows.ts`
- What differs or looks wrong: The plugin selects the experiment in its Experiments tab and opens a run's logs from the Runs tab.
- What was done: An experiment target runs `acadus.experiments.reveal`, which shows the Experiments view and selects the experiment in it (the controller sends the choice with its next state, so a view that was never open selects it when it loads). When the view cannot show the experiment (the built-in runner, an experiment acadus-exp does not list, a build without the view), the target opens `.acadus/experiments/<id>.yaml` instead, and the warning `Experiment <id> is not in the Experiments tab (it needs the acadus-exp runner).` appears only when there is no such file either. A run target runs `acadus.openRunLogs` and says `Run <id> has no log files.` when it answers `false` or has no handler. The context menu of a row with several targets is the `webview/context` entry of `acadus.trajectory.openTarget` with a quick pick. Times of the table are written in the time zone of the webview, the person's own, in the form `yyyy-MM-dd HH:mm`.
- Workstream: E6

### Discuss Result has a command

- Kind: difference
- Area: IDX-35, ACT-95
- Kotlin: `ui/DiscussResultFlow.kt` (reached from the Result recorded notification and the `acadus_discuss_result` tool)
- TypeScript: `packages/extension/src/kb/handlers.ts` (`acadus.discussResult`), `packages/extension/src/kb/discuss.ts`, `packages/extension/contributions/kb.json`
- What differs or looks wrong: The plugin has no menu entry for the flow.
- What was done: The flow of core (`discussResult`, `offerDiscussResult`) is unchanged. The command `acadus.discussResult` with `{ resultId, outcome?, statement?, tests?, message? }` runs it for any caller (Record Result, an agent tool): with `message` the person is first told and offered Discuss this result, without it the session starts at once. The palette entry asks for a result id. Nothing is sent to a model without the confirmation of the flow, which names the estimated cost.
- Workstream: E6

### The web server's token starts with a dash one time in 64 (FIXED)

- Kind: kotlin-looks-wrong
- Area: KB-23
- Kotlin: `adapters/kb/KbWebServerRegistry.kt` (arguments of `acadus-kb serve web`)
- TypeScript: `packages/core/src/kb/KbWebServerRegistry.ts`
- What differs or looks wrong: The token is 24 random bytes in URL-safe Base64, so its first character is `-` in one case of 64. It is passed as a separate argument (`--token <token>`), and acadus-kb's argument parser then reads it as an option and stops with "argument --token: expected one argument". The knowledge base tab did not start for that session, and started on the next try.
- What was done: FIXED. The token goes in one argument, `--token=<token>`. The test of the registry pins the argument list. The fix is in core (workstream C6's folder), found by the screenshot harness of the knowledge base tab.
- Workstream: E6

### Provenance and Issues open on a single click

- Kind: difference
- Area: ACT-49, PRV-34, PRV-35
- Kotlin: `ui/AcadusToolWindowFactory.kt` (`ProvenancePanel`, `IssuesPanel`: double click)
- TypeScript: `packages/extension/src/views/provenance/ProvenanceTree.ts`, `packages/extension/src/views/issues/IssuesTree.ts`
- What differs or looks wrong: The plugin opens a node on a double click. VS Code trees open an item on a single click, and a click that selects a row also runs its command.
- What was done: The tree items carry a command (`acadus.provenance.openNode`, `acadus.issues.openIssue`) that opens what the plugin's double click opened. The Runs and Experiments tables keep Enter and double click, since they are tables inside a page.
- Workstream: E4

### The one-time hints are a view message and a banner

- Kind: difference
- Area: XC-26
- Kotlin: `ui/AcadusToolWindowFactory.kt` (`GotItTooltip`, ids `acadus.gotit.stale` and `acadus.gotit.failedrun`)
- TypeScript: `packages/extension/src/views/index.ts`, `packages/extension/src/views/Hints.ts`, `packages/extension/src/views/runs/RunsController.ts`
- What differs or looks wrong: VS Code has no tooltip that points at a view.
- What was done: The stale hint is the message line of the Issues tree view (text adapted from "double-click" to "click"). The failed-run hint is a dismissible banner above the Runs table. Each shows once per install, recorded in the extension's global state under the Kotlin ids.
- Workstream: E4

### Run and experiment views refresh from events and file watchers, not a 4 second timer

- Kind: difference
- Area: XC-44, RUN-48, IDX-05, PRV-37
- Kotlin: `ui/AcadusToolWindowFactory.kt` (`RunsPanel`, the 4 s `Timer`), `ui/ExperimentsPanel.kt`
- TypeScript: `packages/extension/src/views/runs/RunsController.ts`, `packages/extension/src/views/experiments/ExperimentsController.ts`, `packages/extension/src/views/ProjectModel.ts`
- What differs or looks wrong: The plugin re-reads the records every 4 seconds while a run is active. The brief for the port forbids polling in views.
- What was done: The views listen to `runsChanged`, `runStarted`, `runProgress`, `runFinished`, `experimentsChanged` and `propagationCompleted`, and to a file watcher on `.acadus/runs/*.json` and `.acadus/experiments/**` for changes made by acadus-exp itself. Bursts are collected for 150 ms. A view that is hidden pushes nothing and updates when it is shown. The Overview, Provenance and Issues views share one recomputation per burst (`ProjectModel`).
- Workstream: E4

### Context menus of the webview views are `webview/context` menus

- Kind: difference
- Area: RUN-50, IDX-04, REF-26, REF-30
- Kotlin: `ui/AcadusToolWindowFactory.kt`, `ui/ExperimentsPanel.kt`, `ui/ZoteroReferencesPanel.kt` (popup menus)
- TypeScript: `packages/extension/contributions/views.json`, `packages/webview-ui/src/kit/components/Table.tsx`
- What differs or looks wrong: `view/item/context` menus exist only for tree views. A menu entry has one static title, so "Add to Bibliography" does not become "Add N to Bibliography".
- What was done: Rows carry `data-vscode-context`, and the entries are `webview/context` menus whose `when` clauses read those keys (`runActive`, `experimentCanCancel`, `zoteroMissingCount`). The command receives the context object, which the commands read with `producerIdFrom`, `runIdFrom` and `experimentIdFrom`. The Experiments toolbar is inside the page, since a view title button cannot carry the selected experiment. E1's tree-style menu entries for these three views and its `viewsWelcome` entry for Experiments (webview views show no welcome content) were removed from `src/contributes/`; the page shows the note itself.
- Workstream: E4

### The Issues view is a tree view

- Kind: difference
- Area: PRV-35, ACT-54
- Kotlin: `ui/AcadusToolWindowFactory.kt` (`IssuesPanel`, a list)
- TypeScript: `packages/extension/src/contributes/views.ts`, `packages/extension/src/views/issues/IssuesTree.ts`
- What differs or looks wrong: E1 declared the view as a webview. A tree gives the view badge, native keyboard and context menus, and one list for the rows.
- What was done: `acadus.issues` is a tree view with the plugin's rows in the plugin's order and the badge `TreeView.badge`. The context menu entries apply to `issue.stale` rows only. The Problems panel entries of PRV-35 are not published by the view: E1 publishes manifest and graph problems at their lines and E2 the stale and unknown bindings.
- Workstream: E4

### Artifacts in the Provenance tree show their freshness as the icon

- Kind: difference
- Area: PRV-34
- Kotlin: `ui/AcadusToolWindowFactory.kt` (`ProvenancePanel`: kind icon, reason in red text)
- TypeScript: `packages/extension/src/views/provenance/ProvenanceTree.ts`, `packages/webview-ui/src/protocol/freshness.ts`
- What differs or looks wrong: The plugin shows an image or value icon and writes the reason in red. A tree item description has no colour.
- What was done: The icon is the freshness state (a codicon in a theme colour: passed, warning, failed, info, skipped) and the description keeps `kind, path` and the lower-case reason. Producers and inputs use the file icon of the editor's icon theme.
- Workstream: E4

### A multi-root window shows the project of the active editor

- Kind: difference
- Area: XC-57, XC-37
- Kotlin: none (an IDE window has one project)
- TypeScript: `packages/extension/src/views/ActiveProject.ts`, `packages/extension/src/views/ProjectHub.ts`
- What differs or looks wrong: The sidebar has one set of views, and a window can hold several Acadus projects.
- What was done: The views show the project that contains the file in focus and keep the last one while focus is elsewhere. The Provenance view names the project in its description when there are several.
- Workstream: E4

### The Zotero view lists libraries and collections in one tree above the items

- Kind: difference
- Area: REF-24
- Kotlin: `ui/ZoteroReferencesPanel.kt` (collection tree on the left, items on the right)
- TypeScript: `packages/webview-ui/src/views/zotero/ZoteroApp.tsx`
- What differs or looks wrong: A sidebar is too narrow for two columns.
- What was done: The panes are stacked (collections, items, the references in the `.bib` file) with draggable dividers. The library picker, the search field, the texts and the behaviour (REF-25 to REF-30) are the plugin's. Collections of all libraries load when the view opens, as in the plugin.
- Workstream: E4

### Bindings in comments and escaped signs are not bindings in the editor

- Kind: difference
- Area: MAN-21, MAN-22, MAN-24, MAN-25
- Kotlin: `ui/LaTeXProvenanceLineMarkerProvider.kt`, `inspection/LaTeXStaleArtifactInspection.kt` (PSI leaves and command elements)
- TypeScript: `packages/extension/src/editor/scan.ts` (`scanBindings`)
- What differs or looks wrong: The Kotlin providers see LaTeX's syntax tree, where a comment is one leaf and `\\` is a command. The extension has no tree for `.tex`, so it scans text with the same regular expressions.
- What was done: The scan skips a macro that sits after an unescaped `%` on its line, text inside `verbatim`, `lstlisting` and `minted`, a figure comment whose `%` is escaped (`\%`), and `\acadusvalue` directly after a `\\`. Core's binding parser, which propagation uses, still reads all of these. A macro in a comment therefore gets no marker, hint or warning in the editor, and propagation may still rewrite it.
- Workstream: E2

### Gutter markers, hover and annotator are one hover and one marker per line

- Kind: difference
- Area: MAN-21, MAN-22, MAN-23
- Kotlin: `ui/LaTeXValueAnnotator.kt`, `ui/LaTeXValueDocumentationProvider.kt`, `ui/LaTeXProvenanceLineMarkerProvider.kt`
- TypeScript: `packages/extension/src/editor/hover.ts`, `decorations.ts`
- What differs or looks wrong: VS Code shows one hover per position, and a gutter shows one icon per line.
- What was done: One hover holds the annotator text (`id = value`, the file), the documentation texts (`Not yet computed, run Regenerate All Stale`, `Unknown artifact, check manifest.yaml`), the provenance block of the marker tooltip, the reason, and links to Regenerate and Propagate, Explain Freshness and Go to Producer. A line with several bindings gets one gutter icon, the stale one when any is stale. The gutter icon has no hover of its own (a markdown string per line cost more than the rest of the decoration update), so the provenance text is in the hover of the binding. A stale value macro gets a tint (colour `acadus.staleValueBackground`, a dotted outline in high contrast themes).
- Workstream: E2

### Code lenses appear where a result needs attention

- Kind: difference
- Area: MAN-21, RUN-44
- Kotlin: none (the plugin has no code lens)
- TypeScript: `packages/extension/src/editor/model.ts` (`lensesFor`), setting `acadus.editor.codeLens`
- What differs or looks wrong: A paper binds dozens of numbers, and a lens above each adds a line each.
- What was done: By default a lens (Regenerate, Explain Freshness, Go to Producer, plus Use current outputs for a drifted output and Update to latest result for a superseded value) appears above a stale or superseded binding, one per producer and paragraph, and above every figure comment. The setting `all` gives every known binding a lens on its own line, `off` none.
- Workstream: E2

### Diagnostic codes are the lower-case reason

- Kind: difference
- Area: MAN-25, MAN-26
- Kotlin: `inspection/LaTeXStaleArtifactInspection.kt`
- TypeScript: `packages/extension/src/editor/model.ts` (`problemsFor`)
- What differs or looks wrong: The checklist says the code equals the staleness reason; the superseded code is lower case (`superseded`).
- What was done: All codes are lower case, as the MCP tools write reasons (`input_changed`, `never_produced`, `value_mismatch`, `unknown_artifact`, `superseded`). The collection is `acadus`, the source `Acadus`. Stale messages add the artifact and producer after the Kotlin text (`Artifact is out of date with its producing code: acc (producer train)`), so that rows in the Problems panel can be told apart.
- Workstream: E2

### Bind as Figure keeps the indentation and refuses a bound line

- Kind: difference
- Area: MAN-28, ACT-08
- Kotlin: `actions/BindFigureAction.kt`
- TypeScript: `packages/extension/src/editor/handlers.ts` (`bindFigureCommand`), core `bindFigure`
- What differs or looks wrong: The editor action inserts at column 0 and does not look for an existing binding (see "Figure binding from the agent tool and the editor action differ").
- What was done: The command picks the figure, then calls core's `bindFigure`, which is the agent tool's version: the comment keeps the line's indentation, a line whose previous line is a figure comment is refused with a message, and the file is saved. The message for no declared figure reads "Use the Quick Fix on a Python call to declare one first" where the plugin says Alt+Enter.
- Workstream: E2

### Auto-regenerate on save runs after the save and checks staleness live

- Kind: difference
- Area: RUN-46, XC-72
- Kotlin: `startup/AutoRegenOnSaveListener.kt`
- TypeScript: `packages/extension/src/editor/autoRegen.ts`
- What differs or looks wrong: The Kotlin listener runs before the document is saved, so its staleness check sees the previous content on disk. It also matched run records by file name prefix (decision L1).
- What was done: The extension listens to the save event, computes the staleness of the affected producers from the disk as it is then, and reads the last run duration through `RunRecordStore.lastRunDurationMs`, which matches on the record's producer id (FIXED in C1). Saves within 300 ms are handled together and one run at a time. The producers run in dependency order with a window progress that has no cancel button, as in the plugin.
- Workstream: E2

### Manifest schema errors without the YAML extension

- Kind: difference
- Area: PRV-16, DSK-03, PRV-35
- Kotlin: `settings/AcadusManifestSchemaProviderFactory.kt`
- TypeScript: `packages/extension/src/editor/manifestValidation.ts`, `manifestFeatures.ts`, `contributions/editor.json` (`yamlValidation`)
- What differs or looks wrong: The IDE's JSON schema engine wrote the messages; VS Code has none of its own for YAML.
- What was done: With `redhat.vscode-yaml` installed the schema reaches it through `contributes.yamlValidation` and the extension adds no schema diagnostics. Without it the extension validates the parsed YAML with ajv 8 (draft-07, the bundled schema unchanged) and places each error on the value, the key of an unknown property, or the first line of the entry that lacks a property. For `oneOf` it keeps the closest branch and for an `anyOf` of required properties it names them. The problems of the manifest parser and the graph are published by E1 (decision L19), not here.
- Workstream: E2

### Editor state is empty until the startup steps ran

- Kind: difference
- Area: MAN-21 to MAN-27
- Kotlin: none
- TypeScript: `packages/extension/src/editor/EditorModel.ts`, `startupTask.ts`, `packages/extension/src/shell/startup.ts` (one entry)
- What differs or looks wrong: A graph that is still being built would make every binding look unknown.
- What was done: The providers show nothing until the startup step `editor state` ran, after the graph and the staleness were computed. `recomputeAll` raises no `stalenessUpdated`, so the model's first snapshot is taken by that step and events are followed from then on.
- Workstream: E2

### Run log names that leave the runs folder read as no log

- Kind: difference
- Area: AGT-27, AGT-40
- Kotlin: `mcp/ProvenanceToolset.kt:369` (`ProvenanceOps.readRunLog`)
- TypeScript: `packages/core/src/ops/ProvenanceOps.ts`
- What differs or looks wrong: The run id is checked for `/`, `\` and `..`, but the log file name inside the record (`stdout_file`, `stderr_file`) is joined to the runs folder as it is. A record that names `../../secret` makes the tool read that file, and a run record is a file a repository can ship.
- What was done: The log is read through `RunRecordStore.readLog`, which refuses names with a separator or `..` and answers an empty text, the same as a missing log. Names of files in `.acadus/runs/` written by the plugin and acadus-exp are plain file names, so nothing legitimate changes.
- Workstream: E7

### The freshness report has an empty current hash for a fingerprint version this build cannot check

- Kind: difference
- Area: AGT-40
- Kotlin: `mcp/ProvenanceToolset.kt:287` (`ProvenanceOps.explainFreshness`)
- TypeScript: `packages/core/src/ops/ProvenanceOps.ts`
- What differs or looks wrong: The Kotlin report always has a current inputs hash, computed under the rules of the recorded version. A fingerprint written by a newer Acadus has a version that this build has no rules for, so no hash exists.
- What was done: `currentInputsHash` is the empty string and `inputsHashMatches` is false for such a producer. The per-artifact status still says `fingerprint_version`, so the agent sees why.
- Workstream: E7

### acadus_compile_manuscript leaves out timedOut and cancelled

- Kind: difference
- Area: AGT-44
- Kotlin: `mcp/ManuscriptToolset.kt:25` (`CompileReport`)
- TypeScript: `packages/core/src/ops/tools/manuscript.ts`
- What differs or looks wrong: The LaTeX area's `compileManuscript` reports `timedOut` and `cancelled` besides the nine fields of the Kotlin `CompileReport`. The tool catalog (`docs/parity/mcp-tools.json`) has exactly the nine.
- What was done: The tool maps the report to the nine fields. A timeout or a cancel shows as `success: false` with the `outputTail` rule of Kotlin, as before.
- Workstream: E7

### acadus_regenerate_all_stale asks before it checks for an Acadus project

- Kind: wrong (ported as it is)
- Area: AGT-42, AGT-24
- Kotlin: `mcp/RegenerationToolset.kt:213` (`regenerateAllStale`)
- TypeScript: `packages/core/src/ops/tools/regeneration.ts`
- What differs or looks wrong: The tool shows the Allow or Deny question first and fails with "not an Acadus project yet" only inside the task, so a folder without `.acadus/` gets a question and then an error. The other regeneration tools check the project before they ask. Nothing is lost.
- What was done: Ported in the Kotlin order. A test pins it.
- Workstream: E7

### A running implement agent cannot call acadus_implement_plan

- Kind: difference
- Area: AGT-53, AGT-31, C8 open point
- Kotlin: `mcp/ImplementationToolset.kt` (`implementPlan`); no guard exists there
- TypeScript: `packages/core/src/ops/implementationGuard.ts`, `packages/core/src/ops/tools/implementation.ts`
- What differs or looks wrong: An implement job gets the IDE's MCP server (`acadus-ide`), so the agent could call `acadus_implement_plan` and start an implementation inside an implementation. The Kotlin plugin has no check, and its server gave the agent no credentials, so the agent was never meant to be a caller.
- What was done: Before it asks anything, the tool refuses with "An implement agent is already running for this project ..." while a worktree under the worktree folder holds an implementation record in state `running`. A record does not count when the job's own record `.acadus/agent-jobs/<job id>.json` exists (the job ended) or when it is older than the implement time limit plus ten minutes (the job died with its window). The check covers the whole project, so a person's own agent in a terminal is refused too while an implement job runs. Tests: `ImplementationToolsTest`.
- Workstream: E7

### Showing a knowledge base page or a trajectory goes through a seam

- Kind: difference
- Area: AGT-49, AGT-54
- Kotlin: `mcp/KnowledgeBaseToolset.kt` (`open`), `mcp/TrajectoryToolset.kt` (`ideaTrajectory`, `discussResult`), which call `KnowledgeBaseTab.open` and `TrajectoryTab.open` on the UI thread
- TypeScript: `packages/core/src/ops/seams.ts` (`KbTabOpenerKey`), `packages/core/src/ops/KnowledgeBaseOps.ts`, `packages/core/src/ops/tools/trajectory.ts`
- What differs or looks wrong: The editor tabs belong to the extension, and core must not import them.
- What was done: The tools call an optional `KbTabOpener` service of the workspace (`openKnowledgeBase(route, hosted?)`, `openTrajectory(ideaId)`). The extension registers it; without one the tools still validate, return the route and skip the showing.
- Workstream: E7

### acadus_discuss_result asks before it checks the result id

- Kind: wrong (ported as it is)
- Area: AGT-54, AGT-24
- Kotlin: `mcp/TrajectoryToolset.kt:140` (`discussResult`), `TrajectoryOps.cleanResult`
- TypeScript: `packages/core/src/ops/tools/trajectory.ts`
- What differs or looks wrong: A `resultId` that is not a result id is refused only when the session starts, which is after the first Allow or Deny question. The user is asked about something that cannot run. Nothing is lost.
- What was done: Ported in the Kotlin order. A test pins it.
- Workstream: E7

### acadus_set_secret says VS Code's secret storage

- Kind: difference
- Area: AGT-28
- Kotlin: `mcp/SettingsToolset.kt` (`SettingsOps.setSecret`)
- TypeScript: `packages/core/src/ops/SettingsOps.ts` (`setSecret`)
- What differs or looks wrong: The Kotlin reply is "Stored <name> in the IDE password safe."
- What was done: The reply is "Stored <name> in VS Code's secret storage." The clearing reply, the secret names and the error texts are the Kotlin ones. No tool returns a secret value.
- Workstream: E7

### The dead compileAfterPropagate flag is not in the settings tool

- Kind: difference
- Area: MAN-51, SET-27
- Kotlin: `mcp/SettingsToolset.kt` (`SettingsOps.settings`), `settings/AcadusSettings.kt:46`
- TypeScript: `packages/core/src/ops/SettingsOps.ts`
- What differs or looks wrong: `docs/parity/manuscript.md` (MAN-51) says `acadus_get_settings` still reports `compileAfterPropagate`. The Kotlin table in `SettingsToolset.kt` has no such row, so the tool never reported it and answers "Unknown setting 'compileAfterPropagate'..." when asked to change it.
- What was done: The port follows the code. The flag has no VS Code setting (decision L12) and the tool does not list it. A test pins the unknown-setting answer.
- Workstream: E7

### acadus_update_setting validates the default engine against the registry

- Kind: difference
- Area: SET-27, AGT-45
- Kotlin: `mcp/SettingsToolset.kt` (`agentDefaultEngine`, a free string there)
- TypeScript: `packages/core/src/ops/SettingsOps.ts`, `packages/core/src/contracts/settingsRegistry.ts` (`acadus.agents.defaultEngine` is an enum)
- What differs or looks wrong: The Kotlin setting accepted any engine id. The registry limits `acadus.agents.defaultEngine` to `claude-cli`, `codex-cli` and `openai-compatible`, so an engine id registered by another plugin cannot be set through the tool.
- What was done: A value outside the three ids is refused with "Setting 'agentDefaultEngine' takes one of claude-cli, codex-cli, openai-compatible, not '<x>'." A blank value still resets to `claude-cli`. The per-role engine rows stay free strings, as in the registry.
- Workstream: E7

### A blocked Overleaf push reports the text of overleafPushBlockedMessage

- Kind: difference
- Area: OVL-11, OVL-20
- Kotlin: `mcp/OverleafToolset.kt` (`OverleafOps.sync`, note "Nothing was pushed: resolve the conflicts with acadus_overleaf_resolve_conflicts, then push again.")
- TypeScript: `packages/core/src/ops/OverleafOps.ts`
- What differs or looks wrong: The service of workstream C7 returns success with the conflicts when a push is blocked and has its own text for it.
- What was done: The `note` of the push report is `overleafPushBlockedMessage(conflicts)`, which names the files and `acadus_overleaf_resolve_conflicts`. The other notes are the Kotlin ones.
- Workstream: E7

### Template migration is refused before the user is asked

- Kind: difference
- Area: AGT-24, AGT-48
- Kotlin: `mcp/ProjectSetupToolset.kt` (`prepareTemplateMigration`)
- TypeScript: `packages/core/src/ops/tools/projectSetup.ts`
- What differs or looks wrong: The Kotlin tool shows the confirmation first and then fails when the project has no `.acadus/` folder or the template id is unknown, so the user answers a question about something that cannot run.
- What was done: Those two checks run before the confirmation, with the Kotlin texts. The checks that need the git state (same template, a pending migration, uncommitted changes) still run after it.
- Workstream: E7

### acadus_initialize_project starts the compile but does not open the manuscript

- Kind: difference
- Area: AGT-48, SET-01
- Kotlin: `mcp/ProjectSetupToolset.kt` (`initialize`, `openManuscriptAndCompile`)
- TypeScript: `packages/core/src/ops/ProjectSetupOps.ts`
- What differs or looks wrong: The Kotlin tool opens the manuscript in the editor and compiles. Opening an editor is the host's work and core cannot do it.
- What was done: A real run starts the background compile of the `ManuscriptLatex` seam when the LaTeX services are registered. The agent's call does not open an editor tab.
- Workstream: E7

### A first Overleaf sync that conflicts does not block the next push (found in C7's service)

- Kind: wrong (found in the port, not fixed here)
- Area: OVL-11
- Kotlin: `adapters/OverleafSyncAdapter.kt`
- TypeScript: `packages/core/src/overleaf/OverleafSyncService.ts` (`pull`, `push`)
- What differs or looks wrong: With no recorded base (the first sync of a project), a local `main.tex` that differs from the Overleaf one is reported as a conflict by `pull`. A `push` right after it reports no conflict and sends the local text, so the Overleaf edit is overwritten. With a base (an earlier pull), the same sequence is blocked as the FIXED entry for OVL-11 says. Found while testing `acadus_overleaf_push` through the tool layer.
- What was done: Nothing in this workstream, since the service belongs to C7. The tool tests use the case with a base.
- Workstream: E7

### Startup compile honours the PDF sync mode and skips a missing engine

- Kind: difference
- Area: XC-51, MAN-50
- Kotlin: `startup/AcadusStartupActivity.kt` (`maybeCompileIfNoPdf`)
- TypeScript: `packages/extension/src/latex/startupCompile.ts`, `packages/extension/src/shell/startup.ts`
- What differs or looks wrong: The plugin compiles at project open when the root document has no PDF, whatever the PDF sync mode, and a missing LaTeX engine ends in a failure notification on every open.
- What was done: The compile starts only when the PDF sync mode is not `off` and a LaTeX engine is installed; otherwise the reason goes to the `Acadus` log. A project without a LaTeX manuscript still does nothing.
- Workstream: E1

### Manifest and graph problems in the Problems panel

- Kind: difference
- Area: PRV-35, XC-04
- Kotlin: `engine/ProvenanceGraphService.kt` (`publishProblems`)
- TypeScript: `packages/extension/src/problems/`
- What differs or looks wrong: The plugin shows problems in a notification and the Issues tab only. A `ManifestProblem` has a message and a file but no position.
- What was done: After every graph rebuild the problems become diagnostics of the collection `Acadus manifest`. The line comes from the manifest text: the producer or artifact the message names (including the keys of a `values` block and a producer's index in the list), a cycle's first producer, or the line of the YAML syntax error; anything else goes to the first line. Problems in other files go to their first line. The notification stays.
- Workstream: E1

### Reports of the target and the run logs

- Kind: difference
- Area: RUN-36, ACT-55
- Kotlin: `ui/TargetPicker.kt`
- TypeScript: `packages/extension/src/exp/targetAdapter.ts`, `packages/extension/src/run/handlers.ts`
- What differs or looks wrong: Regenerate and Propagate asked for a target only through the Kotlin dialog.
- What was done: Regenerate and Propagate asks with E5's quick pick (with the Check target button) when acadus-exp is the runner and more than one valid target exists, preselects by C5's rules, remembers the choice in workspace state and passes none for the implicit local target. Open Run Logs opens the stderr file, else the stdout file, of a run found in any tracked folder.
- Workstream: E1

### FIXED: with no recorded base, a push right after a pull overwrote the Overleaf edit

- Kind: kotlin-looks-wrong
- Area: OVL-07, OVL-09, OVL-11, decision L2
- Kotlin: `adapters/OverleafSyncAdapter.kt:205` (no base means every file that differs on both sides is a conflict), `:249` (the base is set after every merge)
- TypeScript: `packages/core/src/overleaf/OverleafSyncService.ts` (`baseCommit`, `conflictMarker`)
- What differs or looks wrong: On the first sync there is no base, so a local `main.tex` that differs from Overleaf is a conflict. The pull leaves the shadow clone checked out at the remote tip. With the L2 recovery (the shadow HEAD is the base when none is stored) the next push took that unreviewed tip for a synced base, saw the Overleaf text as unchanged and the local text as a local-only change, and pushed over the Overleaf edit. In Kotlin the same push happened because the base had advanced after the conflicting pull (see the OVL-11 entry).
- What was done (decision L1): while conflicts are open the service writes a marker inside the shadow clone's `.git` folder (`acadus-conflicts-open`). With that marker and no stored commit, the HEAD is not used as a base, so every file that differs between local and remote is a conflict again and the push stops with the conflicts (the caller shows `overleafPushBlockedMessage`). The marker survives a restart and is removed when the last conflict is resolved and the base moves. A first push without any pull is blocked the same way. A first sync with no differing file still pushes local-only files.
- Workstream: C7

### The MCP server answers from a stateless HTTP endpoint and stops a call on a cancelled notification

- Kind: difference
- Area: AGT-20, AGT-23, AGT-29, decision L16
- Kotlin: `mcp/McpBridge.kt` (the IDE's MCP server carried sessions and cancellation)
- TypeScript: `packages/extension/src/mcp/McpHttpServer.ts`, `packages/extension/src/mcp/protocol.ts`
- What differs or looks wrong: The IDE server is stateful. A stateless server (decision L16) has no session to route a `notifications/cancelled` POST to the call it names, and the SDK client sends nothing but that notification when a call is aborted.
- What was done: Calls in flight are tracked by their JSON-RPC id. A cancelled notification stops the one call that has that id (the cancellation is handed to its protocol server, so the handler's operation is cancelled and the confirmation refuses to run), and closes its response. When two calls use the same id at the same time nothing is cancelled, because the notification does not say which client sent it. A client that closes its HTTP request (Claude Code does) cancels the call through the closed connection. `tools/list` sends the table of `docs/parity/mcp-tools.json` as it is plus an optional `projectPath` on every tool (the IDE server added one too, with a description that cannot be read from this repository, so the text is Acadus's own). A tool result is the JSON text of the result object, as before, without `structuredContent`. An unknown tool or an argument that does not fit the schema is a protocol error (invalid params); every other failure is a result with `isError`.
- Workstream: E7

### Brave mode is the setting `acadus.mcp.braveMode`

- Kind: difference
- Area: AGT-25
- Kotlin: `mcp/McpBridge.kt` (`McpBraveMode`)
- TypeScript: `packages/core/src/contracts/settingsRegistry.ts`, `packages/extension/src/mcp/braveMode.ts`
- What differs or looks wrong: Kotlin reads the MCP Server plugin's switch by reflection. VS Code has no such switch.
- What was done: A machine-scope boolean setting, default false, in the settings registry. Only the user's own settings count (the user value is read through `Settings.inspect`); a value in the workspace or a folder is ignored, so a repository cannot switch it on, and a value that is not `true` or a read error counts as off. It is read at every confirmation, so a change applies to the next call.
- Workstream: E7

### Connect Agents writes the Claude Code entry into its configuration file, and gives Codex a variable name

- Kind: difference
- Area: AGT-30, decision L16
- Kotlin: `engine/kb/KnowledgeBaseService.kt` (`connectAgents`, which only connected the knowledge base)
- TypeScript: `packages/extension/src/mcp/connectAgents.ts`, `packages/extension/src/mcp/connectFlow.ts`
- What differs or looks wrong: Decision L16 asks for the token in the local-scope entry of Claude Code. `claude mcp add` takes the header as an argument, which shows in the process list of the machine for as long as the command runs, and contracts rule 9 says a secret never goes into argv. `headersHelper` was tried and does not run before the folder has an interactively accepted trust, so it fails on a first connect.
- What was done: The entry `projects["<real path of the folder>"].mcpServers.acadus` of `$CLAUDE_CONFIG_DIR/.claude.json` (else `~/.claude.json`) is written directly, with the token as a literal `Authorization: Bearer` header, after parsing the file and keeping everything else in it as it is. The write is atomic and keeps the file's permissions (a new file is `0600`); a file that is not valid JSON or whose `projects`, project entry or `mcpServers` is not an object is left alone and reported. A real `claude mcp list` against a temporary `CLAUDE_CONFIG_DIR` shows the entry as connected (`claudeAndCodex.integration.test.ts`). No `.mcp.json` is written. Codex gets `codex mcp add acadus --url <url> --bearer-token-env-var ACADUS_MCP_TOKEN` (no token in the arguments), after the user picked it, since its configuration is global. Integrated terminals get `ACADUS_MCP_URL` and `ACADUS_MCP_TOKEN` through the environment variable collection (not persistent). The result notification never contains the token; a `Copy Token` action copies it on request.
- Workstream: E7

### The MCP SDK is bundled in the extension and loads on the first tracked folder

- Kind: difference
- Area: AGT-20, decision L16
- Kotlin: none
- TypeScript: `packages/extension/src/mcp/McpHttpServer.ts`
- What differs or looks wrong: The SDK adds about 0.3 MB to the minified `dist/extension.js` (its own code 165 KB, its ajv 117 KB and its HTTP adapter 22 KB; zod is already bundled for core) and reads the `navigator` global of zod 4 at load, which the extension host logs as a deprecation warning.
- What was done: `@modelcontextprotocol/sdk` is a dev dependency of the extension package that esbuild bundles. It is imported dynamically when the server starts, after activation, so `activate()` pays nothing and the warning appears only in a window with an Acadus folder.
- Workstream: E7

### The environment identity resolves the interpreter like the built-in runner

- Kind: difference
- Area: PRV-27, RUN-17, RUN-05, decision L20
- Kotlin: `engine/FingerprintService.kt` (`environmentIdentityFor`), `adapters/ExecutionService.kt` (`configuredInterpreter`, `resolveInterpreter`)
- TypeScript: `packages/core/src/runformat/InterpreterLocator.ts` (`resolveInterpreter`), `packages/core/src/exec/interpreter.ts`
- What differs or looks wrong: The plugin computes the identity from the configured interpreter only and has no `PATH` step, because PyCharm always has a project SDK. In VS Code a window with no Python selection and no virtual environment would record `python=unknown` while the built-in runner runs `python3` from `PATH` and records its version, so a project made in PyCharm opened as changed.
- What was done: The fingerprint identity and the built-in runner resolve the interpreter through one function: a producer's own `interpreter` as written, else the locator's choice when the file exists, else the first of `python3`, `python` on `PATH` that answers `--version`, else none (`python=unknown`). The `PATH` answer is remembered per workspace service. Version 1 signatures still use only the locator, since they embed a path.
- Workstream: C1

### Knowledge base texts name VS Code settings and commands

- Kind: difference
- Area: KB-04, KB-19, KB-20, KB-26, SET-13, SET-15
- Kotlin: `engine/kb/KnowledgeBaseService.kt`, `engine/kb/KbServerSession.kt`
- TypeScript: `packages/core/src/kb/KnowledgeBaseService.ts`, `packages/core/src/kb/KbServerSession.ts`, `packages/core/src/kb/KnowledgeBaseServiceImpl.ts`
- What differs or looks wrong: The plugin's texts send people to "Settings > Tools > Acadus" and its "Literature Knowledge Base" page, which VS Code does not have.
- What was done: The not-installed text names the `acadus.knowledgeBase.executablePath` setting. The not-signed-in texts name the command "Acadus: Sign In to Knowledge Base Server", and the no-subscriptions text names "Acadus: Update Knowledge Base Subscriptions". The rest of each text is as in Kotlin.
- Workstream: C6

### The MCP server runs in folders without a manifest, and the tools name VS Code's settings

- Kind: difference
- Area: AGT-21, AGT-34, AGT-48, AGT-40, decision L21
- Kotlin: `mcp/McpBridge.kt`, `mcp/ProvenanceToolset.kt`, `ui/OverviewPanel.kt`
- TypeScript: `packages/extension/src/mcp/index.ts`, `packages/extension/src/mcp/vscodeMcp.ts` (`mcpResolver`), `packages/core/src/ops/ProvenanceOps.ts`, `packages/extension/src/views/overview/state.ts`
- What differs or looks wrong: The IDE's server served every open project, set up or not. The first port started the server only for a folder with a manifest, so `acadus_initialize_project` could not be called in a new folder.
- What was done: The server starts as soon as the extension is active. Tool calls resolve over every folder of the window (a folder without a manifest included); without `projectPath` the folders with a manifest are preferred. Tools that need a project answer with the plugin's "not an Acadus project yet" text. `acadus_status` takes `paperTemplate` from the scaffolder's template detection, so a project made in PyCharm reports its real template. Agent-visible texts that said "Settings > Tools > Acadus" name the VS Code settings (`acadus.runner.kind`, the Acadus settings sections); the tool descriptions in `mcp-tools.json` are catalog text and keep the Kotlin wording. The Overview's agents block shows the server's port and the agents that connected recently (the names they sent in `initialize`; the server is stateless, so "connected" means seen in the last 15 minutes). Start and Stop actions are not offered.
- Workstream: E7

### Knowledge base settings are checked when they change, and server tokens can be tested

- Kind: difference
- Area: KB-37, KB-38, KB-08, ACT-37
- Kotlin: `settings/AcadusConfigurable.kt` (validation on apply, Test connection, Refresh List, the status label)
- TypeScript: `packages/extension/src/kb/validate.ts`, `packages/extension/src/kb/settingsCheck.ts`, `packages/extension/src/kb/accounts.ts`, `packages/extension/src/kb/exclusions.ts`
- What differs or looks wrong: VS Code has no apply hook for settings, no buttons next to them, and no excluded-folder marker.
- What was done: When a `acadus.knowledgeBase.*` setting changes, a warning names the first problem in the words of the settings page (a command connection needs the command prefix, a server connection needs an address and the slug, an address must be https unless it is localhost, the budget above 0), once for each distinct problem. The same check runs before a command or the tab uses the connection, so an empty command prefix is reported as that and not as "acadus-kb is not installed". Test Knowledge Base Server Connection checks the stored token without asking for one, Refresh Knowledge Base Server List reads the knowledge bases it can read and marks the subscribed ones, and the server pickers show each server's state in words ("Signed in as ...", "Token rejected"). The Literature Knowledge Base submenu offers Sign In and Update Subscriptions only when the project has a knowledge base (Update Subscriptions not for a hosted one) and Test, Refresh and Sign Out only while a token is stored (`acadus.kbSignedIn`). Set Up adds `**/.acadus-kb/**` to `files.watcherExclude` and `**/.acadus-kb` to `search.exclude` of the workspace folder, keeping the entries that exist.
- Workstream: E6

### A role that names vscode-lm without a language model fails with the unavailable text

- Kind: difference
- Area: AGT-15
- Kotlin: none (the plugin has no editor language model engine)
- TypeScript: `packages/core/src/agents/AgentEngineRegistryImpl.ts` (`markAbsent`), `packages/core/src/agents/AgentService.ts`, `packages/extension/src/lm/LmEngineRegistrar.ts`
- What differs or looks wrong: The engine is registered only while the editor offers a model, so without one a job naming it got the text of an engine that is not installed.
- What was done: While no model exists the registrar marks `vscode-lm` absent with the reason `no language model is available (sign in to GitHub Copilot or install an extension that provides one)`. A job that names it fails with the "engine unavailable" text and that reason, and nothing falls back to another engine. The engine is still absent from the list of engines, and `acadus_agent_engines` with `check` reports the reason.
- Workstream: E1

### The walkthrough has steps for the AI backend, the key and the Overleaf token, and opens only when asked

- Kind: difference
- Area: ACT-102, ACT-48
- Kotlin: `ui/AcadusSetupWizardDialog.kt`
- TypeScript: `packages/extension/src/contributes/walkthrough.ts`, `packages/extension/media/walkthrough/`
- What differs or looks wrong: The wizard shows once per installation and sets global defaults in its dialog. VS Code has no such dialog.
- What was done: The Get Started walkthrough has a step each for the AI rewrite backend (the setting, the API key command and the connection test), the LaTeX toolchain, the Overleaf connection and the knowledge base. The Overleaf and knowledge base steps are done when the connection or the knowledge base exists, not when the command runs. The walkthrough opens only when the user runs **Acadus: Get Started**, so the state key `acadus.setupWalkthroughShown`, which nothing read, is removed.
- Workstream: E1

### Initialize opens the PDF preview beside the manuscript whatever the setting says

- Kind: difference
- Area: ACT-01, MAN-53
- Kotlin: `actions/InitializeProjectAction.kt`
- TypeScript: `packages/extension/src/forms/afterInitialize.ts`
- What differs or looks wrong: The setting `acadus.pdf.openPreviewAutomatically` is off by default, so a first Initialize left the manuscript source and a compile notification without a PDF next to it.
- What was done: After a successful Initialize the command opens `main.tex`, runs **Acadus: Open PDF Preview** and then compiles. The preview shows "No PDF yet" until the compile ends. The setting still decides what happens for other `.tex` editors.
- Workstream: E1

### The knowledge base tab has no high-contrast look of its own

- Kind: difference
- Area: KB-35, XC-39
- Kotlin: `ui/kb/KnowledgeBaseEditor.kt` (`applyTheme`)
- TypeScript: `packages/extension/src/kb/tabModel.ts` (`themeOfKind`)
- What differs or looks wrong: acadus-kb's web UI knows three theme values, `light`, `dark` and `auto` (`localStorage['acadus-theme']`, `assets/web/app.js`), and has no high-contrast theme or contrast flag, so the tab in a high-contrast theme looks like the dark or light page. The page also prints its own footer, which includes the full path of the knowledge base folder and the `claude -p` command line; that is acadus-kb's page and is left as it is.
- What was done: A high-contrast theme maps to the page theme of the same brightness (`dark` for Default High Contrast, `light` for High Contrast Light), as in the plugin. The toolbar and the failure screens of the tab are Acadus's own pages and follow the high-contrast theme with outlines. A compact embedded mode with a contrast flag is a request to acadus-kb.
- Workstream: E6

### The web server ends with its parent, and its token is in the environment

- Kind: difference
- Area: KB-23, DSK-53
- Kotlin: `adapters/kb/KbWebServerRegistry.kt:107`
- TypeScript: `packages/core/src/kb/KbWebServerRegistry.ts`
- What differs or looks wrong: The plugin passes the per-session token as `--token` and relies on an orderly stop; a killed IDE leaves `acadus-kb serve web` running. acadus-kb has no parent watch (no stdin check, no flag), but it reads the token from `ACADUS_WEB_TOKEN` when `--token` is absent.
- What was done: The token goes in `ACADUS_WEB_TOKEN`, so the process list no longer shows it. On POSIX the server runs under a small `sh` script (`PARENT_WATCH_SCRIPT`) that checks the extension host's pid once a second and ends the server's process group when the parent is gone, however it died (`kill -9` included); a test kills a parent process and waits for the server to end. On Windows there is no such watch: only an orderly stop ends the server.
- Workstream: C6
