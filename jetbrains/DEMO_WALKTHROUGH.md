# Acadus Demo Walkthrough

This document is a step-by-step script for demonstrating Acadus in a live pitch. It uses the example project in `python/examples/acadus-demo/`. Total demo time: approximately 5 minutes.

---

## Setup (before the pitch)

1. Install the plugin into PyCharm (Settings > Plugins > Install from Disk > `Acadus-0.1.0.zip`).
2. Open the `acadus-demo` project in PyCharm. Make sure a Python interpreter with `matplotlib` is configured.
3. Run `scripts/train.py` once manually to generate the initial `figures/loss.png` and `results/metrics.json`.
4. Open `paper/manuscript.md` in the editor.
5. Open the Acadus tool window (right sidebar).
6. Optionally: arrange the editor and tool window side by side for visibility.

---

## The demo

### Beat 1: "The provenance graph" (30 seconds)

> "This is a research project with a training script, some data, and a Markdown manuscript. Acadus has already indexed the project and built a provenance graph."

- Click the **Provenance Graph** tab in the tool window.
- Show the tree: `train: scripts/train.py` > `Inputs: data/raw.csv, scripts/train.py` > `Artifacts: fig_loss (figure), acc (value)` > `Bindings: paper/manuscript.md`.
- Point out: "Every figure and every number in the paper traces back to the script and data that produced it."

### Beat 2: "Everything is fresh" (15 seconds)

> "Right now, everything is fresh. The figure and the accuracy number in the manuscript match what the code last produced."

- Click the **Stale Artifacts** tab. Show "All artifacts are fresh."
- In the manuscript editor, point out the green gutter icons next to the figure and the accuracy line.
- Hover a green icon to show the provenance tooltip: producing script, inputs, output path, git commit.

### Beat 3: "Something changes" (30 seconds)

> "Now a researcher tweaks a hyperparameter."

- Open `scripts/train.py`.
- Change `LR = 0.05` to `LR = 0.08`. Save the file.
- Switch back to `manuscript.md`. The gutter icons have turned **yellow**.
- Switch to the tool window. The **Stale Artifacts** tab now shows two stale items:
  - `fig_loss: Input changed`
  - `acc: Input changed`

> "Acadus detected that the script changed, identified the two artifacts that depend on it, and marked them stale — both in the tool window and right here in the manuscript gutter. The paper can never silently go stale."

### Beat 4: "Regenerate" (45 seconds)

> "One click to fix it."

- Click **Regenerate All Stale Artifacts** (either the button in the tool window or from the Acadus menu).
- A progress bar appears while `train.py` runs.
- After completion:
  - The figure file on disk has been replaced with the new loss curve.
  - The inline number in the manuscript has changed from `92.40%` to the new value (e.g., `93.85%`).
  - The gutter icons are green again.

> "Acadus re-ran the training script, regenerated the figure, and updated the number in the manuscript — automatically, in place."

### Beat 5: "Reviewable rewrite" (45 seconds)

> "But the sentence around that number might need rewording. Acadus proposes a rewrite, but never applies it silently."

- A diff dialog appears showing the original sentence vs. the proposed sentence.
- Point out: the left side shows `92.40%`, the right side shows `93.85%` with adjusted wording.
- Click **Approve** to accept the rewrite, or **Reject** to keep the original wording.

> "If I approve, the prose updates. If I reject, the number stays synced — it's already correct — but the surrounding wording stays as I wrote it. The deterministic part always happens. The AI part is always my choice."

### Beat 6: "Provenance trace" (20 seconds)

> "Everything is traceable."

- Hover the green gutter icon next to the figure.
- Show the tooltip: `Produced by: scripts/train.py`, `Inputs: data/raw.csv, scripts/train.py`, `Output: figures/loss.png`, `Last produced at commit: a1b2c3d`.

> "I can see exactly which code, which data, and which git commit produced this figure. The provenance chain is never broken."

### Beat 7: "Claim grounding" (30 seconds)

> "What if someone hand-edits a number in the manuscript?"

