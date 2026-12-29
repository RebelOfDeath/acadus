---
name: slides
description: Make and improve a talk as a Beamer deck with the slide tools of the acadus server, which measure every slide with TeX, edit the source precisely, render pages to look at and export to PowerPoint. Use when the user asks for slides, a talk or a presentation about their paper or project, wants an existing Beamer deck changed, tidied, checked or given another look, or wants a deck as a .pptx file.
---

# Slides

A deck is a Beamer file in the project, for example `slides/talk.tex`. It can show the values and figures of the paper,
which then stay current. The tools of the `acadus` MCP server that start with `acadus_slides_` make it, measure it with
TeX and draw it. The JetBrains plugin does not have them; with its server, edit the source and compile.

In Codex, pass `projectPath`, the absolute path of the folder you work in, on every `acadus_*` call. The plugin's server starts in the plugin's own folder and does not know the project.

## Before you write

1. Read the paper, or what the user gives you. Write down the question, the answer and the two or three results that
   support it.
2. Call `acadus_status`. A number that is out of date does not belong on a slide: say which ones are, and offer to
   regenerate them.
3. Ask for the length of the talk and the audience when the user did not say. About one content slide per minute is a
   usual start.
4. Write the outline as one sentence per slide and show it to the user when the deck is new. The sentences become the
   titles, and read one after another they tell the talk.

## The loop

1. `acadus_slides_list` finds the decks, or the slides of one deck. Without a deck, `acadus_slides_templates` lists the
   looks and `acadus_slides_create` writes a deck from one, with example slides.
2. `acadus_slides_edit` changes it. Write a new slide with `addSlide`, `title` and `body` (the LaTeX inside the frame),
   and delete the example slides you do not use in the same call. Slide numbers and ids are those before the call.
   Set the subtitle, the institute and the date with `setMetadata` (one `field` with its `text` each, empty to clear
   it), because a new deck has placeholders there.
3. `acadus_slides_render` draws a slide. Look at each one you changed. For a slide with steps, look at the first step
   too.
4. `acadus_slides_inspect` with `slide` gives the elements with their ids, places and sizes, which the next edit needs.
   Ids change with each edit, so inspect again.
5. At the end, `acadus_slides_inspect` without `slide` lists the findings of the whole deck, with the
   example text that is still there (`placeholder`). Fix them, or say why one is fine, such as a label that covers a
   picture on purpose.

An edit is written even when TeX then reports an error. Read `errors` in the answer and fix them before you go on. Use
`dryRun` to try something first.

A new deck also has example `\section` lines. Deleting its slides leaves them, and some themes make a
page for each. Pass `emptySections` to `deleteSlides`, or use `renameSection`, `deleteSection` and `moveSection`.

## A slide that works in a room

- One message for each slide, stated in the title as a sentence: "The small model is as accurate" says more than
  "Results".
- At most five short items, and no full paragraphs. What you would say goes into the notes with `setNotes`.
- Text of 10 pt or more on a slide 9 cm high. `\small` is for a source line. The findings report text below 7.5 pt, but
  not the text inside images, and that of TikZ pictures only when the diagram engine is installed. Judge the rest on the
  rendered slide, and redraw a paper figure with larger labels when they are smaller than the text around them.
- One figure for each slide, as large as it fits, with the words that explain it beside it in columns. A plot from
  the paper often has too many panels for a slide. Show the one that carries the message.
- For a common form, such as a timeline, a pipeline, a results table or two sides against each other, insert a component:
  `insertElement` with `content` `{"kind": "component", "name": "timeline"}`. The description of `name` lists the ids.
  Then replace every example text and picture in it.
- Icons help where each stands for one thing, such as the three points of `picture-cards`. Find ids with
  `acadus_tikz_search_icons`, then use `setIcon` on a picture or `insertElement` with `content`
  `{"kind": "icon", "icon": "lucide:mail"}`. Take them from one set.
- Tables with at most about five rows and four columns. Leave the rest to the paper.
- Steps only where the order helps the listener: `setOneByOne` for an argument that builds up, `setSteps` for a part that
  answers a question. Leave transitions out unless the user wants them.
- Let TeX arrange the content. Use columns to put things side by side, and `center` around a figure alone on its slide.
  Fixed places (`placeElement`, `moveElements`) are for labels on a picture and for a layout TeX cannot make. Moving one
  element of a slide fixes the place of all of them.

## Numbers and figures

- Write a number from a run as `\acadusvalue{id}`, never as digits. `acadus_list_artifacts` has the ids. A title can
  hold one.
- Include a figure of the project by its path from the deck, for example `../figures/loss.pdf`, so that a new run changes
  the slide. With `% acadus:figure id=...` on the line above, `acadus_slides_inspect` tells when it is out of date.
- `stale` in the answer of `acadus_slides_inspect` with `slide` marks a value or figure that is out of date.
- A finding `unknown-value` means that the id has no value yet. Regenerate it, with the user's agreement.
- A claim on a slide needs the same support as in the paper. Do not add results, comparisons or numbers that the project
  does not have.

## Diagrams

Put an empty or a small `tikzpicture` on the slide, then build it with the `acadus_tikz_` tools, as the skill
`tikz-diagrams` says. `picture` in the answer of `acadus_slides_inspect` is its number for them. Reuse a figure of the
paper with fewer parts and larger text.

The edit tool adds the packages it needs, such as `tikz`, and the common TikZ libraries that a new picture shows it
needs. For others use `addTikzLibraries`. Lines that you write into the preamble yourself go outside the part between
`% acadus:theme begin` and `% acadus:theme end`, which a change of template replaces.

## The look

`acadus_slides_templates` with `action: apply` gives a deck another look and leaves the slides alone. Render a few slides
afterwards, since the room for the content changes. To make a template of the user's lab, get its colors, fonts and logo
from them, change the theme part of a deck until the rendered slides look right, and save it with `action: add`.

Do not imitate the template of an organization from memory. Ask for its files.

## PowerPoint

`acadus_slides_export` writes a `.pptx` or a PDF. The answer lists every part that became a picture with the reason. Tell
the user which ones, and remove a cause when it is easy:

- `\today` becomes the date of the export. Write the date of the talk.
- Displayed formulas, TikZ pictures and PDF figures are always pictures. They look right and cannot be edited.
- A table with merged cells or rules of its own becomes a picture. A plain `tabular` stays a table.
- Some themes add pages before a section, which become picture slides.

Values become plain text in the file, so export again after a new run. Fonts are replaced by common ones, so ask the user
to look at the file in PowerPoint. You cannot see how it looks there.

## Finish

Tell the user what each slide says in one line, which numbers are generated, what you left out, and any finding that is
left. Mention that the deck opens as slides in VS Code and in a JetBrains IDE, where they can change it by hand and
present it.
