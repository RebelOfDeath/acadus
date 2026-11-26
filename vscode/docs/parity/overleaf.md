# Parity checklist: Overleaf sync

Area prefix `OVL`. Source docs: `docs/overleaf.md`, `docs/troubleshooting.md`, CHANGELOG entries on Overleaf (credential helper, push retry, conflict review, `.acadus/overleaf-shadow/`). Kotlin paths are relative to `src/main/kotlin/com/jetbrains/acadus/`. Agent tools (`acadus_overleaf_*`) are specified in `agents.md` and `mcp-tools.json`.

How sync works, for every item below: an Overleaf project is a plain git repository at `https://git.overleaf.com/<project id>`. Acadus never adds it as a remote of the project repository. It keeps a hidden clone in `.acadus/overleaf-shadow/` (plain `git` subprocesses, git-ignored) and syncs by comparing file hashes between that clone and the manuscript folder, with a three-way rule against the last synced commit. Branch is always `main`.

IDE-specific state: the remote URL (`overleafRemoteUrl`), the last synced commit (`overleafLastSyncedCommit`) and the auto-pull minutes (`overleafAutoPullMinutes`) live in `.idea/acadus.xml` in PyCharm. They are not shared with VS Code (decision D1), see OVL-23.

## Core and sync state

### OVL-01 Remote URL normalization
- **Feature:** `OverleafUrlNormalizer.normalize(input)` trims the input and strips one trailing `/` and then a trailing `.git`. A blank result stays blank. A bare project id (no `/` and no `:`) becomes `https://git.overleaf.com/<id>`. Anything else drops the scheme (everything up to `://`) and any user info (everything up to the last `@` found after dropping the scheme) and is re-prefixed with `https://`. So the full URL, the bare id, and `https://git@git.overleaf.com/<id>` and `https://git:<token>@git.overleaf.com/<id>` all give `https://git.overleaf.com/<id>`. `embeddedToken(input)` returns the token in a pasted `https://git:<token>@host/...` URL (text between the first `:` and the `@` of the authority), or null when there is none.
- **Kotlin:** `adapters/OverleafUrlNormalizer.kt`
- **Tests:** `OverleafUrlNormalizerTest` (`accepts the full url, the bare project id, and the git@ form`, `strips an embedded token so it never lands in project settings`, `recovers an embedded token so pasting the authenticated url still connects`, `redacts user info from git error text`)
- **Strings:** n/a
- **VS Code:** Same pure functions in core, same four tests.
- **Acceptance:** `normalize("66f0abc")`, `normalize("https://git@git.overleaf.com/66f0abc/")` and `normalize("https://git.overleaf.com/66f0abc.git")` all return `https://git.overleaf.com/66f0abc`. A URL with an embedded token never appears in a stored setting.
- **Owner:** C7
- **Plan status:** Same

### OVL-02 Token storage
- **Feature:** The git token is stored per remote URL in the IDE password safe under service "Acadus" and key `acadus.overleaf.token:<normalized URL>`, plus one account-wide default token under key `acadus.overleaf.token:default` that the first-run wizard collects before any project exists. `resolveToken(url)` and `resolveDefaultToken()` return null for blank values. `storeToken(url, token)` and `storeDefaultToken(token)` delete the entry when the token is null or blank. The token is never written to a project file, a URL, argv or a log. A token is only used when the remote URL starts with `https://` (`remoteToken`), so a `file://` remote (used in tests) gets none.
- **Kotlin:** `settings/OverleafCredentials.kt`, `adapters/OverleafSyncAdapter.kt`
- **Tests:** `OverleafSyncAdapterTest` (`testOverleafCredentialsRoundTripThroughPasswordSafe`)
- **Strings:** n/a
- **VS Code:** `SecretStorage` with the same two logical keys (`acadus.overleaf.token:<url>` and `acadus.overleaf.token:default`). Entries are not shared with the PyCharm keychain; first use in VS Code asks for the token again.
- **Acceptance:** Store a token for a URL, restart VS Code, run Pull: it authenticates. Store a blank token: the entry is removed and the next pull fails with a git authentication error. `grep` of the workspace and `.vscode/` for the token finds nothing.
- **Owner:** C7
- **Plan status:** Same

