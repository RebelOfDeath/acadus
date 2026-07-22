---
title: Quickstart
---

# Quickstart

This walkthrough takes you from a bare Python + LaTeX project to an approved rewrite in about ten minutes.

## 1. Initialize the project

Right-click the project root in the **Project** view and choose **Acadus → Initialize Research Project…**, or open **Tools → Initialize Research Project…**.

This creates `.acadus/manifest.yaml`.

## 2. Register a producer

Right-click your Python script and choose **Register as Producer**. Fill in the artifact details — what file does the script write, and what kind (figure or value)?

## 3. Bind a value in the manuscript

In your `.tex` file, place the cursor next to a number that comes from the script. Use **Acadus: Bind as Value** from the context menu to insert an `\acadusvalue{}` reference.

## 4. Regenerate

Click **Regenerate All Stale Artifacts** in the Acadus tool window toolbar, or use the gutter icon next to the binding.

## 5. Approve the rewrite

A dialog appears showing the old and new sentence. Review and approve.

## 6. Compile

Acadus automatically compiles the PDF after propagation (depending on your sync mode in **Settings → Tools → Acadus**).
