---
title: Decks in LaTeX
order: 299
description: What the slide editor reads in a Beamer file, how free placement, overlays, values and themes are written, and what each edit operation does.
section: Slide editor
---

The engine in `vscode/packages/slides` turns a `.tex` file into slides and elements, and turns operations into changes of the text. The editor page and the agent tools use the same operations. The file stays ordinary Beamer code that compiles without Acadus. Code the engine does not know is kept as it is.

## Which files are decks

A file is a deck when its document class is `beamer`, or when it has a `frame` and no preamble of its own, such as a part that another file inputs with `\input`. Slides are numbered from 0 in the order of the source. A `\maketitle` outside a frame counts as a slide and becomes a frame with `\titlepage` when it is edited.

A deck beside the manuscript, for example `slides/talk.tex`, is a document of its own. Acadus compiles it by itself and does not take it for the root document of the paper.

## Elements

Each element has an id `<slide>/<path>`, for example `3/0`, or `3/1.0` for the first element of the second column. The ids `3/title` and `3/subtitle` stand for the titles. An id is a position in one state of the file, so read ids again after an edit.

| Kind | Source |
|---|---|
| `text` | A paragraph |
| `list` | `itemize`, `enumerate` or `description`, with its nested lists |
| `image` | `\includegraphics`, also inside `center` or `figure` |
| `tikz` | `tikzpicture` or `\tikz`. Its number is the one of the [diagram editor](../diagrams/overview.md) |
| `math` | A displayed formula: `\[ \]`, `equation`, `align` and similar |
| `table` | `tabular`, `tabular*`, `tabularx`, `tabulary`, `longtable`, `tblr`, `NiceTabular` |
| `code` | `verbatim`, `lstlisting`, `minted` and commands that read a listing from a file |
| `block` | `block`, `alertblock`, `exampleblock`, and theorem-like environments |
| `columns`, `column` | Beamer columns with what is in them. A `column` without a width is a group in one wrapper |
| `titlepage`, `toc` | `\titlepage`, `\tableofcontents` |
| `raw` | Anything else |

## Free placement

TeX arranges a slide from top to bottom. An element with a place of its own stands in a `textblock*` of the package `textpos`:

```latex
\usepackage[absolute,overlay]{textpos}

\begin{textblock*}{6cm}(9cm,2.5cm)
  \includegraphics[width=6cm]{../figures/loss.pdf}
\end{textblock*}
```

The arguments are the width and the position of the top left corner, in cm from the top left of the slide, with y down. A slide is 16 by 9 cm for `aspectratio=169` and 12.8 by 9.6 cm without that option. The package line is added when it is missing. When `textpos` is loaded without `absolute` and `overlay`, the options are added too.

The first element of a slide that is moved takes all its neighbours along: each gets a `textblock*` at the place where TeX had it, in the same edit. Otherwise the rest would close the gap. Titles stay where the theme puts them. **Let TeX arrange it** and the operation `flowElements` remove the `textblock*` again.

A slide with `shrink` or `allowframebreaks` has no free placement. An element inside a block cannot be moved. One inside columns can after `takeOut`, which replaces the columns by what is in them, each part in a `textblock*` where TeX had it. It is refused when the columns have steps or hold other commands between their elements.

## Steps

A step is one page of a slide with overlays. The engine reads `<2->`, `<1,3-4>`, `<+->`, the default specification `[<+->]` of a list, `\pause`, and the wrappers `\only`, `\uncover`, `\visible`, `\onslide` with their environments. It writes the specification on the element or the item when Beamer has a place for one, and `\uncover<2->{...}` or an `uncoverenv` otherwise. One by one is `\begin{itemize}[<+->]`.

Transitions are Beamer's commands in the frame, for example `\transfade`. Notes are `\note{...}` in the frame.

## Values

`\acadusvalue{id}` in a deck shows the current value of an artifact, as in the paper. It needs the package `acadus`, which new decks have beside them. When the project has a new value, the slides are compiled again. A figure is included with its path from the deck, such as `../figures/loss.pdf`, and changes with the file.

## Operations

