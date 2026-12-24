---
title: Overleaf git sync
order: 190
description: Connecting an Overleaf project through its git bridge, the shadow copy, the three-way compare, conflict review, excluded files, tokens and the differences between the IDEs.
section: Manuscript
---

An Overleaf project is backed by a plain git repository, so Acadus syncs the manuscript with that repository directly, with no Overleaf API and no extra service. Acadus runs the `git` program on your machine (on the remote machine in a remote VS Code window), so `git` must be on `PATH`.

## Connecting

Start from **Tools > Acadus > Connect to Overleaf...** (PyCharm) or **Acadus: Connect to Overleaf...** (VS Code, `acadus.connectOverleaf`), from the **Overleaf** line of the Overview, or from the **Acadus > Connect to Overleaf...** entry of the manuscript root folder's context menu. The Initialize dialog can start it too.

| Field | What to enter |
|---|---|
| Overleaf project | The git URL from the Overleaf project menu (**Git**), the bare project id, or `https://git@git.overleaf.com/<project id>`. Each becomes `https://git.overleaf.com/<project id>` |
| Git token | Overleaf's account-level git token, from the Overleaf account settings. It is kept in the IDE's secret store and never written to a project file or a setting. In VS Code, leaving the box empty reuses the token already stored for this project, or for your account |

A pasted URL that carries the token (`https://git:<token>@git.overleaf.com/<id>`) works in VS Code too. Acadus keeps the token and drops it from the URL.

Where the pieces are kept:

| | PyCharm | VS Code |
|---|---|---|
| Remote URL | `.idea/acadus.xml` | `acadus.overleaf.remoteUrl`, a folder setting in `.vscode/settings.json` |
| Last synced commit | `.idea/acadus.xml` | Workspace state `acadus.overleaf.lastSyncedCommit` |
| Token | PasswordSafe key `acadus.overleaf.token:<remote URL>`, and `acadus.overleaf.token:default` for the account-level token | Secret storage, same key names |

Connecting also adds `.acadus/overleaf-shadow/` to `.gitignore`. The tokens of the two IDEs are separate, and **Import Settings from PyCharm** never imports one (see [PyCharm and VS Code](../ide/pycharm-and-vscode.md)).

The token reaches `git` through the environment variable `ACADUS_OVERLEAF_TOKEN` and an inline credential helper that first clears every configured helper. Git runs with `GIT_TERMINAL_PROMPT=0`, so a missing or wrong token fails at once with an error that does not contain the token. The token for a sync is taken in this order: one given explicitly, one embedded in a pasted URL, the one stored for this remote, then the account default.

## Pulling and pushing

| Action | PyCharm | VS Code |
|---|---|---|
| Pull | **Tools > Acadus > Pull from Overleaf** | **Acadus: Pull from Overleaf** (`acadus.pullFromOverleaf`) |
| Push | **Tools > Acadus > Push to Overleaf** | **Acadus: Push to Overleaf** (`acadus.pushToOverleaf`) |

Both are also in the manuscript root folder's **Acadus** submenu (which appears only on the folder that matches the manuscript root setting) and as links on the **Overleaf** line of the Overview, which also shows the commit of the last sync. In VS Code the commands appear in the Command Palette once a project is connected, and run under a progress notification with a **Cancel** button. A push does not ask for confirmation.

Result messages: `Pulling from Overleaf...`, `Pushing to Overleaf...`, `N file(s) updated from Overleaf.`, `Push finished. N files changed.`, `Push finished. Nothing had changed.` and `Overleaf is not connected`.

### How a sync works

Sync goes through a hidden clone of the Overleaf project in `.acadus/overleaf-shadow/` (remote `https://git.overleaf.com/<id>`, branch `main`). It is git-ignored. Acadus fetches with `main:refs/remotes/origin/main --force` and pushes `HEAD:main`, with the commit message `Acadus sync` and committer `acadus@local` ("Acadus").