### OVL-03 Git invocation, authentication and error text
- **Feature:** Every git call is `git <args>` in the shadow directory, with a 60 second timeout and cancellation through the progress indicator. When a token is supplied, the call is prefixed with `-c credential.helper= -c "credential.helper=!f() { test \"$1\" = get && printf 'username=git\npassword=%s\n' \"$ACADUS_OVERLEAF_TOKEN\"; }; f"` and the token is passed only in the child's environment variable `ACADUS_OVERLEAF_TOKEN` (the empty `credential.helper=` first clears user helpers so a stale keychain entry cannot shadow it). A non-zero exit throws an internal error whose text is `git <args joined by space> failed: <stderr, or stdout when stderr is blank>` with any `scheme://user@` user info replaced by `scheme://` (`redactUserInfo`). The remote URL appears in argv for fetch and push, without a token.
- **Kotlin:** `adapters/OverleafSyncAdapter.kt`
- **Tests:** `OverleafSyncAdapterTest` (`testFailedFetchNeverExposesTokenInErrorOrGitArguments`, `testCredentialHelperHandsTokenToGitThroughTheEnvironment`), `OverleafUrlNormalizerTest`
- **Strings:** the `git ... failed:` text (inline)
- **VS Code:** Same through `ProcessRunner` with an env map; the credential helper string must be byte-identical. `git` is looked up on the login-shell PATH (R6).
- **Acceptance:** Point the remote at a failing URL with a token set: the error shown contains no token and no `user@`; a process listing during a push shows no token in argv. With a local bare repo as remote and a fake token, `git credential fill` through the helper returns `username=git` and the token.
- **Owner:** C7
- **Plan status:** Same

### OVL-04 Shadow clone
- **Feature:** `.acadus/overleaf-shadow/` is created on first use with `git init` (no clone), fetched with `git fetch <url> main:refs/remotes/origin/main --force` and moved to the remote tip with `git checkout -B main origin/main` on every sync. Connect adds the line `.acadus/overleaf-shadow/` to the project's `.gitignore` (creating the file when missing; adds a blank line separator when the file is non-blank; does nothing if the entry text is already contained anywhere in the file) and refreshes the IDE file system.
- **Kotlin:** `adapters/OverleafSyncAdapter.kt`
- **Tests:** `OverleafSyncAdapterTest` (all pull and push tests exercise it), `TemplateMigrationServiceTest` (shadow healing, see `setup.md`)
- **Strings:** n/a
- **VS Code:** Same folder, same git commands. The folder is shared with PyCharm on disk and may be reused as is.
- **Acceptance:** After Connect, `.gitignore` ends with `.acadus/overleaf-shadow/`; connecting twice does not duplicate it. After a first pull `.acadus/overleaf-shadow/.git` exists and `git -C .acadus/overleaf-shadow log -1` shows the remote tip.
- **Owner:** C7
- **Plan status:** Same

### OVL-05 Sync root and file set
- **Feature:** The manuscript folder is `<project>/<manuscriptRoot, "paper/" when blank>`. The set of local files is every file under it (skipping `.git` folders) except build artifacts (OVL-06), plus "extra" files that the manuscript depends on and that lie outside it: the generated values file (`generatedValuesPath`, default `acadus-values.tex`, relative to the project) and the file of every FIGURE artifact in the provenance graph, each only if it exists on disk. The sync root is the manuscript folder widened to the closest common ancestor of itself and the parent folders of the extras, so `../` references still resolve on Overleaf. All paths in snapshots are relative to the sync root with `/` separators.
- **Kotlin:** `adapters/OverleafSyncAdapter.kt`, `settings/AcadusProjectSettings.kt`, `engine/ProvenanceGraphService.kt`
- **Tests:** `OverleafSyncAdapterTest` (`testPushIncludesGeneratedValuesFileAndFigureArtifactsOutsideManuscriptRoot`, `testPullImportsNestedMultiFileStructureFromRemote`)
- **Strings:** n/a
- **VS Code:** Same logic in core with the graph supplied by C2; `syncRootDir()` is public because conflict resolution maps paths with it.
- **Acceptance:** With manuscript `paper/` and the values file and figures at the project root, the sync root is the project root and the push contains `acadus-values.tex`, `figures/*.pdf` and `paper/main.tex` at the same relative positions. With the values file inside `paper/`, the sync root stays `paper/`.
- **Owner:** C7
- **Plan status:** Same

