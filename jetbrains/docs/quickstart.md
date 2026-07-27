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

In your `.tex` file, place the cursor next to a number that comes from the script. Use **Acadus: Bind as Value** from the context menu to insert an `\acadusvalue{}` reference.

## 4. Regenerate

Click **Regenerate All Stale Artifacts** in the Acadus tool window toolbar, or use the gutter icon next to the binding.

## 5. Approve the rewrite

A dialog appears showing the old and new sentence. Review and approve.

## 6. Compile

By default, Acadus shows a notification that the PDF is out of date after propagation — click
**Compile** on it, or switch **LaTeX PDF sync** to **AUTO** in **Settings → Tools → Acadus** to
compile automatically every time.