The clone only holds copies of synced files, so every sync starts by putting it back in a clean state. Acadus removes a stale `index.lock`, aborts a merge, rebase, cherry-pick or revert that was left open, resets the clone to its last commit and deletes untracked files in it. A push that was interrupted between staging and commit therefore no longer breaks the next pull or push, and you never need to delete the folder by hand. Your own files are not touched. If git cannot reset the clone, Acadus deletes it and creates it again. The next sync then has no base, which reports differences as conflicts and never deletes anything.

For every file Acadus compares three versions: the project, Overleaf's latest, and the base, which is the commit of the last conflict-free sync. The comparison uses git blob ids and file bytes, so a binary file that is unchanged on Overleaf and edited only locally counts as a local change, not as a conflict.

| Project vs base | Overleaf vs base | Result |
|---|---|---|
| Same | Same | Skipped |
| Changed | Same | The project file goes out with the next push |
| Same | Changed | A pull copies the Overleaf version in |
| Changed | Changed, and different from each other | Conflict |
| Added or removed on one side only | Unchanged | Synced without asking |

VS Code keeps the base in workspace state. When none is stored and no conflict marker (`.git/acadus-conflicts-open` in the shadow clone) exists, it uses the HEAD of the shadow clone, so a project that PyCharm synced does not start with every file in conflict. The base does not move past an unresolved conflict.