Every action of the page and every call of `acadus_slides_edit` is a list of operations, applied in order as one change. The [tool reference](../ide/mcp-tools.md#acadus_slides_edit) lists them with their arguments. Slide numbers, ids and item numbers are those before the first operation. When one is refused, none is applied.

- `addSlide` takes a layout with a title, or a title and a body, or a whole frame as `source`. The layouts are `title`, `content`, `two-columns`, `picture-text`, `section`, `comparison`, `quote`, `table`, `diagram` and `blank`.
- `setText` changes all of an element, or one `part`: an item, a paragraph or a cell of a table, counted from 0. On a title page the parts are 0 title, 1 subtitle, 2 author, 3 institute and 4 date.
- `formatText` takes a color name, a mixture such as `blue!50`, or `#rrggbb`, and a LaTeX size name such as `small`.
- `resizeElement` gives text another line width. Tables and diagrams are scaled with `\resizebox`. Only images take a height.
- `placeElement` puts the top left corner of an element at a position, `alignElements` lines elements up among each other or with the slide, and `distributeElements` makes the gaps between three or more equal.
- `duplicateElements` puts copies of placed elements 0.5 cm further down and right, without their labels.
- `setAspectRatio` takes the numbers Beamer knows, such as `169`, `1610` and `43`.
- Deleting slides leaves the `\section` commands between them, and some themes make a page for each. `deleteSlides` with `emptySections` takes the sections along that lose their last slide. `deleteSection` removes one and keeps its slides.
- `moveSection` takes the slides, notes and comments of the section along. It is refused when `\appendix` or `\part` stands between the sections.
- `renameSection` also removes a short title in brackets.
- `reorderElement` on a column changes the order of the columns: `forward` is to the right.

Rows and columns of a table:

- `insertRow`, `deleteRow`, `moveRow`, `insertColumn`, `deleteColumn`, `moveColumn` and `alignColumn` count from 0, in the table as the operations before them in the list left it.
- Rules stay where they are when a row moves. A new row goes below the rule that stands there. In a table with `\hline` around every row it gets a line too. When a row goes and two rules would meet, one of them goes.
- A comment behind a row, and those on the lines right above it, move with it.
- A new or deleted column inside a `\multicolumn` changes how many columns that covers. `\cline` and `\cmidrule` are numbered again. `*{3}{r}` is written out when one of its columns changes.
- Refused: a row inside a `\multirow`, moving a column across part of a `\multicolumn`, and columns of a type that a `\newcolumntype` defines.

Kinds of new content for `insertElement`: `text` (`text`, `align`), `list` (`items`, `ordered`), `image` (`name`, `width`, `height`), `table` (`rows`, `header`, `columnSpec`), `math` (`math`), `code` (`code`, `language`), `block` (`title`, `text`, `style`), `columns` (`columns`, one to six), `tikz` (`source`), `component` (`name`, an id of the [catalog](components.md)), `icon` (`icon`, `width`, `color`, see [Icons](#icons)) and `source` (`source`, any LaTeX).

New text is checked before it is written. Braces and environments have to be closed, and `\end{frame}` in it is refused. The packages `textpos`, `graphicx`, `tikz`, `array`, `booktabs`, `listings` and `acadus` are added to the preamble when the new text needs them. TikZ libraries are added when a new or replaced picture shows that it needs them: `positioning`, `calc`, `arrows.meta`, `shapes.*`, `fit`, `backgrounds`, `decorations.*` and `matrix`. `addTikzLibraries` adds others. For other packages, add the line to the file. In a part that another file inputs, the refusal names the line that the file with the preamble needs.

Code needs a `fragile` frame. The option is set with the first listing, which goes to the end of the slide.

## Icons

An icon on a slide is a `tikzpicture` with one icon of the [icon library](../diagrams/overview.md#icons) in it and nothing else. It is as large as the frame of the icon, so icons of one set line up. The color is `structure.fg`, the main color of the theme, and follows a change of template. Logos with colors of their own keep them. A comment has the id, the set and the license.

- **Page:** **Icon** in the toolbar or **Insert icon** in the menu of the right mouse button, 1.5 cm large. **Use an icon** of a selected picture, or **Replace with an icon** in its menu, puts the icon where the picture is, as large as fits into its box. **Choose another icon** does the same for an icon and keeps its color.
- **Agents:** find an id with `acadus_tikz_search_icons`, then use `insertElement` with `"content": {"kind": "icon", "icon": "lucide:mail"}`, or `setIcon` with `element` and `icon` to replace a picture. Both take `width` in cm (1.5 when absent) and `color`. An icon that is not on this computer is loaded from `api.iconify.design`. While online search is off, that asks the person first.

The diagram editor opens an icon as any other picture. A PowerPoint export has it as a picture.

## What is refused

| Message | What to do |
|---|---|
| `Element 2/0.1.0 is inside columns. Move 2/0, which holds it, or use takeOut first.` | Move the columns as a whole, use `takeOut` and then move the element in the same call, or change `setColumnWidth` |
| `The slide has to be compiled before its elements can be placed.` | TeX is missing or made no page. Fix the error first, or give `x`, `y` and `width` |
| `Elements of a slide that shrinks or breaks over pages cannot be placed freely.` | Remove the frame option |
| `This list is written in a way that cannot be edited item by item. Change its source.` | Use `setSource` |
| `Only an image has a height of its own. Set the width.` | |
| `This file has no preamble. ...` | Change the theme, the title or the size in the file with `\begin{document}` |
