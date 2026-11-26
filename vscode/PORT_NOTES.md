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

### FIXED: summary files in the jobs folder are counted as unreadable records

- Kind: kotlin-looks-wrong
- Area: AGT-52, DSK-13, decision L1
- Kotlin: `mcp/AgentsToolset.kt` (`AgentsOps.jobs`, the `listFiles` filter on the `json` extension)
- TypeScript: `packages/core/src/agents/AgentsOps.ts`
- What differs or looks wrong: The implementation workflow writes `<job id>.summary.json` next to the job records. `acadus_agent_jobs` reads every `*.json` file as a record, so each summary is counted in `unreadable`.
- What was done: FIXED. `AgentsOps.jobs` skips names that end in `.summary.json` (the folder has no other reader in core). Tests in `test/agents/agentsOps.test.ts` and `test/implementation/callers.test.ts`. The plugin needs the same filter.
- Workstream: C4