### OVL-06 Build artifacts left out of a push
- **Feature:** Files whose lower-cased name ends with `.aux`, `.log`, `.fls`, `.fdb_latexmk`, `.out`, `.toc`, `.lof`, `.lot`, `.bbl`, `.blg`, `.bcf`, `.run.xml`, `.nav`, `.snm`, `.vrb` or `.synctex.gz` are excluded, and so is a `.pdf` that has a `.tex` file of the same base name in the same folder. A figure PDF without a same-named `.tex` stays. Exclusion applies to the manuscript walk only; extras (OVL-05) are never filtered. Because pushing mirrors the local set into the shadow clone and deletes everything else there (OVL-08), an excluded file that exists on Overleaf is removed from Overleaf by the next push.
- **Kotlin:** `adapters/OverleafSyncAdapter.kt`
- **Tests:** `OverleafSyncAdapterTest` (`testPushExcludesLatexBuildArtifacts`)
- **Strings:** n/a
- **VS Code:** Same list, same pdf rule.
- **Acceptance:** A manuscript folder with `main.tex`, `main.pdf`, `main.aux`, `fig.pdf`: the pushed commit contains `main.tex` and `fig.pdf` only.
- **Owner:** C7
- **Plan status:** Same

### OVL-07 Merge rule used by pull and push
- **Feature:** `mergeRemoteIntoLocal` fetches, then snapshots three sides: base (files of the last synced commit read with `git ls-tree -r --name-only` and `git show <commit>:<path>`, hashed as SHA-256 of the decoded text bytes; empty when there is no last commit or reading it fails), remote (every file in the shadow working tree after the checkout, except `.git`, hashed from bytes) and local (the file set of OVL-05, hashed from bytes). For each path in the union: equal local and remote hashes are skipped; if both differ from base it is a conflict with the local and remote text (null when a side lacks the file); if only remote differs from base the remote version is copied into the sync root (or the local file is deleted when the remote file is gone) and the path is recorded as changed; if only local differs nothing happens (it goes out on the next push). Finally `overleafLastSyncedCommit` is set to the shadow's `HEAD` (the remote tip), whether or not conflicts remain, so a kept-local or discarded conflict does not reappear until a side changes again. The IDE file system is refreshed on the sync root. With no base (first sync), a file present on both sides with different content is a conflict, a remote-only file is copied, a local-only file is left.
- **Kotlin:** `adapters/OverleafSyncAdapter.kt`, `model/OverleafSyncModel.kt`
- **Tests:** `OverleafSyncAdapterTest` (`testPullImportsRemoteFile`, `testConflictDetectedWhenBothSidesChangeSameFile`, `testKeepLocalResolutionStopsReconflictingOnNextPull`, `testPullAppliesRemoteOnlyChangeWithoutTouchingUnrelatedLocalEdit`)
- **Strings:** n/a
- **VS Code:** Same algorithm and same hash rules (SHA-256 hex) in core, over a real bare git repository in tests (as the Kotlin tests use a `file://` bare repo).
- **Acceptance:** Run the ported `OverleafSyncAdapterTest` cases against a temp bare repo. Extra: binary file on the remote is copied byte for byte; the base hash of a binary file read through `git show` as text may differ (Kotlin decodes as text), which can cause one spurious update but never data loss.
- **Owner:** C7
- **Plan status:** Same

### OVL-08 Pull
- **Feature:** `pull` fails with "Overleaf is not connected" when no remote URL is set and "No project directory" without a project folder; otherwise it runs OVL-07 with progress text "Pulling from Overleaf..." and returns changed files and conflicts. Any exception becomes a failed result with the exception message. Conflicting files are left untouched on disk by pull itself.
- **Kotlin:** `adapters/OverleafSyncAdapter.kt`
- **Tests:** `OverleafSyncAdapterTest` (`testPullImportsRemoteFile`, `testPullImportsNestedMultiFileStructureFromRemote`)
- **Strings:** inline literals (quoted above)
- **VS Code:** `OverleafSyncAdapter.pull(progress, token)` in core.
- **Acceptance:** Add a file on the remote, run Pull: the file appears, result lists it. Run Pull without connecting: "Overleaf is not connected".
- **Owner:** C7
- **Plan status:** Same

