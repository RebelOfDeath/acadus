---
name: tikz-diagrams
description: Make and fix TikZ figures for a paper with the diagram tools of the acadus server, which measure elements in cm, edit the source precisely and compile a picture to look at. Use when the user asks to draw, change, align, tidy or check a diagram, architecture figure or pipeline figure in TikZ, or when a figure overflows the column, has overlapping parts or unreadably small text.
---

# TikZ figures

TikZ source says little about how a figure looks. Measure and look before you claim that a layout is right.
The tools of the `acadus` MCP server that start with `acadus_tikz_` do both. The JetBrains plugin does not have
them; with its server, edit the source and compile.

In Codex, pass `projectPath`, the absolute path of the folder you work in, on every `acadus_*` call. The plugin's server starts in the plugin's own folder and does not know the project.

## First: are the tools there?

With `acadus mcp`, the diagram tools exist only when the package `@acadus-io/tikz` is installed next to the CLI.
When no `acadus_tikz_*` tool is listed, tell the person to run
`npm install -g @acadus-io/cli @acadus-io/tikz` and to restart the session, and stop. Do not install it
yourself.

## The loop

1. `acadus_tikz_list` finds the pictures, with caption, label and size in cm.
2. `acadus_tikz_inspect` gives each element with its name, centre and size in cm (y up), the column width, a
   hash and the findings of the checks.
3. `acadus_tikz_edit` applies a list of operations as one change. Pass the hash as `expectedHash`. Use `dryRun`
   when you are not sure.
4. `acadus_tikz_render` compiles with TeX and returns a PNG. Look at it. The measurements come from an engine
   that approximates TeX, so the PNG decides.
5. Fix what you see and what the findings say, then render again. Stop when the picture reads well at its printed
   size and no finding is left that you cannot justify.

When the answer of `render` says `compiledWith: engine`, TeX is not installed and the image is an
approximation. Say so to the user.

A finding often carries a `fix`, which is an operation you can pass to `acadus_tikz_edit`. Check that it keeps
the meaning of the figure before you apply it.

## Starting a new figure

The tools edit pictures that exist. Write an empty one into the paper with your file tools, with the shared
styles in its options, then fill it with operations. A separate file that the paper `\input`s keeps it apart
from the prose.

```latex
\begin{tikzpicture}[
  box/.style={draw=black!60, fill=black!4, rounded corners=2.5pt, line width=0.5pt,
    minimum width=2.1cm, minimum height=0.75cm, font=\footnotesize},
  >={Latex[length=4pt,width=3.5pt]},
]
\end{tikzpicture}
```

The arrow tip needs `\usetikzlibrary{arrows.meta}`, and placing nodes next to each other needs `positioning`.
Add what is missing to the preamble.

## Operations that keep a figure tidy

- Give every node a name. Names survive edits; ids like `path:3` are valid for one state of the file.
- Build a row with `addNode`, `relativeTo`, `side` and `gap`. The source then says `right=0.4cm of x`, and a
  wider node moves its neighbours along.
- Use `align` and `distribute` for rows and columns instead of typing coordinates.
- Use `connect` for arrows, so that they follow their nodes. Route around a node with
  `horizontal-vertical` or `vertical-horizontal`.
- Change a named style with `setStyle` on `picture` instead of repeating options on each node.
- A `\foreach` moves and is deleted as a whole. Change its body in the file.
- For a plot, photo or rendering inside a diagram, call `acadus_tikz_import_image`, then `addImage`.
- For an icon or a logo, call `acadus_tikz_search_icons` with one common word, then `addIcon` with a `name`. Use an icon
  where it says what a part is, such as a database, a user or a tool the paper names, and leave it out as decoration. Keep to
  one set in a figure and to the figure's colors. Arrows attach to the icon's name.

## A readable paper figure

The sizes below come from a survey of 213 diagrams in 111 papers at NeurIPS, ICML, ICLR, ICSE and FSE (a small
convenience sample of arXiv versions). Treat them as defaults and follow the venue and the paper's other
figures where they differ.

- Fit the column. Shorten labels, tighten gaps or stack the parts before you scale the picture down, since
  `\resizebox` shrinks the text with it.
- Show a thing as what it is, and keep plain boxes for what has no picture. The skill `figure-options` carries drawings of
  networks, data, charts, code and icons in its `components/` folder, listed in `components.md`.
- Text 8 pt, never below 7 pt, with 6 pt for indices. Draw at the final size. In most surveyed papers the
  smallest text printed below 6 pt, usually the first thing to fix in an existing figure.
- Boxes about 2.1 cm by 0.75 cm, corner radius 2.5 pt (5 pt for frames around groups), border 0.5 pt,
  connectors 0.6 pt.
- About 0.4 cm between neighbouring boxes, and the same gap between all of them.
- One colour per role, at most three or four. Pale fills with black text, for example `d4e7ff` (blue),
  `eecfae` (peach), `bac7ba` (sage) and `f6f6f6` (neutral). Define them with `\definecolor`. Fills of similar
  lightness look alike in greyscale, so label what the colour says.
- In a two column venue (ICML, ICSE) most diagrams span both columns, in a `figure*`.
- Group related boxes in a light frame with a short title. Use a dashed line for an optional path or a split
  between panels.
- One reading direction, left to right or top to bottom. Arrows that run backwards go around the figure.

## Care

- The tools refuse an edit that would leave an error, and then nothing is written. Read the reason and change
  the operation.
- Keep the user's own macros and styles. Edit what the request covers.
- A number in a figure that comes from an experiment belongs in `\acadusvalue{id}`, which the acadus skill
  explains.
