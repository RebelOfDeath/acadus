---
name: figure-options
description: Read a project's implementation, propose two to four different TikZ figures of it (method overview, pipeline, architecture, agent loop, study protocol), and show them side by side at printed size so the person can choose one. Use when the user wants a figure for the paper and has not settled on a design, asks for ideas, examples, alternatives or variants of a figure, or asks to visualize the pipeline or method from the code. For a change to a figure that exists, use tikz-diagrams.
---

# Figure options

The person chooses the design. Your work is to find out what the code does, draw it in ways that differ, and show
them together. Read the `tikz-diagrams` skill too: its loop, sizes and colours apply to every option here.

In Codex, pass `projectPath`, the absolute path of the folder you work in, on every `acadus_*` call. The plugin's server starts in the plugin's own folder and does not know the project.

## 1. Find out what to draw

1. Find the root document of the paper, and read its method section and the captions of its other figures.
2. Read the code that does the work: the entry points, the producers in `.acadus/manifest.yaml`, and the modules they
   call. Follow the data from the input to the reported result. Stop when each step of that path is known.
3. Write down the parts and the flows between them, each with the `file:line` that shows it. Use the names of the
   paper. Where the paper and the code differ, tell the person and draw what the code does unless they decide otherwise.
4. Name the one thing the figure should make clear, such as what is new against earlier work, or how the reported result
   comes about when nothing is new.

Show the person this list, with the message of the figure, and ask whether it is right. Keep it to what fits a figure,
usually 4 to 10 parts. Ask in the same message where the figure goes (full width or one column) if the paper does not
tell. Wait for the answer. When the person asked you to go on without questions, state your assumptions and continue.

## 2. Choose layouts that differ

Choose three, or as many as the person asked for, up to six. Each must be a different way to explain the method. The same
boxes in other colours are one option. Take the layouts whose shape fits the content:

| Starter | Shows | Width |
|---|---|---|
| `figure-stages` | A process in three or four stages | 13.9 cm |
| `figure-contrast` | What changes against an existing approach | 13.9 cm |
| `figure-zoom` | The whole, and the one module that matters | 13.9 cm |
| `figure-loop` | A cycle: an agent with feedback, a search over parameters | 8.25 cm |
| `figure-protocol` | The phases of a study, with counts | 13.9 cm |
| `figure-taxonomy` | Categories and what is in them | 13.9 cm |
| `figure-example` | One concrete input through several methods | 13.9 cm |
| `figure-column` | A stack of layers or steps | 8.25 cm |
| `figure-wide` | Input, approach and output over two columns | 17.1 cm |
| `blank` | A layout of your own | |

A text block is about 13.9 cm wide at NeurIPS, ICLR and FSE, and 17.1 cm at ICML with columns of 8.25 cm. The class file
of the paper decides. Widen a 13.9 cm starter with larger gaps when the place is wider, and never with `\resizebox`.

## 3. Draw them

Run the script in the folder of this skill from the project root, with a short name for the figure:

```sh
node <folder of this skill>/scripts/new-options.mjs --paper paper/main.tex \
  --out .acadus/figure-options/overview figure-stages figure-zoom figure-loop
```

It writes `options.tex` with the preamble of the paper and one picture per option. The folder is hidden, so Acadus never
takes the file for the paper. Leave the paper itself alone until the person has chosen.

Then, for each picture (`picture` 0, 1, 2):

- Write the picture for the parts of step 1 with your file tools. A starter shows a layout and brings its styles. The
  method decides the rest, so replacing all statements of a starter is normal.
- **Every label and number in a starter is a sample.** None may stay. A number comes from the paper or its results, else
  the figure has no number. Write it as plain text here: the diagram tools do not read a node that holds
  `\acadusvalue`. It is bound in step 5.
- Replace the title above the picture with a few words on what this option stresses.
- Use the same names and one colour per role in all options, so that the layout is what differs. The starters share one
  palette.
- With the `acadus_tikz_*` tools, inspect, correct with operations, render and look, as `tikz-diagrams` describes. Pass
  `columnWidthCm`, since the findings depend on it. When the tools are missing, tell the person how to install them as
  `tikz-diagrams` says, and go on here: edit the file and judge the compiled page.

Compile the comparison in the folder of `options.tex`, with `-lualatex` or `-xelatex` in place of `-pdf` when the paper
needs it:

```sh
latexmk -pdf -interaction=nonstopmode -halt-on-error -no-shell-escape options.tex
```

Look at the pages yourself (`pdftoppm -r 150 -png options.pdf page`) and fix what overlaps, runs out of the page or
reads badly. Check each option against the list of step 1 once more: no part or arrow that the code does not have, and no
input of a step that is missing, such as test data that a selection uses.

## 4. Let the person choose

Give the path of `options.pdf`, and show the PNG that `acadus_tikz_render` made of each option when the client can show
images. For each option write its letter, what it makes
clear and what it leaves out, in one or two sentences. Say which one you would take and why. Then ask which one they
want. Combining two is a normal answer, and so is none of them.

## 5. Finish the chosen one

1. Move the picture into its own file, for example `figures/overview.tikz`, and `\input` it in a `figure`, or a `figure*`
   when it spans two columns. Write a caption that says what the reader should see, and a `\label`.
2. Add `\usepackage{tikz}` and the libraries it needs to the preamble of the paper.
3. Replace each number that comes from an experiment with `\acadusvalue{id}`, as the last edit of the picture.
4. Render it in the paper, compile the paper, and look at the page it is on.
5. Ask before you delete `.acadus/figure-options/<name>/`, since the other options cannot be brought back. Until then,
   tell the person not to commit it.