### OVL-09 Push
- **Feature:** `push` repeats up to 3 attempts. Each attempt (progress text "Pushing to Overleaf..." or "Retrying push (a collaborator pushed first)...") first runs the merge (OVL-07); if conflicts are found it returns success with those conflicts and pushes nothing. Otherwise it re-scans the local files (the merge may have written remote changes), mirrors them into the shadow clone (copying every file, deleting every other file there outside `.git`), runs `git add -A` and `git status --porcelain`; an empty status returns success with the merge's changed files. Otherwise it commits as `Acadus <acadus@local>` with message `Acadus sync` (`-c user.email=acadus@local -c user.name=Acadus commit -m "Acadus sync"`), pushes `git push <url> HEAD:main` with the token, sets the last synced commit to the new `HEAD`, and returns the union of merge-changed and pushed paths (status lines trimmed, first token dropped). A push rejected as non-fast-forward (message starts with `git push` and contains `non-fast-forward`, `[rejected]` or `failed to push some refs`) retries from the top. If the last attempt is also rejected the failure is "A collaborator pushed to Overleaf while this push was in progress, and retrying didn't resolve it. Please try Push again."; a final fall-through message exists for the loop ending without a return: "A collaborator kept pushing to Overleaf while this push was retrying. Please try Push again." Other errors return the exception message.
- **Kotlin:** `adapters/OverleafSyncAdapter.kt`
- **Tests:** `OverleafSyncAdapterTest` (`testPushSendsLocalChangesToRemote`, `testPushCreatesNewLocalFileOnRemote`, `testPushRetriesAfterConcurrentCollaboratorPush`, `testKeepLocalResolutionActuallyReachesRemoteOnNextPush`)
- **Strings:** inline literals (quoted above)
- **VS Code:** Same sequence and same commit identity and message, so commits made from either IDE look the same.
- **Acceptance:** Edit `paper/main.tex`, Push: the bare repo's `main` has a new commit "Acadus sync" by Acadus with the change. Push again with no change: no new commit. Simulate a concurrent push between fetch and push: the retry succeeds and both changes are on the remote.
- **Owner:** C7
- **Plan status:** Same

### OVL-10 Conflict resolution write-back
- **Feature:** `applyConflictResolutions(map path to content?)` writes each non-null content under the sync root (creating folders, UTF-8 `writeText`) and deletes the file for null. A path whose canonical location is outside the sync root is skipped and returned. The IDE file system is refreshed. Nothing records the resolution: the next push sends whatever is on disk, because the pull already advanced the base.
- **Kotlin:** `adapters/OverleafSyncAdapter.kt`
- **Tests:** `OverleafSyncAdapterTest` (`testKeepLocalResolutionActuallyReachesRemoteOnNextPush`)
- **Strings:** n/a
- **VS Code:** Same in core, including the canonical-path escape guard (symlinks and `..` segments).
- **Acceptance:** Resolve a conflict for `main.tex` with edited text: the file on disk equals the text. A resolution keyed `../../outside.txt` writes nothing and is reported.
- **Owner:** C7
- **Plan status:** Same

### OVL-11 Automatic pull
- **Feature:** At project open, if a remote is set and the auto-pull interval is above 0, a scheduler pulls in the background every N minutes (`Alarm` on a pooled thread; the first pull happens after the first interval, not at startup). Each pull uses a non-cancellable progress, ignores conflicts (nothing is shown), and rebuilds the provenance graph when files changed. Push is never automatic. The interval is read once at project open: a change takes effect the next time the project opens.
- **Kotlin:** `startup/OverleafAutoPullScheduler.kt`, `startup/AcadusStartupActivity.kt`
- **Tests:** none
- **Strings:** n/a
- **VS Code:** `setInterval`-style timer started on activation when `workspaceContains:.acadus/manifest.yaml`; Proposed: also restart it when the interval setting changes. Pulls must not overlap (skip a tick while one is running; Kotlin does not guard this).
- **Acceptance:** Set the interval to 1, push a change from another clone, wait 1 minute: the file appears locally without any dialog and the graph updates.
- **Owner:** C7
- **Plan status:** Same
- **Note for PORT_NOTES:** the scheduler comment and `docs/overleaf.md` say conflicting files are "surfaced next time the user pulls manually". The code advances `overleafLastSyncedCommit` to the remote tip even when a pull finds conflicts (`mergeRemoteIntoLocal`), so after an automatic pull the conflicting file looks like a local-only change and the next manual Pull shows no conflict. The next Push then overwrites the remote edit silently. Port as is and record it.

