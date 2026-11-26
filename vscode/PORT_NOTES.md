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
