# Changelog

All notable changes to `@acadus-io/cli`, the `acadus` command, are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [3.4.0] - 2027-01-01

### Added

- Seven tools for Beamer decks: `acadus_slides_list`, `acadus_slides_inspect`, `acadus_slides_edit`, `acadus_slides_render`, `acadus_slides_create`, `acadus_slides_templates` and `acadus_slides_export`. `acadus mcp` now serves 81 tools, and 87 with `@acadus-io/tikz`. Rendering and exporting need TeX, and pictures need `pdftocairo` or Ghostscript.
- `acadus_list_skills` and `acadus_install_skill` offer the skill `slides`.

### Changed

- A Beamer deck beside the manuscript is a document of its own: it is not taken for the root document, and it compiles by itself.

## [3.3.0] - 2026-12-27

### Added

- `acadus_list_skills` and `acadus_install_skill` offer five more skills: `figure-options`, `tikz-diagrams`, `plain-writing`, `style-counts` and `citations`, each with its scripts and other files.
- `acadus setup` lists every part of Acadus with its state, and `acadus setup <name>` sets up one of them. `--json` is for scripts and agents.
- `acadus init` keeps the root document of a manuscript that is already there and adds the Acadus section to `AGENTS.md`.
- `acadus submit-check` checks the manuscript against a venue's rules, and `acadus mcp` serves `acadus_submission_check`, which makes 71 tools, and 77 with `@acadus-io/tikz`. It needs an acadus-kb with `submit-check`.
- Comment threads on manuscripts: `acadus mcp` serves `acadus_comments_list`, `acadus_comments_start` and `acadus_comments_reply`, so an agent reads what people asked on the `.tex` files and answers: 74 tools, and 80 with `@acadus-io/tikz`. Its messages are marked as from an agent.
- `acadus_tikz_search_icons` finds icons and logos in open icon sets, and the operation `addIcon` of `acadus_tikz_edit` draws
  one as TikZ paths. The search words are sent to api.iconify.design.
- `acadus status` tests the text rules of the manuscript (`% acadus:holds a < b` above a sentence) and lists those that do not hold, `--check` fails for them, and `acadus regenerate` ends with the ones the new values break. `acadus mcp` serves `acadus_check_rules` and `acadus_accept_rules`, and `acadus_check_text` and `acadus_apply_rules`, which have the configured model propose rules: 69 tools, and 75 with `@acadus-io/tikz`.
- `acadus mcp` serves `acadus_suggest_wording`, which has the configured model propose new wording for broken text rules.

### Changed

- `acadus regenerate` no longer calls a model for each paragraph that uses a changed value. The setting `acadus.ai.rewriteOnRegenerate` turns it on.

### Fixed

- The diagram tools: a node whose text or place uses a macro of the paper, such as `\acadusvalue`, is a node again and
  can be edited. It was treated as a loop.
- The diagram tools: a color such as `{rgb,255:red,51;green,136;blue,187}` inside `\tikzset` no longer loses the styles.

## [3.2.0] - 2026-12-23

### Added

- Five tools for TikZ figures, `acadus_tikz_list`, `acadus_tikz_inspect`, `acadus_tikz_edit`, `acadus_tikz_render` and `acadus_tikz_import_image`. Their engine is a package of its own that you add with `npm install -g @acadus-io/cli @acadus-io/tikz`. With it `acadus mcp` serves 70 tools, without it 65. `acadus_check_environment` reports the state.

## [3.1.0] - 2026-12-22

### Added

- `acadus mcp` serves two MCP Apps cards for hosts that render them, such as ChatGPT and Claude. `acadus_status` shows a status card with stale results by producer and buttons to regenerate them or explain why they are stale. `acadus_list_pending_rewrites`, `acadus_regenerate` and `acadus_regenerate_all_stale` show a card that highlights the changed numbers of each proposed rewrite, with Approve and Reject buttons. The cards are `ui://` resources with no network access, and tool results and descriptions are unchanged for hosts that show text.

### Changed

- `acadus_kb_create` and `acadus_kb_link` work in a folder that is not an Acadus project.

## [3.0.0] - 2026-12-21

All Acadus packages now share one version and are released together, starting with 3.0.0. `@acadus-io/cli` had no earlier release.

First release. The command `acadus` runs the engine of the VS Code extension and the JetBrains plugin without an IDE, so a project works in all of them.

### Added

- `acadus init [--template <name>]` sets up an Acadus project in the current folder.
- `acadus status [--json] [--check]` shows stale results with the reason, unbound results and problems. With `--check` the exit code is non-zero when something is stale.
- `acadus regenerate [artifact-id...]` and `acadus regenerate --all-stale` rerun producers and update the manuscript.
- `acadus tool <name> [json]` runs one Acadus tool and prints its JSON result; `acadus tool --list` lists them.
- `acadus mcp` serves the IDE-independent `acadus_*` tools over MCP on stdin and stdout, for coding agents such as Claude Code.
- Every command takes `-C <dir>` to name the project folder. Without it the folder comes from `ACADUS_PROJECT_DIR`, then `CLAUDE_PROJECT_DIR`, then the nearest folder at or above the current one that has `.acadus/`.
- The package is licensed under Apache-2.0 and is published to npm as `@acadus-io/cli`.
- `acadus mcp` words its tool descriptions for a coding agent (no IDE approval wording), sends MCP `instructions`, drops next steps that name a tool it does not serve, and adds `valueChanges` (old and new text and `file:line` of each use) to the results of `acadus_regenerate`, `acadus_regenerate_all_stale` and `acadus_propagate_from_outputs`. It now serves `acadus_kb_connect_agents`, which the next steps of `acadus_status` and `acadus_kb_status` name.
- `acadus tool` prints a plain text result, such as `read_run_log`, as it is. It used to fail with a JSON parse error.