### OVL-12 Sync state held in IDE settings
- **Feature:** `overleafRemoteUrl`, `overleafLastSyncedCommit` and `overleafAutoPullMinutes` are IDE project settings, not `.acadus` files. Opening a PyCharm-connected project in VS Code shows "not connected" and, once connected again with the same URL, a first sync with no base (see OVL-07), where every file present on both sides with different content is a conflict.
- **Kotlin:** `settings/AcadusProjectSettings.kt`
- **Tests:** none
- **Strings:** n/a
- **VS Code:** Remote URL and interval are workspace settings (resource scope); the last synced commit is workspace state (Memento), because it is machine state tied to the shadow clone. Proposed: when the shadow clone exists and the remote URL equals the setting but no last commit is stored, ask whether to treat the shadow's `HEAD` as the base (Kotlin has no such step; record as a deliberate difference if added).
- **Acceptance:** Connect in VS Code, pull, close and reopen: Overview shows "Connected to <id>, last synced at <7 chars>". `.vscode/settings.json` holds no token and no commit hash.
- **Owner:** E1
- **Plan status:** Changed (D1)

## Extension (E)

### OVL-13 Connect command and form
- **Feature:** **Connect to Overleaf…** (action `Acadus.ConnectOverleaf`, always enabled with a project) opens a dialog titled "Connect to Overleaf" with **Overleaf project:** (comment "Paste the git URL from the Overleaf project menu (Git), just the project id, or https://git@git.overleaf.com/<project id>. All three work.") and **Git token:** (password field, comment "Overleaf's account-level git token. Stored in the system keychain, never written to a project file."). The token field is pre-filled with the default token (OVL-02) when one exists. On OK with a non-blank URL the normalized URL (OVL-01) is saved to the project settings, the token (typed, else the embedded token of a pasted authenticated URL, else the pre-filled default) is stored for that URL (a blank token deletes the stored one), and the shadow folder is git-ignored (OVL-04). No connection is tested at this point. Entry points: Tools > Acadus, the manuscript root folder's Acadus submenu, the Overview "Overleaf" block link "Connect…", and the setup wizard's optional token field (see `setup.md`).
- **Actions:** Acadus.ConnectOverleaf
- **Kotlin:** `actions/ConnectOverleafAction.kt`, `ui/OverleafConnectDialog.kt`, `ui/OverleafConnectPanel.kt`
- **Tests:** none
- **Strings:** `action.connectOverleaf`; inline dialog texts (quoted above)
- **VS Code:** Command `acadus.connectOverleaf` ("Acadus: Connect to Overleaf…") with a two-step input (input box for the project, password input box for the token), or the shared form webview (E5). Same normalization and storage as above.
- **Acceptance:** Run the command, paste `https://git:TOKEN@git.overleaf.com/66f0abc` with an empty token field: the workspace setting holds `https://git.overleaf.com/66f0abc`, SecretStorage holds `TOKEN`, `.gitignore` has the shadow line.
- **Owner:** E5
- **Plan status:** Same

### OVL-14 Pull command
- **Feature:** **Pull from Overleaf** (`Acadus.PullFromOverleaf`) shows a warning dialog "Connect to Overleaf first (Tools > Acadus)." (title "Acadus") when not connected. Otherwise it runs OVL-08 as a cancellable background task titled "Pull from Overleaf", then on the UI thread runs the conflict flow (OVL-16) and, when the pull succeeded, rebuilds the provenance graph.
- **Actions:** Acadus.PullFromOverleaf
- **Kotlin:** `actions/PullFromOverleafAction.kt`
- **Tests:** none
- **Strings:** `action.pullFromOverleaf`; inline warning
- **VS Code:** Command `acadus.pullFromOverleaf` ("Acadus: Pull from Overleaf") with `withProgress` (cancellable), also in the explorer context menu of the manuscript folder and the Overview block link "Pull".
- **Acceptance:** Not connected: warning text above. Connected with a remote change: progress notification, then "1 file(s) updated from Overleaf." (OVL-16 summary) and the Provenance view reflects new bindings.
- **Owner:** E1
- **Plan status:** Same

