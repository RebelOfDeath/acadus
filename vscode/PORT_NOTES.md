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
- Kotlin: `adapters/OverleafSyncAdapter.kt:224` (`mergeRemoteIntoLocal`, the assignment to `overleafLastSyncedCommit` after the file loop)
- TypeScript: `packages/core/src/overleaf/OverleafSyncService.ts`
- What differs or looks wrong: After a merge that found conflicts the Kotlin code still sets the last synced commit to the remote tip. The conflicting file then looks like a local-only change against the new base, so the next push sends the local text and overwrites the Overleaf edit without any prompt. The automatic pull, which shows nothing, makes this likely. A dismissed review also meant "keep local".
- What was done (decision L1): the base stays where it was while conflicts exist. The service remembers the remote tip the conflicts were found against and the remote hash of each conflicting path. `applyConflictResolutions` records each resolved path, and when the last one is resolved the base moves to that tip. A resolved path whose remote version has not changed is not reported again while other conflicts stay open. Until then every pull reports the conflicts again and every push stops at them and sends nothing. Discarding the review leaves the conflicts open, which also differs from the Kotlin "discard means keep local". The open-conflict memory is in the service, not persisted: after a restart the next pull reports the unresolved conflicts again, which is safe.
- Workstream: C7

### Overleaf base commit recovered from the shadow clone

- Kind: difference
- Area: OVL-04, OVL-07, DSK-22, decision L2
- Kotlin: `adapters/OverleafSyncAdapter.kt:207` (`ps.overleafLastSyncedCommit.ifBlank { null }`)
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
- Kotlin: `adapters/OverleafUrlNormalizer.kt:25` (`substringAfter('@', ...)`)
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
- Kotlin: `adapters/OverleafSyncAdapter.kt:352` (`snapshotAtCommit`)
- TypeScript: `packages/core/src/overleaf/OverleafSyncService.ts` (`snapshotAtCommit`)
- What differs or looks wrong: The base hash of a file is the SHA-256 of `git show` output decoded as text, while local and remote hashes are taken from bytes. For a binary file the two can differ, which can cause one spurious update or conflict, never data loss, since transfers copy bytes.
- What was done: ported as it is. The process runner returns text, so the same decoding happens (invalid sequences become U+FFFD, as with the JVM).
- Workstream: C7
