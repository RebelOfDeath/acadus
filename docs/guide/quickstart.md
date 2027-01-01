---
title: Quickstart
order: 3
description: One complete loop in ten minutes, using the iris example project.
section: Start
---

# Quickstart

This page follows one job of the first screen, **Keep the numbers in my paper current**. The others need no project, see [Install](install.md#use-one-part-or-all-of-them).

In about ten minutes you will change a script, watch a number in a paper go stale, and let Acadus fix it. You use the iris example, a small paper about classifying flowers.

You need Acadus installed in your editor ([Install](install.md)), git and Python 3.12 or later.

## 1. Open the example

The example is in the Acadus repository. Get a copy of it, and install what its scripts need in a virtual environment inside the example:

```
git clone https://github.com/RebelOfDeath/acadus.git
cd acadus/examples/iris-classification
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

On Windows, the last line is `.venv\Scripts\pip install -r requirements.txt`. Acadus runs the scripts with the `.venv` in the project folder. In PyCharm, choose it as the project's interpreter.

Open this folder, `acadus/examples/iris-classification/`, as a project in VS Code or PyCharm.

The folder has a script `scripts/train.py`, a paper `paper/main.tex`, and the file `.acadus/manifest.yaml` that links them.

## 2. Make the first run

A fresh copy has no run history, so every result counts as stale.

- **In VS Code:** run **Acadus: Regenerate All Stale Artifacts** from the Command Palette.
- **In PyCharm:** click the play button in the Acadus tool window.

Acadus reruns the scripts, saves the figures and writes the numbers to `acadus-values.tex`.

## 3. Find a number in the paper

Open `paper/main.tex`. Look for the sentence about test accuracy. It contains `\acadusvalue{acc}`, which prints the accuracy that `train.py` wrote. Nothing is typed by hand.

## 4. Change the code

Open `scripts/train.py` and change `MAX_EPOCHS = 200` to `MAX_EPOCHS = 40`. Save the file. If the accuracy happens to stay the same, change `SEED` instead.

The accuracy, the F1 score and the figures that depend on the script now show a warning. Acadus found that the script changed since the last run.

## 5. Regenerate

Put the cursor on `\acadusvalue{acc}`. Use **Regenerate and Propagate** from the quick fix menu in VS Code, or press Alt+Enter in PyCharm with the TeXiFy plugin. Or regenerate everything that is stale, as in step 2.

Acadus reruns `train.py` and writes the new accuracy into `acadus-values.tex`. Your own `.tex` text stays as it is until you approve new wording.

## 6. Check the text

The number is up to date, but the words around it may claim something that is no longer true. Click **Check Text** above `main.tex`. A model proposes rules for the claims it finds, and you tick the ones that fit their sentence. After the next run Acadus tests them and marks each claim that no longer holds. **Suggest Wording** on such a claim shows the old and a new sentence side by side, and you approve or reject it. See [Keep claims true](manuscript.md#keep-claims-true).

This step needs an AI backend, by default your Claude Code login. You can skip it.

## 7. Compile

Click **Compile now** in the notification. The PDF now shows the new accuracy and the new figures.

## Do the same from a terminal

```
acadus status
acadus regenerate --all-stale
```

In Claude Code, `/acadus:status` and `/acadus:regenerate` do the same.

## Next

- [Concepts](concepts.md), to learn the words Acadus uses
- [Manuscript](manuscript.md), to use this in your own paper

Full reference: [agent docs](../agents/index.md)