### OVL-15 Push command
- **Feature:** **Push to Overleaf** (`Acadus.PushToOverleaf`) shows the same not-connected warning. Otherwise it runs OVL-09 as a cancellable background task titled "Push to Overleaf". While the result is a success with conflicts it shows the conflict review on the UI thread (OVL-16, waiting for it) and runs `push` again, up to 5 rounds. Then on the UI thread: a failed result shows the error dialog, a success shows the summary and rebuilds the provenance graph.
- **Actions:** Acadus.PushToOverleaf
- **Kotlin:** `actions/PushToOverleafAction.kt`
- **Tests:** none (the adapter loop is covered by `OverleafSyncAdapterTest`)
- **Strings:** `action.pushToOverleaf`
- **VS Code:** Command `acadus.pushToOverleaf` ("Acadus: Push to Overleaf"). Plan note: the MCP tool asks the user before pushing; the UI command does not ask (the Kotlin action does not confirm).
- **Acceptance:** With a local change: push finishes and the summary dialog appears. With a conflicting change: the review opens, after Apply the push runs again and succeeds. After 5 conflict rounds the loop stops and shows the summary of the last result.
- **Owner:** E1
- **Plan status:** Same

### OVL-16 Conflict review, summary and error dialogs
- **Feature:** `OverleafConflictFlow.run(result)`: a failed result shows an error dialog titled "Acadus: Overleaf Sync Failed" with the error (or "Unknown error"); a success first reviews conflicts (if any) and then shows an info dialog titled "Acadus: Overleaf Sync" with "<N> file(s) updated from Overleaf." followed by " <M> conflict(s) reviewed." when there were conflicts. The review is one batched partial-accept review for all conflicting files (candidates keyed by relative path, current = local text, incoming = remote text): the local content is an editable diff side, the remote content a read-only reference, and per-hunk transfer arrows move hunks across; a file added or removed entirely on one side has an accept checkbox ("Add this file" or "Delete this file"). Result per path: both sides present, the edited local text; local missing, the remote text if its box is checked else none (null); remote missing, deletion if its box is checked else the local text. Dialog title "Acadus: Review Changes", OK button "Apply Selected Changes", Cancel "Discard" (Discard keeps everything local and writes nothing). After OK the results go to OVL-10.
- **Kotlin:** `ui/OverleafConflictFlow.kt`, `ui/PartialAcceptDiffDialog.kt`, `ui/PartialAcceptDiffPanel.kt`, `ui/DiffCandidate.kt`
- **Tests:** none
- **Strings:** inline literals (quoted above); instruction line in the panel: "For modified files, use the diff viewer's own transfer arrows to pull in exactly the hunks you want on the left (current) side, nothing outside what you pull in is applied." (the Kotlin text has a dash where the port uses a comma; record it)
- **VS Code:** Shared review editor (E5), the same one used by `.bib` conflicts, rewrites and template migration. The same semantics for `results()` (see `rewrites.md`).
- **Acceptance:** Create a conflict on `main.tex` and a remote-only deletion of `notes.txt`: the review lists `[~] main.tex` and `[-] notes.txt`; apply with the box unchecked: `notes.txt` stays; edit the local side of `main.tex`: after Apply the file equals the edited text. Discard: files unchanged on disk and the next Push sends the local versions.
- **Owner:** E5
- **Plan status:** Same

### OVL-17 Overleaf settings group and Sync now
- **Feature:** Collapsible group "Overleaf Sync" with **Overleaf git URL** (normalized on Apply), **Git token** (password field, loaded from the stored token for the URL, else the default token, on a background thread; saved only when edited and a URL is set), **Auto-pull interval (minutes, 0 = manual only)** (integer 0 to 1440), and **Sync now** ("Pulls from Overleaf immediately; review any conflicts found."), which warns "Enter an Overleaf git URL first." (title "Acadus: Overleaf sync") when the field is blank and otherwise pulls with a non-cancellable progress and runs the conflict flow.
- **Kotlin:** `settings/AcadusConfigurable.kt`
- **Tests:** none
- **Strings:** `settings.overleaf.group`, `settings.overleaf.remoteUrl`, `settings.overleaf.token`, `settings.overleaf.autoPull`
- **VS Code:** Workspace settings for URL and interval (see `settings.md`; token and Sync now are commands: `acadus.connectOverleaf` and `acadus.pullFromOverleaf`).
- **Acceptance:** Set the interval to 2000: validation rejects it (maximum 1440). Set the URL to a bare id: the stored value is the normalized URL.
- **Owner:** E1
- **Plan status:** Changed

