# Acadus

Acadus keeps a LaTeX research manuscript in step with the code that produced its results. It tracks
which script produced which figure or value, marks results that went stale, reruns producers when you ask,
and proposes a rewrite of the sentence around a changed number for you to approve.

The extension activates in folders that contain `.acadus/manifest.yaml` (the file the Acadus JetBrains plugin
writes too) and when you run one of its commands. In a folder without a manifest it does nothing in the
background.

## Diagrams

**Acadus: Edit TikZ Diagram** and the **Edit diagram** link above a `tikzpicture` open the figure on a canvas.
Changes are written back into the TikZ source. **Acadus: New TikZ Diagram** starts a new figure. The canvas
approximates TeX, and the TeX preview, which needs a TeX distribution with `dvisvgm`, shows the exact result.
To drag images from the Explorer onto the canvas, hold Shift while you drop. See
<https://acadus.io/docs/diagrams.html>.

The engine of the editor comes from [TikZ Editor](https://github.com/DominikPeters/tikz-editor) by Dominik
Peters, used under the MIT license.

## Slides

**Acadus: Edit Slides** and the **Edit slides** link above a slide open a Beamer deck in an editor where you drag and
type on the slide. Changes are written into the `.tex` file. **Acadus: New Presentation** starts a deck from a
template. The editor exports to PowerPoint and PDF and presents in the browser. The slides are drawn by TeX, which has to
be installed. See <https://acadus.io/docs/slides.html>.

## Getting started

- Open the Acadus view in the Activity Bar, or run **Acadus: Get Started**. It asks what you want to do and
  sets up only that. The other parts are listed below with what they need.
- Used the Acadus plugin for PyCharm? Run **Acadus: Import Settings from PyCharm** to carry over the project
  settings. Tokens and keys are not imported, so enter them again.

Settings live in VS Code under `acadus.*`. Settings that choose a program to run (the `claude`, `codex`,
`acadus-exp` and `acadus-kb` paths) are ignored in a workspace you have not trusted, and Acadus starts no
programs there.

Requires VS Code 1.101 or newer.

## Links

- Documentation: <https://acadus.io/docs/>
- Source and issues: <https://github.com/RebelOfDeath/acadus>
- License: Apache-2.0
