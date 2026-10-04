# Overleaf

An Overleaf project is backed by a plain git repository, so Acadus syncs the
manuscript with that repository directly, with no Overleaf API and no extra
service.

## Connecting

**Tools > Acadus > Connect to Overleaf…**, the **Overleaf** line of the tool
window's Overview, or right-click the manuscript root folder,
**Acadus > Connect to Overleaf…**.

| Field | What to enter |
|---|---|
| Overleaf project | The git URL from the Overleaf project menu (**Git**), the bare project id, or `https://git@git.overleaf.com/<project id>`. Each becomes `https://git.overleaf.com/<project id>` |
| Git token | Overleaf's account-level git token, from the Overleaf account settings. It is kept in the system keychain and never written to a project file |

The remote URL and the last synced commit are project settings
(`.idea/acadus.xml`); the token never is.

## Pulling and pushing

**Tools > Acadus > Pull from Overleaf** and **Push to Overleaf**, the same
entries on the manuscript root folder's **Acadus** submenu, or the links on the
**Overleaf** line of the tool window's Overview, which also shows the last
sync. The submenu only appears on the folder that matches the
**Manuscript root** setting.

Sync goes through a hidden clone of the Overleaf project in
`.acadus/overleaf-shadow/`, which is git-ignored. A push first fetches and
merges Overleaf's changes; if both sides changed a file, it stops, shows the
conflict review below, and pushes nothing until that is settled.

A push leaves out LaTeX build files: `.aux`, `.log`, `.fls`, `.fdb_latexmk`,
`.synctex.gz`, `.out`, `.toc`, `.lof`, `.lot`, `.bbl`, `.blg`, `.bcf`,
`.run.xml`, `.nav`, `.snm`, `.vrb`, and a `.pdf` next to a `.tex` file of the
same name. When the generated values file or declared figures live outside
the manuscript root, the synced folder widens to their common ancestor, so
those references still resolve in Overleaf's project.

### Pulling automatically

**Auto-pull interval (minutes, 0 = manual only)**, up to 1440, in
**Settings > Tools > Acadus > Overleaf Sync**, pulls in the background. It
takes effect the next time the project opens. **Sync now** next to it pulls
at once.

## Conflicts

When both sides changed a file since the last sync, every conflicting file
appears in one review. The local content is an editable side of a diff, the
remote content a read-only reference, and the diff viewer's transfer arrows
pull in the hunks you want, file by file. A file added or removed entirely on
one side gets an accept checkbox instead.

- **Apply Selected Changes** writes what you assembled for each file.
- **Discard** keeps every file as it is locally. Your version goes out with
  the next push, and the conflict does not come back for a file until it
  changes again on either side.

Files that are new locally, or changed only on Overleaf, sync without asking.
[Templates](templates.md) uses the same review for template migration.

## For agents

`acadus_overleaf_connect`, `acadus_overleaf_pull`, and `acadus_overleaf_push`
do the same; `acadus_overleaf_show_conflict` shows both sides of a conflict
and `acadus_overleaf_resolve_conflicts` settles it. A push asks you first.
See [Agents](agents.md).
