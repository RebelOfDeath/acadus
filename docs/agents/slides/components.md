---
title: Slide components
order: 299
description: The ready-made parts of a talk that the slide editor and the agent tools insert, and the count of real talks they were chosen from.
section: Slide editor
---

A component is LaTeX that goes on a slide, such as a timeline, a results table or two boxes against each other. The catalog is `COMPONENTS` in `vscode/packages/slides/src/components.ts` and has 38 of them.

## Insert

- **Page:** **Components** in the toolbar, or **Insert component** in the menu of the right mouse button. The dialog has a search field. **Put it on a new slide** makes a slide with the name of the component as its title. Otherwise the component goes behind the selected element, outside its columns or block, or to the end of the slide. On a slide whose elements are all placed freely, it is placed freely too.
- **Agents:** `insertElement` of `acadus_slides_edit` with `"content": {"kind": "component", "name": "timeline"}`. It takes `after`, `into` and `x`, `y`, `width` as other content does.

The text in a component is an example. `acadus_slides_inspect` reports much of it as `placeholder` while it is still there. Pictures are `example-image` of the package `mwe` until they are replaced by a file or by an [icon](decks.md#icons).

## The catalog

| Id | Name | Category | Use |
|---|---|---|---|
| `key-message` | Key message | Messages | The one sentence the audience should remember. |
| `big-statement` | Big statement | Messages | A claim or a question that fills the slide. |
| `big-numbers` | Three numbers | Messages | Up to three numbers, each with what it counts. |
| `quote` | Quote | Messages | The words of a participant or an author, with the source. |
| `three-cards` | Three cards | Messages | Three ideas of the same weight, side by side. |
| `picture-cards` | Picture cards | Messages | Three points, each with a small picture or icon above it. |
| `two-sides` | Two sides | Comparisons | Two options against each other. |
| `pros-cons` | For and against | Comparisons | What speaks for something and what speaks against it. |
| `before-after` | Before and after | Comparisons | Two pictures side by side, each with a name. |
| `feature-table` | Feature comparison | Comparisons | Which approach can do what, with check marks. Suits related work. |
| `figure-finding` | Figure and finding | Results | A plot with the sentence it supports beside it. |
| `figure-source` | Figure with source | Results | One large picture with a caption and where it comes from. |
| `marked-figure` | Marked figure | Results | A picture with a ring around the part that matters and a label that points to it. |
| `zoomed-detail` | Zoomed detail | Results | A picture with a part of it enlarged beside it. |
| `picture-row` | Row of pictures | Results | Three pictures in a row, each with a name. |
| `results-table` | Results table | Results | A few methods and metrics, with the best values in bold. |
| `bar-chart` | Bar chart | Results | A few values as bars, with one of them marked. |
| `pipeline` | Pipeline | Processes | The steps of a method, from left to right. |
| `flowchart` | Decision | Processes | A step whose answer leads two ways. |
| `cycle` | Cycle | Processes | Steps that repeat. |
| `timeline` | Timeline | Processes | Events or milestones in order of time. |
| `funnel` | Selection | Processes | How many items stay after each filter, as in a review or a data set. |
| `layers` | Layers | Structure | Levels that build on each other. |
| `tree` | Tree | Structure | A classification or how something breaks down. |
| `hub` | Hub | Structure | One thing in the middle and what belongs to it around it. |
| `quadrants` | Two by two | Structure | Where things stand on two scales, such as the design space of related work. |
| `overlap` | Overlap | Structure | What two fields or groups share. |
| `research-questions` | Research questions | Study and theory | The questions the talk answers, with their short names. |
| `contributions` | Contributions | Study and theory | What is new, as a numbered list. |
| `study-design` | Study at a glance | Study and theory | Who took part, what they did and what was measured. |
| `explained-equation` | Explained formula | Study and theory | A formula with the meaning of its parts below them. |
| `theorem` | Theorem and proof idea | Study and theory | A statement with the idea of its proof. |
| `outline` | Outline | About the talk | The sections of the talk. It follows them when they change. |
| `where-we-are` | Where we are | About the talk | The outline with the present section marked, for the start of a section. |
| `people` | People | About the talk | Photos and names of the people behind the work. |
| `logos` | Logos | About the talk | The logos of the institutions and funders in a row. |
| `source-line` | Source line | About the talk | Where something on the slide comes from, in small type. |
| `thanks` | Thanks and contact | About the talk | The last slide: the main point once more, and how to reach you. |

Colors are those of the theme (`structure`, `alerted text`, and the blocks), so a component follows a change of template. Boxes, tables, lists and texts are ordinary Beamer source and stay editable in PowerPoint. The diagrams are TikZ pictures, which open in the diagram editor and become pictures in PowerPoint. `where-we-are` marks the present section and needs `\section` lines.

## How they were chosen

In December 2026 two samples of academic talks were counted.

- **Published talks:** 67 PDF files with a Creative Commons license from Zenodo, from twelve searches by field, most of them made in PowerPoint. Twelve slides spread over each talk were labelled by a model looking at them, 804 in all. The labels were not checked by a second reader.
- **Beamer sources:** 388 decks with 8 to 90 slides from public GitHub repositories, one per repository, 10015 slides. They were counted by patterns in the source, so a pattern can miss a form it does not know.

The table has the share of talks with each element at least once. An empty cell was not counted. The two columns do not measure the same thing: the first saw 12 slides of a talk, the second all of them. Neither sample is random.

| Element | Published talks | Beamer sources |
|---|---|---|
| Lists | 88% | 98% |
| A figure beside text | 76% | 29% |
| Several pictures in a row or grid | 67% | 38% |
| Logos | 64% |  |
| Marks, arrows or labels on a figure | 55% |  |
| A source line | 55% | 47% |
| Thanks and contact | 52% | 47% |
| Boxes and arrows | 36% | 22% |
| Table | 36% | 55% |
| Two sides, before and after | 33% | 30% |
| A titled or colored box | 33% | 42% |
| Steps from left to right | 24% |  |
| Formula | 21% | 70% |
| Icons with short texts | 21% | 7% |
| One large statement | 19% | 48% |
| Quote | 16% | 6% |
| A key message set apart | 16% | 26% |
| Parallel boxes | 16% |  |
| People | 13% | 2% |
| Outline | 13% | 46% |
| Cycle | 12% |  |
| Progress through the talk | 10% |  |
| Explained formula | 9% | 10% |
| Tree | 7% |  |
| QR code | 7% | 1% |
| Timeline | 6% | 6% |
| Research questions | 4% | 18% |
| Layers | 4% |  |
| Overlap | 3% |  |
| Two by two | 3% |  |
| Large numbers | 3% |  |

Common elements that the **Insert** buttons already make, such as lists, code and plain tables, are not in the catalog. Some rare ones are, such as the overlap and the two by two, because they take long to draw by hand. Maps and QR codes are not: a map depends on its data, and a QR code needs a package that many TeX installations lack.

## Add one

1. Add an entry to `COMPONENTS`. Use only colors of the theme, no style definitions, and at most 10.8 cm of width in a diagram, so that it fits a 4:3 slide.
2. Run `node scripts/component-previews.mjs` in `vscode/`, which draws `components.png` with TeX. A test fails while the picture is older than the source.
3. Add the id to the description of `name` in `vscode/tools/parity/mcp-tools-vscode.json`, run `npm run generate`, and add a row above.
