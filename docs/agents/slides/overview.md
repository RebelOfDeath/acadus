---
title: Slide editor
order: 298
description: How the editor for Beamer decks is built, with its commands, settings, templates, PowerPoint export, presentation, programs and security limits.
section: Slide editor
---

The slide editor shows a Beamer deck as slides and writes every change back into the `.tex` file, which is the only stored form of the deck. The guide page [Slides](../../guide/slides.md) describes what a person does with it. What the editor understands in a deck, and what each operation writes, is in [Decks in LaTeX](decks.md). The agent tools are in [MCP tools](../ide/mcp-tools.md#slides).

## Parts

| Part | Folder | What it does |
|---|---|---|
| Engine | `vscode/packages/slides` | Parses a deck, marks a copy so that TeX reports positions, turns operations into source changes, holds the slide layouts, writes the PowerPoint file. No Node or browser API |
| Page | `vscode/packages/webview-ui/src/slides` | The canvas, slide list, panels, dialogs, export and the presentation |
| VS Code host | `vscode/packages/extension/src/slides` | Owns the document, undo, the disk, TeX and the dialogs |
| Services | `vscode/packages/core/src/slides` | Compiling, templates, export without a page, and the agent tools |
| Templates | `vscode/packages/core/resources/slide-templates` | The built-in templates, copied to the JetBrains plugin by `scripts/sync-slide-templates.py` |
| JetBrains host | `jetbrains/src/main/kotlin/io/acadus/ui/slides` | The same page in JCEF, with the same protocol |
| JetBrains services | `jetbrains/src/main/kotlin/io/acadus/engine/slides` | Kotlin ports of compiling and of the templates |

## How a slide gets on the canvas

TeX draws the slides. The page adds nothing to the picture but handles, guides and the text being typed.

1. The page parses the deck and makes a marked copy of it. The marks are invisible commands that write the place, the size and the font of each element to `<job>.marks`. The line numbers of the copy are those of the document, so TeX errors point at the right line.
2. The host compiles the copy: the slide on screen 250 ms after the last change, and the whole deck after a longer pause. That pause is 1.5 seconds, grows with the time the deck takes, and is 12 seconds at most.
3. The page draws the PDF with pdf.js and reads the marks. An edit changes one part of the source, and the measured boxes tell where the elements are.

While TeX works, a moved element is shown as a piece of the last page at its new place, and an edited text is shown as it was typed. When TeX reports an error and still makes a page, the page is shown with the message and its line, and the slide is marked in the list. When it makes none, the last good page stays. Without a TeX program the slides are drawn roughly from the source. Structure and text can then still be edited. Exact positions, export and presenting need TeX.

## VS Code

| Command | What it does |
|---|---|
| **Acadus: Edit Slides** (`acadus.slides.edit`) | Opens the deck at the slide of the cursor, beside the source when that is visible. The CodeLens **Edit slides** above each slide does the same |
| **Acadus: New Presentation** (`acadus.slides.new`) | Asks for a template, a file name and a title, makes the deck and opens it. Also in the context menu of a folder |
| **Acadus: Present Slides** (`acadus.slides.present`) | Opens the editor with its **Present** dialog |
| **Acadus: Export Slides to PowerPoint** (`acadus.slides.exportPowerPoint`) | Opens the editor with its **Export** dialog |
| **Acadus: Export Slides to PDF** (`acadus.slides.exportPdf`) | Asks for slides or a handout and for a file. It does not open the editor |

The menus show these commands for a `.tex` file with slides. That is a file with `\documentclass{beamer}`, or one without a document class that has a `frame`. The editor is a panel beside the source, or the custom editor **Acadus Slide Editor** in **Reopen Editor With...**. The panel comes back at the same slide after the window reloads.

The settings are `acadus.slides.codeLens`, `acadus.slides.snap`, `acadus.slides.grid` and `acadus.slides.notes` ([Settings](../ide/settings.md#slide-editor)). While the editor has the focus, the keys it uses are bound to a command that does nothing, so that VS Code does not act on them as well.

A presentation is a file in the cache folder of the extension, and the browser opens it from there. With a remote workspace, or VS Code in a browser, the extension serves it on a port of `127.0.0.1` that VS Code forwards, at an address with a random secret.

## JetBrains

The actions are **Edit Slides** (`Acadus.Slides.Edit`) and **New Presentation…** (`Acadus.Slides.New`). A gutter icon stands at each `\begin{frame}`. The editor is a tab beside the source and needs an IDE with JCEF. Snap, grid and notes are kept for the whole IDE and changed in the editor. While the canvas has the focus, the plugin gives it its Ctrl or Cmd shortcuts, also when the keymap assigns them to an IDE action. The differences from VS Code are in [PyCharm and VS Code](../ide/pycharm-and-vscode.md#slide-editor).

## Compiling

A deck is compiled with `pdflatex`. A `% !TEX program` comment with `lualatex` or `xelatex` chooses that program, then the setting `acadus.latex.engine` when it is one of the two, and a deck that loads `fontspec`, `unicode-math`, `polyglossia` or `luacode` gets `lualatex`. TeX runs with `-interaction=nonstopmode` and `-no-shell-escape`. One slide has a limit of 60 seconds and a deck 240 seconds. A deck runs up to five times until its references are stable, with `bibtex` or `biber` in between when it has a bibliography. A single slide uses the auxiliary files of the last deck, so page numbers and citations are right in it.

With `pdflatex` the preamble is dumped into a format, which makes the next compile of a slide faster. The dump and the auxiliary files are in the cache folder of Acadus, for the 40 decks used last. Nothing is written beside the deck.

`\acadusvalue{id}` shows the value in the generated values file of the project, and a bold `??` for an id that has none. This also works when the deck does not load `acadus.sty`.

## Templates

A template is a folder with a deck and the files it needs.

| File | Content |
|---|---|
| `main.tex` | Required. A deck with example slides, one for each kind of slide |
| `template.json` | Optional. `name` (up to 80 characters), `description` (up to 400) and `packages`: each a package name, or `{"file": "beamerthememoloch.sty", "package": "moloch"}` when the file that TeX looks for has another name |
| `preview.png` | Optional. The picture in the gallery |
| Anything else | Style files, logos and fonts, copied beside each new deck |

```json
{
  "name": "Lab talk",
  "description": "Our colors, with the logo in the corner.",
  "packages": ["fira"]
}
```

Templates are read from three places. The project hides a personal template with the same folder name, and both hide a built-in one.

| Place | Folder |
|---|---|
| Project | `.acadus/slide-templates/<id>/` |
| Personal | `~/.acadus/slide-templates/<id>/` |
| Built in | Part of Acadus: `default`, `metropolis`, `moloch`, `focus`, `madrid`, `berlin`, `boadilla`, `margin`, `night`, `page` |

An id has letters, digits, hyphens and underscores, up to 64. A template folder has at most 300 files and 60 MB, at most 6 folders deep, and symbolic links in it are left out. Packages that this TeX installation lacks are found with `kpsewhich` and named beside the template. Acadus installs none.

**The theme part** of a deck is what stands between these two comments. The built-in templates have them.

```latex
% acadus:theme begin
\usetheme[progressbar=frametitle]{metropolis}
% acadus:theme end
```

Without the comments it is the theme, color, font and Beamer template commands of the preamble. Three actions work with templates:

- Creating a deck copies `main.tex` under the new name with the other files beside it, and sets the title and the author. It adds `acadus.sty`. When the values file of the project is not where that package looks, it adds an `\InputIfFileExists` line for it. No file is overwritten.
- Applying a template replaces the theme part of the deck as one undo step and copies the files it needs. The slides, the title and the other packages stay. A file without its own preamble is refused, since the look belongs to the file that inputs it. When a file of the same name with other content exists, nothing is overwritten.
- Adding a template reads a folder with a `main.tex`, or one `.tex` file with the styles, images and fonts it uses from its own folder. A file outside that folder is named and left out. A taken folder name gets `-2`, `-3` and so on. When the deck compiles, its first page becomes the preview.

## PowerPoint export

The editable export writes text, lists, tables, blocks and the shapes of the page as PowerPoint objects at the places TeX gave them. The slide is 19.05 cm high in PowerPoint, and everything is scaled to that. PNG and JPEG images are included as they are. What the theme draws is a background picture, without the words of a caption and the texts of the footline.

The texts of the footline (author, institute, title, date and page number) are text boxes on each slide. A number that equals the number of the slide in the file is a slide number field. TeX works the text out from the `beamercolorbox` environments of the footline, from the template `page number in head/foot`, or from the whole footline when it has no boxes. A box or footline that holds something else, such as a formula, a picture or an unknown command, stays in the background picture as a whole. So do the headline, a sidebar and the navigation symbols, and the footline of a page that only the theme makes.

| In the deck | In PowerPoint |
|---|---|
| Overlay steps | Click animations that show and hide the element. A slide that cannot be animated becomes one slide for each step, with a warning |
| Transitions | The matching PowerPoint transition. `\transglitter` becomes a dissolve, `\transfly` a cover, and `\transreplace` is left out |
| Notes | Speaker notes |
| Sections | Sections |
| `\acadusvalue{id}` | The value as text. It no longer changes with the project |
| Fonts | Arial, Times New Roman or Courier New, so line breaks can differ from the PDF |

These parts become pictures, drawn at 200 dots per inch of the slide: TikZ pictures, displayed formulas, PDF images, cropped or turned images, tables that are more than rows of text, text whose words change from step to step, and anything the editor does not understand. A formula in a line of text becomes text when it is simple enough. Section pages that a theme adds are pictures of whole slides. The report names each picture with its slide and the reason, and lists warnings such as a slide that TeX made no page of.

The other form, **PowerPoint, pictures**, puts one picture of each step on a slide. It looks like the PDF, and nothing in it can be edited.

The PDF has a page for each step. The agent tool can also make a handout, which has one page for each slide, through Beamer's `handout` option. An export stops when TeX reports an error in the deck.

## Presentation

**Present** compiles the deck and writes one HTML file with a picture of each step, 2560 pixels wide, the notes and the transitions. The host puts it in its cache folder and opens it in the browser. The file loads nothing from the network. It has full screen, an overview, a black and a white screen, a laser pointer and a presenter window with the notes, the next step, a timer and a clock. Transitions are drawn with CSS and are off when the system asks for reduced motion.

Web links on the slides work. Links between slides, videos and other PDF features do not, since each page is a picture.

## Programs

| For | Program |
|---|---|
| Slides on the canvas, export, presenting | A TeX distribution with `beamer` and `textpos` |
| Pictures from the agent tools, and PowerPoint from them | `pdftocairo` (part of poppler), or Ghostscript (`gs`) |
| Bibliographies | `bibtex` or `biber` |
| Names of missing packages | `kpsewhich`, part of TeX |

In the editor the page draws the pictures itself, so exporting from there needs TeX alone.

## Security

- TeX runs without shell escape, in a folder of its own and with a time limit. It can still read files according to its own configuration.
- Messages from the page are untrusted. The host checks versions, ranges and file names, and writes images only inside the project.
- The page and the presentation have a Content Security Policy that blocks network access, and only scripts with a nonce run. Text of the deck reaches the presentation as data and is escaped.
- In an untrusted VS Code workspace or JetBrains project no program is run.

## Limits

- An element inside columns or a block has the place TeX gives it. On the canvas, dragging something out of columns replaces the columns by free elements. For the agent operations, `takeOut` does this. Without it they refuse to move the element.
- Beamer code that the editor does not know is one element with the kind `raw`. It is shown, can be moved, and its source can be edited.
- Slides made by a macro or a loop are not in the slide list, since the editor reads the source and does not run it.
- On the canvas only pictures and diagrams have a height that can be set. The height of the others follows from their content.

## See also

- [Decks in LaTeX](decks.md)
- [Protocol and session rules](protocol.md)
- [Tests and building](development.md)
