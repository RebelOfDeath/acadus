# Acadus Demo Walkthrough

This document is a step-by-step script for demonstrating Acadus in a live pitch. It uses the example project in `python/examples/acadus-demo-latex/`. Total demo time: approximately 5 minutes.

---

## Setup (before the pitch)

1. Install the plugin into PyCharm (Settings > Plugins > Install from Disk > the latest `Acadus-*.zip`).
2. Open the `acadus-demo-latex` project in PyCharm. Make sure a Python interpreter with `matplotlib` is configured, and that a TeX distribution with `latexmk` is installed for compiling the manuscript.
3. Run `scripts/train.py` once manually to generate the initial `figures/loss.pdf` and `results/metrics.json`.
4. Open `paper/main.tex` in the editor.
5. Open the Acadus tool window (right sidebar).
6. Optionally: arrange the editor and tool window side by side for visibility.

---

## The demo

### Beat 1: "The provenance graph" (30 seconds)

> "This is a research project with a training script, some data, and a LaTeX manuscript. Acadus has already indexed the project and built a provenance graph."

- Click the **Provenance Graph** tab in the tool window.
- Show the tree: `train: scripts/train.py` > `Inputs: data/raw.csv, scripts/train.py` > `Artifacts: fig_loss (figure), acc (value)` > `Bindings: paper/main.tex`.
- Point out: "Every figure and every number in the paper traces back to the script and data that produced it."

### Beat 2: "Everything is fresh" (15 seconds)

> "Right now, everything is fresh. The figure and the accuracy number in the manuscript match what the code last produced."

- Click the **Stale Artifacts** tab. Show "All artifacts are fresh."
- In the manuscript editor, point out the green gutter icons next to the `% acadus:figure` comment and the `\acadusvalue{acc}` line.
- Hover a green icon to show the provenance tooltip: producing script, inputs, output path, git commit.

### Beat 3: "Something changes" (30 seconds)

> "Now a researcher tweaks a hyperparameter."

- Open `scripts/train.py`.
- Change `LR = 0.05` to `LR = 0.08`. Save the file.
- Switch back to `main.tex`. The gutter icons have turned **yellow**.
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
  - `acadus-values.tex` has been rewritten so `\acadusvalue{acc}` now resolves to the new value (e.g., `93.85%` instead of `92.40%`). Point out: "The author's `main.tex` was never touched — only the generated values file changed."
  - The gutter icons are green again.

> "Acadus re-ran the training script, regenerated the figure, and updated the number the manuscript displays — automatically, without touching the author's source."

### Beat 5: "Reviewable rewrite" (45 seconds)

> "But the sentence around that number might need rewording. Acadus proposes a rewrite, but never applies it silently."

- A diff dialog appears showing the original sentence vs. the proposed sentence.
- Point out: the left side shows `92.40%`, the right side shows `93.85%` with adjusted wording.
- Click **Approve** to accept the rewrite, or **Reject** to keep the original wording.
- Point out the masking: the model only sees prose — math and commands like `\ref{...}` are replaced with tokens, rewritten around, then restored verbatim. The model can't drop a reference or mangle an equation.

> "If I approve, the prose updates. If I reject, the number stays synced — it's already correct — but the surrounding wording stays as I wrote it. The deterministic part always happens. The AI part is always my choice."

### Beat 6: "Provenance trace" (20 seconds)

> "Everything is traceable."

- Hover the green gutter icon next to the figure.
- Show the tooltip: `Produced by: scripts/train.py`, `Inputs: data/raw.csv, scripts/train.py`, `Output: figures/loss.pdf`, `Last produced at commit: a1b2c3d`.

> "I can see exactly which code, which data, and which git commit produced this figure. The provenance chain is never broken."

### Beat 7: "Claim grounding" (30 seconds)

> "What if someone hand-edits a value?"

- Manually change `93.85%` to `99.99%` in `acadus-values.tex` (or edit the underlying `results/metrics.json`).
- A yellow warning appears in the gutter next to `\acadusvalue{acc}` and an inspection squiggly underlines it.
- Hover: "Value does not match its source artifact."
- Press **Alt+Enter** > **Resync value from source artifact**. The value snaps back to `93.85%`.

> "Acadus catches it. Claim grounding works through the macro expansion chain: `\acadusvalue{acc}` → `acadus-values.tex` → source artifact. The number in the prose is always verifiable against the source artifact. You can never accidentally ship a stale or incorrect number."

### Beat 8 (optional): "Citation checking" (20 seconds)

> "Acadus also checks that every citation in the manuscript resolves — against Semantic Scholar, OpenAlex, Crossref, or arXiv — via the ARS Claude Code plugin, which Acadus registers automatically when the project is initialized."

- Show the Settings > Tools > Acadus page, point out the citation checking section and the license notice.
- (Only demo if the `claude` CLI is installed and authenticated; skip otherwise.)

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
| No rewrite dialog | The AI backend defaults to the Claude Code CLI — make sure `claude` is on PATH and authenticated. The diff only shows if the proposed wording actually differs from the original. Falls back to "None" (textual substitution, no dialog) if no backend is configured. |
| Manuscript doesn't compile | Check that a TeX distribution with `latexmk` is installed and configured under Settings > Tools > Acadus. |

---

## Key talking points for Q&A

- **"Why not a notebook?"** — Notebooks mix code and output but don't track provenance to the manuscript. Acadus connects the last mile: from output to published prose.
- **"Why PyCharm?"** — Researchers already use it. A plugin is zero-friction adoption vs. asking them to switch tools.
- **"Why LaTeX only?"** — Values propagate through a generated include file (`acadus-values.tex`), figures through `\includegraphics` bindings, and the AI rewrite protects math, commands, and citations. Instead of editing prose in place, values live in a generated file that the author's document references by macro — the author's `.tex` is never modified, and the paper compiles normally with or without Acadus installed.
- **"Is the AI rewrite safe?"** — The deterministic value substitution always happens regardless of AI. The AI only touches the surrounding wording, and only on explicit approval. Math and commands are masked before the model sees them — the model can't drop a `\cite` or mangle an equation.
- **"What about ARS licensing?"** — ARS is CC-BY-NC 4.0 (noncommercial use only), which is why Acadus is internal-tool-only rather than a commercial product. Acadus registers ARS's marketplace automatically via `.claude/settings.json` when a project is initialized; the core demo works fully without it too.
- **"Does the document compile without Acadus?"** — Yes. `acadus.sty` defines fallback macros (`\acadusvalue{acc}` prints `[acadus:acc]` if the generated file is absent). The document always compiles.