- Manually change `93.85%` to `99.99%` in the manuscript.
- A yellow warning appears in the gutter and an inspection squiggly underlines the anchor.
- Hover: "Value does not match its source artifact."
- Press **Alt+Enter** > **Resync value from source artifact**. The number snaps back to `93.85%`.

> "Acadus catches it. The number in the prose is always verifiable against the source artifact. You can never accidentally ship a stale or incorrect number."

### Beat 8 (optional): "Citation checking" (20 seconds)

> "If you have the ARS citation verification tool installed, Acadus can also check that every citation in the manuscript resolves against Semantic Scholar, OpenAlex, Crossref, or arXiv."

- Show the Settings > Tools > Acadus page, point out the citation checking section and the license notice.
- (Only demo if ARS is actually installed; skip otherwise.)

---

## Closing statement (15 seconds)

> "Acadus turns the paper into a living, provenance-tracked document. Every figure, every number traces back to code and data. Nothing goes stale silently. The AI assists, but the researcher decides. This is the reproducibility layer research has been missing — and it lives right inside the IDE researchers already use."

---

## Troubleshooting the demo

| Issue | Fix |
|---|---|
| No gutter icons appear | Run **Acadus > Reindex Provenance Graph** from the menu. Ensure `.acadus/manifest.yaml` exists and the manuscript is in the `paper/` directory. |
| Script execution fails | Check that a Python interpreter with `matplotlib` is configured in Project Settings > Python Interpreter. |
| "Never produced" after regeneration | The script may have failed silently. Check the Runs tab in the tool window or `.acadus/runs/` for stderr output. |
| No rewrite dialog | The AI backend defaults to "None" (textual substitution). The diff only shows if the proposed wording differs from a straight value swap. Configure an HTTP endpoint in Settings > Tools > Acadus for richer rewrites. |

---

## LaTeX demo variant

If your audience uses LaTeX, demo with `acadus-demo-latex` instead. The beats are the same except:

- **Beat 2**: Show `\acadusvalue{acc}` in the `.tex` source and `acadus.sty` loaded via `\usepackage{acadus}`.
- **Beat 4**: After regeneration, show `acadus-values.tex` updated with the new value. Point out: "The author's `.tex` was never touched — only the generated file changed."
- **Beat 5**: The AI rewrite (if shown) protects math, citations, and commands. Show the masking: "The model only sees prose — `$\epsilon$` and `\cite{...}` are replaced with tokens, rewritten, then restored verbatim."
- **Beat 7**: Claim grounding works through the macro expansion chain: `\acadusvalue{acc}` → `acadus-values.tex` → source artifact.

> "LaTeX gives us an even cleaner model than Markdown. Instead of editing prose in place, values live in a generated include file. The author's document references them by macro. Regeneration writes the file, never the prose. The paper compiles normally — with or without Acadus installed."

---

## Key talking points for Q&A

- **"Why not a notebook?"** — Notebooks mix code and output but don't track provenance to the manuscript. Acadus connects the last mile: from output to published prose.
- **"Why PyCharm?"** — Researchers already use it. A plugin is zero-friction adoption vs. asking them to switch tools.
- **"What about LaTeX?"** — LaTeX is fully supported. Values propagate through a generated include file, figures through `\includegraphics` bindings, and the AI rewrite protects math, commands, and citations. It's a cleaner model than Markdown — the author's `.tex` is never modified.
- **"Is the AI rewrite safe?"** — The deterministic value substitution always happens regardless of AI. The AI only touches the surrounding wording, and only on explicit approval. In LaTeX, math and commands are masked before the model sees them — the model can't drop a `\cite` or mangle an equation.
- **"What about ARS licensing?"** — ARS is CC-BY-NC 4.0. Acadus never bundles, vendors, or downloads it. It's invoked as an external tool the user installed themselves. The core demo works fully without ARS.
- **"Does the document compile without Acadus?"** — Yes. `acadus.sty` defines fallback macros (`\acadusvalue{acc}` prints `[acadus:acc]` if the generated file is absent). The document always compiles.
