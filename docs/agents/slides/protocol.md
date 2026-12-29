---
title: Slide editor protocol
order: 300
description: The messages between the slide editor page and its host, and the rules of an editing session.
section: Slide editor
---

The page and the host talk through the messages of `vscode/packages/webview-ui/src/slides/protocol.ts`. VS Code and JetBrains implement the same set. All offsets are UTF-16 units into the document, whose lines end in `\n` in the messages.

The host owns the document, its undo history, the disk and TeX. The page owns the model of the deck, the canvas, the selection and the PowerPoint file.

## Requests from the page

| Request | Parameters | Result |
|---|---|---|
| `applyChanges` | `baseVersion`, `changes` (ranges with text, which do not overlap), `label` | `{ok: true, version}`, or `{ok: false, stale, reason}` |
| `compile` | `source` (the marked copy), `scope`: `slide`, `deck` or `layer`, and an optional `lane` | `pdfBase64`, `marks`, `overfull` and the duration, or `no-tex`, `cancelled` or `failed` with problems, the log and the pages TeX made in spite of the errors |
| `importImage` | `name`, `mimeType`, `dataBase64` | The imported image, `needsRaster`, or a reason |
| `pickImages` | none | One result for each chosen file, empty when cancelled |
| `importUris` | `uris` | One result for each file |
| `readImage` | `name` | An included PNG or JPEG as it is on disk, else null |
| `listTemplates` | none | `id`, `name`, `description`, `origin`, `preview`, `missing` packages |
| `applyTemplate` | `id` | As `applyChanges` |
| `saveTemplate`, `addTemplate` | none | The new template, or null when cancelled |
| `saveFile` | `suggestedName`, `extension` (`pptx` or `pdf`), `dataBase64` | False when cancelled |
| `present` | `html` | False when no browser could be opened |
| `iconStatus`, `searchIcons`, `setOnlineIcons`, `changeIconPack` | as in the [diagram editor](../diagrams/protocol.md) | as there |

## Events from the host

| Event | Content |
|---|---|
| `open` | Source, version, title, preamble of the file that inputs this one, `editable`, settings, values, slide to show |
| `document` | Source, version and preamble after any change |
| `values` | The generated values with their freshness |
| `filesChanged` | An image, a style or another file that TeX reads changed |
| `sourceSelection` | The cursor moved in the source |
| `settings` | Snap, grid and notes |
| `showDialog` | `export` or `present`, for a command of the host. Sent after `open`. Only VS Code sends it |

## Notifications from the page

`ready`, `selection` (the slide and the ranges of the selected elements), `openSource`, `editDiagram` (open the diagram editor on a picture), `undo`, `redo`, `setSettings`, `exported` (with the report) and `error`.

## Session rules

- **One change for each action.** A drag writes when it ends. Arrow keys in a row, and typing in one text field, become one change. Each change is one undo step with its label.
- **Stale changes are refused.** The host compares `baseVersion` with the current version and sends the new document when they differ. The page then runs its operations again on the new text, or drops them with a message when the element is gone.
- **Ids are positions.** The page finds the selected elements again after a change through the position and the text of their source.
- **Scopes of a compile.** A newer request cancels an older one of the same scope and `lane`. `slide` uses the auxiliary files of the last `deck`. `layer` is one pass of an export: the full deck, the theme without the elements, or the elements without the theme.
- **Marked copies are untrusted input to TeX.** The host compiles them in its cache folder under the same limits as the preview, and never writes them to the project.
- **What is hidden in a layer** goes into a PDF layer that is off. The layout stays the same.
