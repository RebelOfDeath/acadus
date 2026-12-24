---
title: Diagram editor protocol
order: 296
description: The messages between the diagram editor page and its host, and the rules of an editing session.
section: Diagram editor
---

The page and the host talk through the messages of `vscode/packages/webview-ui/src/tikz/protocol.ts`. VS Code and JetBrains implement the same set. All offsets are UTF-16 units into the document without the context.

## Requests from the page

| Request | Parameters | Result |
|---|---|---|
| `applyChange` | `baseVersion`, `range`, `text`, `label` | `{ok: true, version}`, or `{ok: false, stale, reason}` |
| `loadGraphics` | `names` | An asset for each name, `missing` or `unsupported` |
| `importImage` | `name`, `mimeType`, `dataBase64` | The imported image, `needsRaster`, or a reason |
| `pickImages` | none | One result per chosen file, empty when cancelled |
| `importUris` | `uris` | One result per file |
| `renderPreview` | `version` | SVG and duration, or `no-tex`, `cancelled` or `failed` with problems |
| `addLibraries` | `libraries` | False when the person declines |
| `iconStatus` | none | `online` and the packs with `installed`. The icon requests are sent only when `open` had `icons: true` |
| `searchIcons` | `query` | `icons` (id, set, license, shape) and `problem` when the search was not complete |
| `setOnlineIcons` | `online` | The new status |
| `changeIconPack` | `id`, `installed` | Downloads or deletes a pack. The new status |
| `exportPicture` | `format` (`pdf`, `svg`, `png`, `tex`) | False when cancelled |

## Events from the host

| Event | Content |
|---|---|
| `open` | Source, version, title, picture index, context, `editable`, settings, paper widths |
| `document` | Source, version and context after any change |
| `sourceSelection` | A range selected in the source editor |
| `graphicsChanged` | Names of image files that changed on disk |
| `settings` | Snap, grid and automatic preview |

## Notifications from the page

`selection` (ranges of the selected elements), `openSource`, `figure` (another picture was chosen), `undo`, `redo` and `setSettings`.

## Session rules

- **Element ids are positions.** The engine's ids belong to one snapshot and shift when statements are added or removed. After an edit the page finds the selected elements again by node name, then by unchanged source text, then by the place where the statement starts.
- **One change per gesture.** A drag shows temporary pictures and sends one `applyChange` when it ends. Each change is one undo step, named by its label.
- **Stale changes are refused.** The host compares `baseVersion` with the current version and sends the new document when they differ. The page applies its action again once. A drag whose source changed under it is cancelled with a message.
- **The host owns the document.** It keeps the undo history, preserves line endings and counts unsaved changes of the preamble. A file without write permission is view only.
- **Moves are checked before they are written.** The session draws the result of every move, resize, nudge, align and distribute and compares it with the request (`packages/tikz-engine/src/moves.ts`). A consistent miss is corrected and tried again. When the element still lands elsewhere, or only a part of it moves, the edit is refused with one sentence and the source is unchanged. Plot data is never moved. The `acadus_tikz_edit` tool has the same check.
- **The context is read only.** Styles defined in the preamble are shown but cannot be edited. An edit that would change the preamble is refused. A missing `\usetikzlibrary` line is added only after the person confirms.
- **Undo in VS Code.** The custom editor uses VS Code's own undo. In a panel, the host focuses the source editor, runs undo and returns to the panel.
- **Selection is shared.** Selecting in the source selects on the canvas, and the other way round.
