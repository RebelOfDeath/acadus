---
title: Diagrams
order: 5.5
description: Draw and edit TikZ figures on a canvas, with the TikZ source as the only file.
section: Use
---

# Diagrams

The diagram editor shows a `tikzpicture` on a canvas, in VS Code and in JetBrains IDEs. You draw and move things with the mouse, and every change is written back into the TikZ source. There is no other file format, so you can switch between the source and the canvas at any time.

![The diagram editor with a node selected and its properties in the side panel](../images/vscode/diagrams/diagram-editor.png)

The canvas is drawn by the editor's own engine and is an approximation. The **TeX** preview compiles the picture with your TeX installation and is the reference. Check it before you trust a line break, a spacing or a font.

## Open or create one

In VS Code, click **Edit diagram** above a `tikzpicture` in a `.tex` or `.tikz` file, or run **Acadus: Edit TikZ Diagram**. The editor opens beside the source. A `.tikz` file can also be opened with **Reopen Editor With...** and **Acadus Diagram Editor**.

**Acadus: New TikZ Diagram** asks for a name, creates `<name>.tikz` in your figures folder and puts `\input` at the cursor of the open `.tex` file. If the paper does not load `tikz`, it offers to add it.

The editor reads the preamble of your paper, so the macros, colors and styles defined there apply in the canvas and in the preview.

## Draw and connect

Pick a tool in the left rail: box, ellipse, text, arrow, line, connect, path or freehand. An arrow attaches to the nodes it starts and ends on, and **Connect** draws from one node to another. Hold Shift for a square, a circle or 45 degree steps.

Drag to move, use the handles to resize or rotate, and double-click a node to edit its text. Snapping and the grid can be turned off in the rail. Ctrl or Cmd while dragging ignores snapping.

The **Layers** tab lists the elements in drawing order, where you can reorder and group them.

## Color and style

The side panel is open when you open a diagram. The button at the right end of the top bar closes it and brings it back.

To color one element:

1. Click it and open the **Design** tab.
2. Under **Fill**, click the box next to **Fill color**. **Stroke color** and **Text color** work the same way.
3. Pick a color, choose any other with **Custom**, or type TikZ notation such as `blue!20`. The strength slider makes a named color lighter or darker.

To color every element that shares a style, set **Edit** to **Shared styles** first. To recolor the whole figure, click an empty part of the canvas and choose a **Palette** in the **Design** tab. A palette changes the styles that blocks brought in, so the choice appears once the picture has a block.

With nothing selected, the **Design** tab is about the whole picture: its size against the column or text width of your paper, the scale, the named styles and the color palette. With something selected, it shows that element. You can change **This element**, or a named style so that every element using it changes together. Styles defined in the preamble of the paper are shown read only.

## Blocks and starter figures

The **Blocks** tab has groups, connectors, boxes, small charts and tables, machine learning and software blocks, icons, and whole starter figures sized for a text block or a column. Search it, click a block to insert it in the middle of the view, or drag it into place. A block brings the styles it needs into the picture's options, and the editor asks before it adds a missing `\usetikzlibrary` line.

![The block library](../images/vscode/diagrams/diagram-blocks.png)

## Icons and logos

In VS Code the **Icons** tab searches more than 75,000 open icons and logos. Click one to insert it as TikZ paths, so your paper needs no image file or package. You can move it as one piece, set its color and connect arrows to it. The source gets a comment with the set and its license.

Nothing is searched online until you click **Turn on online search**, which sends your search words to api.iconify.design. An agent that uses the `acadus` command can search online without that setting, after its own app asks you. To work without a connection, download an offline pack for your field: essentials, software, computing, medicine, geography or academia.

Take the icons of one figure from one set, so that they look alike. Logos can be trademarks of their owners. The JetBrains plugin does not have this tab yet.

## Images

Add PNG, JPG, PDF or SVG files with the image button, by dropping them on the canvas, or by pasting. The file is copied into the project's figures folder and included with `\includegraphics`. To drag from the VS Code Explorer, hold Shift while you drop.

