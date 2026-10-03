---
title: Overleaf Sync
---

# Overleaf Sync

Overleaf projects are backed by plain git, so Acadus syncs your manuscript root with an Overleaf
project's git remote directly — no separate Overleaf API integration, no extra service.

## Connecting

**Tools → Connect to Overleaf…** (or right-click your manuscript root folder → **Acadus → Connect to Overleaf…**).

- **Overleaf project** — paste the git URL from the Overleaf project menu (**Git**), just the
  project id, or `https://git@git.overleaf.com/<project id>`. All three are normalized to the
  canonical `https://git.overleaf.com/<project id>` form automatically.
- **Git token** — Overleaf's account-level git token (from Overleaf's account settings). Stored
  in the system keychain, never written to a project file.

The connected remote URL and last-synced commit are stored in project settings
(`.idea/acadus.xml`); the token never is.

## Pulling and pushing

- **Tools → Pull from Overleaf** / **Push to Overleaf**
- Or right-click the manuscript root folder → **Acadus → Pull from Overleaf** / **Push to Overleaf**

Sync works through a hidden clone of the Overleaf project in `.acadus/overleaf-shadow/`, which is
added to `.gitignore`. A push first fetches and merges Overleaf's changes; if both sides changed a
file, it stops and shows the conflict review below, and pushes nothing until that is resolved.

Push excludes LaTeX build artifacts automatically: `.aux`, `.log`, `.fls`, `.fdb_latexmk`,
`.synctex.gz`, `.out`, `.toc`, `.lof`, `.lot`, `.bbl`, `.blg`, `.bcf`, `.run.xml`, `.nav`, `.snm`,
`.vrb`, and a `.pdf` that sits next to a `.tex` file of the same name. If the generated values
file or declared figure artifacts live outside the manuscript root, the sync root widens to their
common ancestor so those references still resolve on Overleaf's flat project layout.

The right-click **Acadus** submenu only appears on the folder matching the **Manuscript root**
setting.

### Automatic pulling

Set **Auto-pull interval (minutes, 0 = manual only)**, up to 1440, in the **Overleaf Sync** group of
**Settings → Tools → Acadus** to pull periodically in the background. The interval takes effect
the next time the project opens. A **Sync now** button in the same group pulls immediately.

## Conflict resolution

If both sides changed the same file since the last sync, Acadus shows every conflicting file in
one batched review: the local content is an editable diff side against the remote content as a
read-only reference, so you use the diff viewer's own transfer arrows to pull in exactly the hunks
you want per file — not just a whole-file "keep mine" or "keep theirs" choice. Files with no
meaningful hunk to merge (added or removed entirely on one side) get a plain accept/reject
checkbox instead.

- **Apply Selected Changes** — writes whatever you assembled for each file.
- **Discard** — keeps every file exactly as it is locally; conflicts go out on your next push, and
  won't resurface for a file until it changes again on either side.

Files that are new locally, or changed only remotely, sync automatically without a prompt. See
[Paper Templates](paper-templates.md) for the other pipeline that uses this same review UI.

## Tool window

The Acadus tool window's **Overleaf** tab shows sync status and lets you trigger pull/push
without going through the Tools menu.

## For AI agents

`acadus_overleaf_connect`, `acadus_overleaf_pull` and `acadus_overleaf_push` do the same from an
agent; conflicts are inspected with `acadus_overleaf_show_conflict` and settled with
`acadus_overleaf_resolve_conflicts` (see [Driving Acadus from AI Agents](agent-mcp.md)).