A push first fetches and merges Overleaf's changes. If both sides changed a file, nothing is pushed. VS Code says `Nothing was pushed: N file(s) changed both here and on Overleaf (...). Run "Acadus: Pull from Overleaf" to review and resolve ...`, with a **Pull from Overleaf** button that opens the review. PyCharm opens the conflict review inside the push and pushes again after you apply it, for up to five rounds. If a collaborator pushes to Overleaf while the push is in progress, Acadus retries up to three times, and then reports `A collaborator pushed to Overleaf while this push was in progress, and retrying didn't resolve it. Please try Push again.`

### Which files sync

The sync root is the manuscript root folder. When the generated values file or declared figures live outside it, the synced folder widens to their common ancestor, so those references still resolve in the Overleaf project.

When the sync root is wider than the manuscript folder, a file of the Overleaf project outside the manuscript folder (for example `README.txt` in the project root) takes part in the sync as soon as it exists locally. It is preserved and is not deleted on Overleaf by a later push. A file you delete locally after a sync is still removed on Overleaf by the next push.

A change of the sync root makes the paths of the stored base mean other files. Acadus records the root of the base in `.git/acadus-sync-root` inside the shadow clone. When the root differs, the next sync compares without a base, which deletes nothing and reports a difference as a conflict. A push leaves out LaTeX build files:

`.aux`, `.log`, `.fls`, `.fdb_latexmk`, `.synctex.gz`, `.out`, `.toc`, `.lof`, `.lot`, `.bbl`, `.blg`, `.bcf`, `.run.xml`, `.nav`, `.snm`, `.vrb`, and a `.pdf` next to a `.tex` file of the same name.

The `.git` folder and the `.acadus/` folder are never synced, and folders reached through symbolic links are not entered. `.acadus/` matters when the manuscript root is the project folder. A file of the Overleaf project under `.acadus/` is not pulled, and the next push removes it from Overleaf.

### Pulling automatically

The auto-pull interval (**Auto-pull interval (minutes, 0 = manual only)**, `acadus.overleaf.autoPullMinutes`; 0 to 1440, default 0) pulls in the background.

| | PyCharm | VS Code |
|---|---|---|
| When a change applies | The next time the project opens | At once. Changing the setting restarts the timer, and the first pull comes one interval later |
| Manual pull | The **Sync now** button next to the setting | **Acadus: Pull from Overleaf** |
| Overlap | | A tick is skipped while another pull or push runs |

A background pull shows no review and no summary.

## Conflicts

When both sides changed a file since the last sync, every conflicting text file appears in one review. A file added or removed entirely on one side has an accept control instead (**Add this file** or **Delete this file** in VS Code).

| | PyCharm | VS Code |
|---|---|---|
| Review | A diff per file. The local content is an editable side, the Overleaf content a read-only reference, and the transfer arrows pull in the hunks you want | One review editor tab for all conflicts. The local content is the current side and Overleaf's the incoming side, and each change is accepted or rejected. There is no editable side, so edit the file afterwards to merge by hand |
| **Apply Selected Changes** | Writes what you assembled for each file | Writes what you assembled. Accepting nothing keeps your local version, which goes out with the next push |
| **Discard** | Keeps every file as it is locally. Your version goes out with the next push, and the conflict does not return for a file until it changes again on either side | Writes nothing and leaves the conflicts open. The next pull shows them again, and a push sends nothing until they are resolved |

The review editor of VS Code is described in [LaTeX and templates](latex-and-templates.md#the-review), and template migration uses the same review. A resolved conflict does not come back for a file until it changes again on either side.

![The review editor in VS Code](../../images/vscode/review/review-side-by-side-light.png)

The VS Code behavior on Discard and on push is intentional. The plugin moved its base past unresolved conflicts, so a later push, or an automatic pull followed by a push, could overwrite the Overleaf edit without a prompt.

### Binary files

A binary file that changed on both sides is never decoded as text and never shown in the text review. A file counts as binary when it has a known binary extension (images, PDF, archives, office documents, fonts, audio and video, data files such as `.npy` or `.parquet`, compiled files), contains a NUL byte, or is not valid UTF-8.

For such a conflict Acadus does this:

1. The local file stays exactly as it is.
2. The Overleaf bytes are saved next to it as `<name>.overleaf.<ext>` (`figs/plot.png` becomes `figs/plot.overleaf.png`; a name without an extension gets `.overleaf`). If that name is already a file of the Overleaf project, a numbered variant such as `plot.overleaf-2.png` is used.
3. The IDE asks per file, with the size of each side, and the file stays open until you decide.

| Choice | Result |
|---|---|
| Keep my version (`keep_local`) | The local file stays, the saved Overleaf copy is deleted, and the next push sends the local file |
| Take the Overleaf version (`take_overleaf`) | The Overleaf bytes replace the local file byte for byte, and the saved copy is deleted |
| Decide later (PyCharm), or closing the question (VS Code) | Both files stay on disk, the conflict stays open, and the next pull reports it again |

While a binary conflict is open, a push sends nothing. VS Code refuses a choice when the shadow clone no longer holds the Overleaf version the conflict was found against, so a stale choice never writes other bytes.

## For agents

| Tool | Does |
|---|---|
| `acadus_overleaf_connect` | Connects a project (the token is set separately with `acadus_set_secret`, names `overleaf_token` or `overleaf_account_token`) |
| `acadus_overleaf_pull` | Pulls |
| `acadus_overleaf_push` | Pushes. It asks the user first unless MCP brave mode is on |
| `acadus_overleaf_show_conflict` | Shows both sides of a conflict. For a binary file it returns the sizes and the saved copy, no content |
| `acadus_overleaf_resolve_conflicts` | Settles the conflicts. A binary file takes `keep_local`, `take_overleaf` or `delete`; `custom` is refused |

A binary conflict appears in the pull and push reports as `{path, existsLocally, existsOnOverleaf, binary: true, overleafCopy}`, and `acadus_overleaf_show_conflict` answers with `binary: true`, `localContent` and `overleafContent` both `null`, `localSize`, `overleafSize` (bytes, `null` when that side has no file) and `overleafCopy` (the saved file, relative to the sync root). A text conflict has none of the extra fields. Both tools answer the same in PyCharm and VS Code.

See [MCP tools](../ide/mcp-tools.md) and [Agents](../ide/agents.md). In an untrusted VS Code workspace Acadus starts no programs, so nothing syncs until the workspace is trusted.

Known problems with this sync are listed in [Troubleshooting](troubleshooting.md#overleaf).

## Overleaf MCP

Overleaf publishes its own MCP server. Figures and non-premium accounts use this git sync, because the MCP server does not carry binary files and is limited to individual premium plans. See [Overleaf MCP](../integrations/overleaf-mcp.md) for how Acadus uses it with Claude Code.