An SVG is converted to PDF for TeX, which needs `rsvg-convert`, Inkscape or `cairosvg`. Without one, an SVG that you drag from your file manager or paste is added as a PNG, and the image button and the Explorer refuse it.

## Preview and export

**Both** shows the canvas next to the compiled picture. With **Automatic** checked, the preview updates shortly after each change. TeX errors are listed with their line. **Export** writes PDF, SVG, PNG or a standalone `.tex` file.

![The canvas beside the picture compiled by TeX](../images/vscode/diagrams/diagram-preview.png)

## What to install

| For | You need |
|---|---|
| Drawing and editing | Nothing beyond the extension or plugin |
| TeX preview and export | A TeX distribution such as TeX Live or MacTeX, with `dvisvgm` |
| PNG export | `pdftocairo` (part of poppler) |
| SVG images | `rsvg-convert`, Inkscape or `cairosvg` |
| PDF images on the canvas | `pdftocairo` or `dvisvgm` |

Without TeX the canvas still works and the preview says which program it could not find. A PDF image that the canvas cannot draw is still included by TeX. In a folder that VS Code does not trust, and in an untrusted JetBrains project, no program is run.

## What the canvas cannot show

Some TikZ code has no drawing in the canvas, or only a partial one. The editor lists it above the picture, with **Show in source**. Such code stays in your file, and the TeX preview shows its result. A `\foreach` loop is moved or deleted as a whole.

Before a move is written, the editor checks that the element lands where you dropped it. When it cannot, the source stays as it was and a message says why. Matrix cells, tree children, plot data and arrows that only join nodes have no position of their own, so change their node or edit the source.

## Ask a coding agent

Claude Code and Codex have the `acadus:tikz-diagrams` skill, which makes and fixes figures using tools that report sizes, overlaps and small text. In VS Code the tools come with the extension. With the `acadus` command line they need a second package:

```sh
npm install -g @acadus-io/cli @acadus-io/tikz
```

If you do not know yet how a figure should look, ask for options, for example "read the code and show me three options for an overview figure". The `acadus:figure-options` skill lists the parts of your method and asks you to check them. It then draws different layouts with the drawings of the **Blocks** tab, such as networks, tables and search grids, and puts them on one PDF at printed size. The figure goes into the paper after you choose one.

The JetBrains plugin has no diagram tools for agents. See the [tool reference](../agents/ide/mcp-tools.md#diagrams).

## Keyboard shortcuts

These work when the canvas has the focus. Use Cmd in place of Ctrl on a Mac.

| Keys | Action |
|---|---|
| V, H | Select, pan |
| R, O, T | Box, ellipse, text |
| A, L, C, P, B | Arrow, line, connect, path, freehand |
| Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y | Undo, redo |
| Ctrl+C, X, V, D | Copy, cut, paste, duplicate |
| Ctrl+A | Select all |
| Ctrl+G, Ctrl+Shift+G | Group, ungroup |
| `]`, `[` (with Shift) | One step forward or back (to the front or back) |
| Arrow keys (with Shift) | Move by 0.1 cm (1 cm) |
| Enter, Escape | Edit text or finish a path, cancel |
| Ctrl+0, Ctrl+1, Ctrl+`=`, Ctrl+`-` | Fit, 100%, zoom in, zoom out |
| Shift+1, Shift+2 | Fit the picture, fit the selection |

Scroll to pan, scroll with Ctrl to zoom, and hold Space to drag the view.

## In JetBrains IDEs

Click the icon in the gutter next to `\begin{tikzpicture}`, or use **Edit TikZ Diagram** and **New TikZ Diagram**. The editor opens in a tab next to the source. It needs an IDE with the embedded browser (JCEF). To add an image, use the image button, because a file dragged from the Project view opens in a tab. The canvas, the preview and the shortcuts are the same page as in VS Code. The diagram tab is not reopened after a restart.

## Credit

The engine that reads and draws TikZ comes from [TikZ Editor](https://github.com/DominikPeters/tikz-editor) by Dominik Peters, used under the MIT license.

## Next

- [Manuscript](manuscript.md)
- [AI agents](ai-agents.md)

Full reference: [diagram editor](../agents/diagrams/overview.md)
