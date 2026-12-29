---
title: Diagram editor
order: 295
description: How the TikZ diagram editor of VS Code and the JetBrains plugin is built, with its commands, settings, files, programs and security limits.
section: Diagram editor
---

The diagram editor draws a `tikzpicture` on a canvas and writes every change back into the TikZ source. The `.tex` or `.tikz` file is the only stored form of a figure. The guide page [Diagrams](../../guide/diagrams.md) describes what a person does with it. The agent tools are in [MCP tools](../ide/mcp-tools.md#diagrams).

## Parts

| Part | Folder | What it does |
|---|---|---|
| Engine | `vscode/packages/tikz-engine` | Parses TikZ, evaluates it, renders SVG, applies edit actions to the source, describes a picture and checks it. `src/` is the public face and `vendor/` holds code copied from [TikZ Editor](https://github.com/DominikPeters/tikz-editor) by Dominik Peters |
| Page | `vscode/packages/webview-ui/src/tikz` | The canvas, tools, panels and block library. Owns the engine session and the selection |
| VS Code host | `vscode/packages/extension/src/tikz` | Owns the document, undo, the disk and the dialogs |
| Services | `vscode/packages/core/src/tikz` | Preamble of the paper, image files, TeX preview, export and the agent tools |
| JetBrains host | `jetbrains/src/main/kotlin/io/acadus/ui/tikz` | The same page in JCEF, with the same protocol |
| JetBrains services | `jetbrains/src/main/kotlin/io/acadus/engine/tikz` | Kotlin ports of the preamble, image and preview services |

The canvas is an approximation of TeX. The preview compiles the picture with the installed TeX and is the reference for how it prints.

## Data flow

1. The host sends the document text, its version, the picture index and the context to the page.
2. The page's engine session renders the picture. The context is the preamble of the root document, with `\input` definition files and local `.sty` definitions inlined and `\acadusvalue` defined with the current values. It is empty for a document that has its own preamble.
3. A gesture becomes one engine edit action. The page sends the smallest replaced range to the host as `applyChange`.
4. The host checks the version, applies the range as one undo step and returns the new version. Typing in the source, undo and agent edits reach the page as `document` events.

The engine context blanks redefinitions of font size commands and macros that call themselves, because some venue styles define `\small` in terms of `\small`. Offsets and line numbers are unchanged.

## VS Code

Commands: `acadus.tikz.edit` (**Acadus: Edit TikZ Diagram**) and `acadus.tikz.new` (**Acadus: New TikZ Diagram**). A CodeLens **Edit diagram** stands above each picture in `.tex` and `.tikz` files. `acadus.tikz.keyHandled` is a hidden command that keeps VS Code from acting on keys the page uses.

The editor opens beside the source as a panel, which is restored after a window reload. A custom editor, **Acadus Diagram Editor**, is offered for `*.tikz` files through **Reopen Editor With...**. Edit opens the picture at the cursor, else the next one, else the last one. New asks for a name of up to 64 letters, digits, hyphens and underscores, writes `<name>.tikz` in the figures folder, replaces the selection of the open `.tex` file with `\input{...}` and offers `\usepackage{tikz}` when the root document does not load it.

| Setting | Default | Meaning |
|---|---|---|
| `acadus.tikz.codeLens` | true | Show **Edit diagram** above each picture |
| `acadus.tikz.snap` | true | Snap to the grid and to other elements |
| `acadus.tikz.grid` | true | Show the grid |
| `acadus.tikz.autoPreview` | true | Compile with TeX shortly after each change while the preview is shown |

A change made in the page is saved to the user settings.

## JetBrains

The actions are **Edit TikZ Diagram** (`Acadus.Tikz.Edit`) and **New TikZ Diagram** (`Acadus.Tikz.New`). A gutter icon marks each picture. The editor opens in a tab named `<file> (diagram)` in a split next to the source, and the tab is not reopened after a restart. Snap, grid and automatic preview are kept for the whole IDE and changed in the editor. The differences from VS Code are listed in [PyCharm and VS Code](../ide/pycharm-and-vscode.md#diagram-editor).

While the editor has the focus, the plugin gives the canvas its Ctrl or Cmd shortcuts (A, D, G, 0, 1, plus, minus and the brackets), also when the keymap assigns them to an IDE action. While a text field of the page has the focus, undo, redo, select all, copy, cut and paste act in that field and leave the document alone.

Known limits, seen in PyCharm 2025.3.6 in a container on a virtual display and not checked on a desktop:

- A diagram tab that is closed and opened again can show a blank or old picture while the document is correct. Repainting, resizing and re-attaching the browser component did not help. The IDE's Markdown preview, which also uses JCEF, was blank in the same container.
- A few pixels of the selection handles can stay on the canvas after the selected element is removed, until that area is painted again. The page no longer holds the handles.

## Images

PNG, JPG, PDF and SVG files of up to 20 MB can be added, and the type is read from the bytes. The file is copied to the figures folder, which is the first `\graphicspath` folder inside the project, else an existing `figures`, `figs`, `images` or `img` folder near the root document, else `figures/`. An identical file is reused. A different file with the same name gets `-2`, `-3` and so on, and no file is overwritten.

An SVG is converted to PDF with `rsvg-convert`, `inkscape` or `cairosvg`, and the SVG is kept next to it. Without a converter, a file that was pasted or dragged from the file manager is rasterized by the page and added as a PNG. A file from the image dialog or from the VS Code Explorer is refused with a message that names the programs. PDF images are drawn on the canvas through `pdftocairo` or `dvisvgm`, and EPS through `dvisvgm` with Ghostscript.

## Icons

The **Icons** tab, the slide editor and the tools `acadus_tikz_search_icons`, `addIcon` and `acadus_slides_edit` take icons from 19 open icon sets, which hold more than 75,000 icons. The sets and packs are `ICON_SETS` and `ICON_PACKS` in `vscode/packages/core/src/tikz/TikzIconService.ts`, and `TikzIconService.kt` of the JetBrains plugin has the same ones. A test on each side compares them with `vscode/packages/test-fixtures/fixtures/tikz/icon-packs.json`. Acadus ships no icons.

- Online search is off until the person turns it on in the tab. A search then sends the words and the names of the sets to `api.iconify.design`, and loads the drawings of the hits from there. In VS Code an agent that searches while it is off asks for that one call. `acadus` asks through the client that calls it, since brave mode is on there, and a search on the command line goes online without a question. Iconify sets no fixed limit and promises no uptime.
- An offline pack is a group of sets for a field: essentials, software, computing, medicine, geography, academia. A download gets the `@iconify-json/<set>` packages from `cdn.jsdelivr.net`. Packs answer searches without a connection.
- The choice and the packs are in `~/.acadus/icons/` (`settings.json` and `set-<id>.json`), shared by VS Code, the JetBrains IDEs and `acadus`. The JetBrains plugin connects through the IDE, so the IDE's proxy settings apply.

An icon is inserted as TikZ paths, so the paper needs no image, package or font. It is one `scope` with a `shift`, a `color` and an invisible node of its size, whose name arrows can use. A comment gives its id, set and license:

```latex
\begin{scope}[shift={(3,0)}, color=black] % Icon lucide:mail (Lucide, ISC license)
  \node[rectangle, draw=none, fill=none, inner sep=0pt, minimum width=1cm, minimum height=1cm] (mail) at (0,0) {};
  \path[draw, line width=2.37pt, ...] ...;
\end{scope}
```

The tools find an icon by this form, so an icon edited by hand can become an ordinary group. An icon with a gradient, a mask or text, or with more than 30,000 characters of paths, cannot be drawn this way and is left out of the results. The sets have permissive licenses. A logo can also be a trademark of its owner.

## Preview and export

The preview compiles one picture with the paper's preamble. SVG comes from `latex` and `dvisvgm` when the picture allows it, else from `pdflatex`, `lualatex` or `xelatex` with `pdftocairo` or `dvisvgm`. PNG export is 300 dpi with a transparent background and needs `pdftocairo`. A compile has a time limit of 60 seconds, a newer preview of the same file cancels the older one, and at most five problems are mapped to document lines. A missing program is reported with its name. Export writes PDF, SVG, PNG or a standalone `.tex` file to a place the person chooses, and refuses to overwrite the source.

## Security

- TeX runs with `-no-shell-escape`, `-halt-on-error` and a time limit. TeX can still read files according to its own configuration.
- Images are written only inside the project. Symbolic links are resolved first, and file names are reduced to letters, digits, hyphens and underscores.
- SVG images with external references are refused.
- The page's Content Security Policy has `default-src 'none'`, nonce scripts and `'wasm-unsafe-eval'` for the text shaper, with no `unsafe-eval`. The canvas removes `script`, `foreignObject`, `iframe`, event attributes and outside links from the engine's SVG. The preview is shown through an image element.
- Messages from the page are untrusted. The host checks ranges and versions, and URIs that are dropped on the canvas are read only from the folders of the window (VS Code) or the project (JetBrains).
- In an untrusted VS Code workspace or JetBrains project no program is run.
- The page opens no network connection and calls no model. The host connects only for the [icons](#icons), after the person turned online search on or chose a pack to download. The body of an icon is parsed as shapes, and scripts, events, links and TeX in it are refused. In JetBrains the page is served from `https://acadus-tikz.invalid` by a request handler, and other requests are blocked.

## See also

- [Protocol and session rules](protocol.md)
- [Tests and updating the engine](development.md)
