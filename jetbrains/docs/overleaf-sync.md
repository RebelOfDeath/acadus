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

Push excludes LaTeX build artifacts (`.pdf`, `.aux`, `.log`, `.fls`, `.fdb_latexmk`,
`.synctex.gz`) automatically. If the manuscript references files outside the manuscript root
(e.g. a shared `figures/` directory via a relative `\includegraphics` path), the sync root widens
to their common ancestor so those references still resolve on Overleaf's flat project layout.

### Automatic pulling

Set **Auto-pull every N minutes** (0–1440, 0 = disabled) in **Settings → Tools → Acadus →
Overleaf** to periodically pull in the background. A **Sync now** button in the same settings
group pulls immediately.

## Conflict resolution

If both sides changed the same file since the last sync, Acadus shows a per-file dialog with the
local and remote content side by side:

- **Accept** — overwrites the local file with the remote version.
- **Cancel** — keeps the local version; it goes out on your next push, and the conflict won't
  resurface for that file until it changes again on either side.

Files that are new locally, or changed only remotely, sync automatically without a prompt.

## Tool window

The Acadus tool window's **Overleaf** tab shows sync status and lets you trigger pull/push
without going through the Tools menu.
