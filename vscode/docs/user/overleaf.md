# Overleaf

An Overleaf project is backed by a plain git repository, so Acadus syncs the
manuscript with that repository directly, with no Overleaf API and no extra
service. Acadus runs the `git` program on your machine (on the remote machine
in a remote window), so `git` must be on PATH.

## Connecting

**Acadus: Connect to Overleaf…** in the Command Palette, the **Overleaf** line
of the Overview view, or right-click the manuscript root folder in the
Explorer, **Acadus > Connect to Overleaf…**.

<!-- verify: E4 -->

Acadus asks in two input boxes:

| Box | What to enter |
|---|---|
| Overleaf project | The git URL from the Overleaf project menu (**Git**), the bare project id, or `https://git@git.overleaf.com/<project id>`. Each becomes `https://git.overleaf.com/<project id>` |
| Overleaf git token | Overleaf's account-level git token, from the Overleaf account settings. It is kept in VS Code's secret storage (the system keychain) and never written to a project file or a setting. Leave it empty to use the token already stored for this project or for your account |

A pasted URL that carries the token (`https://git:<token>@git.overleaf.com/<id>`)
works too: Acadus keeps the token and drops it from the URL.

The remote URL is the workspace setting `acadus.overleaf.remoteUrl`
(`.vscode/settings.json`) and the last synced commit is kept in the workspace
state; the token never is a setting. Connecting also adds
`.acadus/overleaf-shadow/` to `.gitignore`.

## Pulling and pushing

**Acadus: Pull from Overleaf** and **Acadus: Push to Overleaf**, which the
Command Palette lists once a project is connected, the same entries on the
manuscript root folder's **Acadus** submenu in the Explorer, or the links on
the **Overleaf** line of the Overview view, which also shows the last sync. The
submenu only appears on the folder that matches the `acadus.manuscript.root`
setting. Both commands run under a progress notification with a Cancel button.
A pull ends with `N file(s) updated from Overleaf.`, and a push with
`Push finished. N files changed.` or `Push finished. Nothing had changed.` A
push does not ask for confirmation.

<!-- verify: E4 -->

Sync goes through a hidden clone of the Overleaf project in
`.acadus/overleaf-shadow/`, which is git-ignored. A push first fetches and
merges Overleaf's changes. If both sides changed a file, it sends nothing and
tells you which files are in conflict, with a **Pull from Overleaf** button
that opens the conflict review below.

A push leaves out LaTeX build files: `.aux`, `.log`, `.fls`, `.fdb_latexmk`,
`.synctex.gz`, `.out`, `.toc`, `.lof`, `.lot`, `.bbl`, `.blg`, `.bcf`,
`.run.xml`, `.nav`, `.snm`, `.vrb`, and a `.pdf` next to a `.tex` file of the
same name. When the generated values file or declared figures live outside
the manuscript root, the synced folder widens to their common ancestor, so
those references still resolve in Overleaf's project.

### Pulling automatically

`acadus.overleaf.autoPullMinutes` (0 to 1440, 0 means manual only, workspace
folder scope) pulls in the background. Changing the setting restarts the timer,
and the first pull comes one interval later. A background pull shows no review
and no summary, and skips a tick while another pull or push is running. Run
**Acadus: Pull from Overleaf** to pull at once.

## Conflicts

When both sides changed a file since the last sync, every conflicting file
appears in one tab of the [review editor](templates.md#the-review-editor). Your
local content is the current side and Overleaf's content the incoming side, and
you accept or reject each change, file by file. A file added or removed
entirely on one side has an **Add this file** or **Delete this file** control
instead.

- **Apply Selected Changes** writes what you assembled for each file. Accepting
  nothing keeps your local version of a file, and that version goes out with the
  next push.
- **Discard** writes nothing and leaves the conflicts open. The next pull shows
  them again, and a push sends nothing until they are resolved.

Once a conflict is resolved it does not come back for a file until it changes
again on either side. Files that are new locally, or changed only on Overleaf,
sync without asking. [Templates](templates.md) uses the same review for template
migration.

## For agents

`acadus_overleaf_connect`, `acadus_overleaf_pull`, and `acadus_overleaf_push`
do the same; `acadus_overleaf_show_conflict` shows both sides of a conflict
and `acadus_overleaf_resolve_conflicts` settles it. A push asks you first.
See [Agents](agents.md).

<!-- verify: E7 -->

## Differences from PyCharm

- The token is a VS Code secret and the PyCharm password safe cannot be read, so
  enter the token again when you connect. **Acadus: Import Settings from PyCharm**
  never imports it.
- Project state is split by VS Code's scopes: the URL and interval are workspace
  settings and the last synced commit is workspace state. When VS Code has no
  last synced commit and `.acadus/overleaf-shadow/` has a commit, that commit is
  the base, so a project that PyCharm synced does not start with every file in
  conflict.
- Discard keeps the conflicts open. The plugin moved its base past unresolved
  conflicts, so a later push, or an automatic pull followed by a push, overwrote
  the Overleaf edit without a prompt.
- A push that finds conflicts stops and points to the pull review. The plugin
  reviews the conflicts inside the push and pushes again, up to five rounds.
- The review accepts or rejects each change. It has no editable side, so edit the
  file afterwards to merge by hand.
- Git runs with terminal prompts off, so a missing or wrong token fails at once
  with an error that does not contain the token. Folders reached through symbolic
  links are not entered.
- The auto-pull timer follows later changes of the setting, and there is no **Sync
  now** button: use the pull command.
- In an untrusted workspace Acadus starts no programs, so nothing syncs until you
  trust the workspace.
