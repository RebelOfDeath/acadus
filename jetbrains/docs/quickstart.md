---
title: Quickstart
---

# Quickstart

This walkthrough takes you from a bare Python + LaTeX project to an approved rewrite in about ten minutes.

## 1. Initialize the project

Open **Tools → Initialize Research Project…**.

This creates `.acadus/manifest.yaml`, a `CLAUDE.md` snippet and `.claude/skills/acadus/SKILL.md`
(so AI coding agents learn the binding conventions too), and a manuscript skeleton — optionally
starting from a real venue template (ACM, IEEE, NeurIPS, ICML, ICLR, AAAI) instead of a bare
skeleton; see [Paper Templates](paper-templates.md).

## 2. Register a producer

Right-click your Python script and choose **Register as Producer**. Fill in the artifact details — what file does the script write, and what kind (figure or value)?

## 3. Bind a value in the manuscript

In your `.tex` file, replace a number that comes from the script with `\acadusvalue{<artifact id>}`,
for example `\acadusvalue{accuracy}`, using the artifact id you registered in step 2. See
[Binding the Manuscript](binding-manuscript.md) for figures.

## 4. Regenerate

Click **Regenerate All Stale Artifacts** in the Acadus tool window toolbar. With TeXiFy installed,
you can also press Alt+Enter on a stale binding and choose **Regenerate and Propagate**.

## 5. Approve the rewrite

A dialog appears showing the old and new sentence. Review and approve.

## 6. Compile

By default, Acadus shows a notification that the PDF is out of date after propagation — click
**Compile** on it, or switch **LaTeX PDF sync** to **AUTO** in **Settings → Tools → Acadus** to
compile automatically every time.