### OVL-18 Manuscript folder submenu
- **Feature:** In the Project view, right-clicking the manuscript root folder shows an "Acadus" submenu containing Connect to Overleaf…, Pull from Overleaf, Push to Overleaf, a separator, Regenerate All Stale Artifacts and Check Citations (ARS). The submenu is visible only for a directory whose project-relative path equals the **Manuscript root** setting with surrounding `/` trimmed (default `paper`); it is hidden for every other folder and when the setting is `/` or empty after trimming.
- **Actions:** Acadus.ConnectOverleaf, Acadus.PullFromOverleaf, Acadus.PushToOverleaf, Acadus.RegenerateAllStale, Acadus.CheckCitations
- **Kotlin:** `actions/ManuscriptFolderActionGroup.kt`
- **Tests:** none
- **Strings:** group text "Acadus" (inline in `plugin.xml`)
- **VS Code:** `explorer/context` submenu "Acadus" with `when: explorerResourceIsFolder && resourcePath == <manuscript root>`; the manuscript root path is not available in a `when` clause directly, so the extension sets a context key (Proposed: `acadus.manuscriptRootUri`) and uses `resourcePath == acadus.manuscriptRootPath`.
- **Acceptance:** Right-click `paper/`: submenu with five entries. Right-click `scripts/`: no Acadus submenu.
- **Owner:** E1
- **Plan status:** Same

### OVL-19 Overview Overleaf block
- **Feature:** The Overview shows an "Overleaf" block: not connected, "Sync the manuscript with an Overleaf project through git, with conflict review." and link "Connect…"; connected, "Connected to <id>, <not synced yet | last synced at <first 7 chars of the commit>><, pulling every N min.>" (the id is the URL without the `https://git.overleaf.com/` prefix; the text ends with "." when auto-pull is off) and links "Pull" and "Push"; plus "Learn more" to the Overleaf docs page.
- **Kotlin:** `ui/OverviewPanel.kt`
- **Tests:** none
- **Strings:** inline literals (quoted above)
- **VS Code:** Same block in the Overview webview.
- **Acceptance:** Not connected: the explanatory text and "Connect…". Connected and synced: "Connected to 66f0abc, last synced at 1a2b3c4." and Pull and Push links.
- **Owner:** E4
- **Plan status:** Same

### OVL-20 Agent tools for Overleaf
- **Feature:** `acadus_overleaf_connect`, `acadus_overleaf_pull`, `acadus_overleaf_push`, `acadus_overleaf_show_conflict`, `acadus_overleaf_resolve_conflicts` mirror connect, pull, push and conflict review. A push asks the user first (Acadus's own prompt). Pending conflicts for the tools live in memory in `AcadusMcpSession` and are lost on restart.
- **Kotlin:** `mcp/OverleafToolset.kt`, `mcp/AcadusMcpSession.kt`
- **Tests:** `AcadusMcpOpsTest`, `AcadusMcpToolRegistrationTest`, `McpBraveModeTest`
- **Strings:** see `mcp-tools.json`
- **VS Code:** See `agents.md` (propose/apply pair, confirmation, brave mode).
- **Acceptance:** `agents.md` acceptance for the Overleaf toolset, using the same temp bare repo fixture as OVL-07.
- **Owner:** E7
- **Plan status:** Same

## Unclear behaviour

- `adapters/OverleafSyncAdapter.kt` `snapshotAtCommit`: base files are hashed after decoding git's output as text, so a binary file's base hash may not equal its byte hash; the code comment says the effect is a spurious update at worst. A faithful port needs the same decoding to keep identical behaviour on binary files, or a documented difference.
- `settings/AcadusConfigurable.kt` `syncNow`: "Sync now" pulls using the saved remote URL (the adapter reads project state) while the "enter a URL first" check looks at the unsaved field, so with an unsaved URL it can pull from the previous remote or fail with "Overleaf is not connected".
- `actions/ConnectOverleafAction.kt`: when the dialog's token is blank and no default token exists, `storeToken(url, null)` deletes a token already stored for that URL, because blank maps to delete. Whether re-connecting is meant to clear the token was not stated.
- `startup/AcadusStartupActivity.kt`: whether auto-pull also runs once at startup is not stated in the docs; the code waits one interval.
