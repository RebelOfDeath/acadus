---
title: Slides
order: 5.6
description: Make a talk in Beamer by dragging and typing on the slide, with the LaTeX source as the only file.
section: Use
---

# Slides

The slide editor shows a Beamer deck the way PowerPoint shows a presentation, in VS Code and in JetBrains IDEs. You drag things and type on the slide, and every change is written into the `.tex` file. TeX draws the slides, so the canvas shows what the PDF will show. You need a TeX installation with Beamer, such as TeX Live or MiKTeX.

![The slide editor with a list selected and its steps in the side panel](../images/vscode/slides/slide-editor.png)

## Make or open a deck

In VS Code, run **Acadus: New Presentation**. Pick a template, a file name and a title. The new deck has example slides that you can change, copy or delete.

To open a deck you have, click **Edit slides** above a slide in its `.tex` file, or run **Acadus: Edit Slides**. In a JetBrains IDE the actions are **New Presentation...** and **Edit Slides**, and there is an icon in the margin at each slide.

## Edit

Click an element to select it. Drag it to move it, pull a handle to resize it, and double-click to edit its text. The buttons at the top add text, lists, pictures, diagrams, formulas, tables, shapes, blocks, code and columns. You can also paste text, cells of a spreadsheet or a picture.

**Components** has 38 ready-made parts of a talk, such as a timeline, a results table, a figure with a marked detail, or the points for and against something. Search for one and click it. It takes the colors of your template, and you replace its example text and pictures with yours. Tick **Put it on a new slide** to start a slide with it.

![The components to choose from](../images/vscode/slides/slide-components.png)

**Icon** searches the same library of more than 75,000 open icons and logos as the [diagram editor](diagrams.md#icons-and-logos), with the same choice between online search and offline packs. Click an icon to put it on the slide in the color of your template. To turn an example picture of a component into an icon, select it and click **Use an icon**.

![Icons in place of the pictures of a component](../images/vscode/slides/slide-icons.png)

The list on the left has the slides. Drag them into another order, or click **New slide** and pick a layout. The right mouse button has more, such as **Duplicate** and **Start a section here**.

LaTeX normally decides where things go on a slide. When you drag one of them, the slide switches to free placement, and everything on it stays where it was. **Let TeX arrange it** gives one element back to LaTeX.

The **Source** button at the bottom shows the LaTeX of the slide, and you can edit it there too.

## Templates

**Template** changes the look of the whole deck and leaves your slides as they are. Ten are included. A few of them need a LaTeX package, and the editor says so when yours lacks it.

![The templates to choose from](../images/vscode/slides/slide-templates.png)

To use the template of your group, click **Add a template** and choose its folder or `.tex` file. **Save this look as a template** keeps the look of the open deck. You can keep a template for yourself or in the project, where your co-authors get it through git.

## Show things step by step

Select an element, open the **Animation** tab and set the step it **Appears on**. For a list, **One by one** shows an item with each click. The slider above the slide goes through the steps. The transition to a slide is in the **Design** tab when nothing is selected.

## Numbers and figures from your runs

**Insert a value** puts a [number of your results](manuscript.md) in the text. When a run changes it, the slide changes too. Pictures are read from their files, so a figure that a script draws again is new on the slide as well.

A TikZ picture on a slide opens in the [diagram editor](diagrams.md) with **Open in the diagram editor**.

## Export

**Export** makes one of three files:

- **PowerPoint, editable** has text, lists, tables and shapes that you can change in PowerPoint, with the notes and the steps. The author, title, date and page number at the bottom are text on each slide. Diagrams, larger formulas and PDF figures become pictures. A report lists them.
- **PowerPoint, pictures** looks exactly like the PDF, and nothing in it can be edited.
- **PDF** has one page for each step.

Look through an editable export before you send it. PowerPoint uses other fonts, so lines can break in other places. The export goes one way: changes made in PowerPoint do not come back into the deck.

## Present

**Present** opens the talk in your browser. Press F for full screen and S for a second window with your notes, the next step and a timer. The browser may ask whether that window is allowed.

| Key | What it does |
|---|---|
| Right arrow, space or click | Next step |
| Left arrow | Back |
| A number and Enter | Go to that slide |
| O | Show all slides |
| B or W | Black or white screen |
| L | Laser pointer |
| H | Show all keys |

Write the notes under **Notes** at the bottom of the editor. Videos and links between slides do not work in this view. For those, use the PDF.

## Ask a coding agent

With the Acadus plugin, Claude Code or Codex can make a first version of a talk from your paper, or tidy a deck you have. It uses the values of your results, looks at the rendered slides and corrects what does not fit. See [AI agents](ai-agents.md).

## Next

- [Diagrams](diagrams.md)
- [Update the paper](manuscript.md)
- Reference: [Slide editor](../agents/slides/overview.md)
