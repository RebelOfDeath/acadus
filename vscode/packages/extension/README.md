# Acadus

Acadus keeps a LaTeX research manuscript in step with the Python code that produced its results. It tracks which script produced which figure or value, marks results that went stale, and re-runs producers when you ask.

The extension activates in folders that contain `.acadus/manifest.yaml` (the same file the Acadus plugin for PyCharm writes), and when you run one of its commands. In a folder without a manifest it does nothing in the background.

## Getting started

- Open the Acadus view in the Activity Bar, or run **Acadus: Get Started**.
- In a new project, run **Acadus: Initialize Research Project**.
- Coming from PyCharm? Run **Acadus: Import Settings from PyCharm** to carry over the project settings you had there. Tokens and keys are not imported; enter them again.

Settings live in VS Code under `acadus.*`. Settings that choose a program to run (the `claude`, `codex`, `acadus-exp` and `acadus-kb` paths) are ignored in a workspace you have not trusted, and Acadus starts no programs there.

Requires VS Code 1.101 or newer.
