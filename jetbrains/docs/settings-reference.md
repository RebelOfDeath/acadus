---
title: Settings Reference
---

# Settings Reference

Open **Settings → Tools → Acadus** to configure the plugin.

## Application-level settings

These apply to all projects.

| Setting | Description |
|---------|-------------|
| **Python interpreter** | Path to the Python interpreter (overridden by the project SDK) |
| **Execution timeout** | Maximum seconds a producer script may run |
| **AI backend** | `HTTP` (OpenAI-compatible) or `None` (disable AI rewrites) |
| **HTTP endpoint** | Base URL for the OpenAI-compatible API |
| **Model** | Model name passed to the API |
| **API key** | Stored in IDE password safe; never written to disk |
| **Auto-regen on save** | Regenerate fast producers when their inputs are saved |
| **Auto-regen max seconds** | Only auto-regen producers whose last run took under this threshold |

## Project-level settings (`.idea/acadus.xml`)

| Setting | Description |
|---------|-------------|
| **Manuscript root** | Directory containing the manuscript files |
| **LaTeX root document** | Overrides root-document resolution |
| **Generated values path** | Path for the generated `acadus-values.tex` file |
| **LaTeX PDF sync** | `OFF`, `NOTIFY`, or `AUTO` |
