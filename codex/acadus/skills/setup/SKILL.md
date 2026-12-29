---
name: setup
description: Show what Acadus can do in this folder with the state of each part, and set up one part. Use when the person asks what Acadus offers, how to start, or how to begin with one part such as references, figures, papers, experiments or Overleaf.
---

In Codex, pass `projectPath`, the absolute path of the folder you work in, on every `acadus_*` call. The plugin's server starts in the plugin's own folder and does not know the project.

Help the person start with one part of Acadus. Every part works without the others, so set up only the one they
choose.

1. Run `acadus setup --json` in the project folder. If the shell does not find `acadus`, run
   `npx -y @acadus-io/cli setup --json`. It lists every feature with its state: `ready`, `needs` (with what is
   missing) or `in_use`. It changes nothing. If the command is unknown, the CLI is older than this plugin: say
   that `npm install -g @acadus-io/cli@latest` updates it.
2. If the person named a feature or described one, take that one. Otherwise ask one question, "What do you want
   to do?", with the features whose `group` is `job` as the choices, in the order of the list. Then name the
   others in one line under "Also available", with their state.
3. If the feature is `in_use`, say so and offer to use it. If it needs something, show the command in `fix`, or
   say what is missing when there is no command, and ask before you install anything.
4. Otherwise do what the table says. Work out from the project what you can (the manuscript folder, the `.bib`
   file, the scripts) and ask at most one question at a time. Do not suggest the other features as next steps.

<!-- features: written by scripts/sync-setup-catalogue.py -->

| Name | What the person gets | What you do |
| --- | --- | --- |
| `numbers` | Keep the numbers in my paper current | Follow `$acadus:init`. |
| `references` | Check my references | Call `acadus_check_citations`, or use the `citations` skill. |
| `figures` | Draw a figure | Use the `tikz-diagrams` skill. |
| `papers` | Ask my papers | Ask where the knowledge base goes (`literature/` by default), then call `acadus_kb_create`, or `acadus_kb_link` for one the person has. |
| `experiments` | Run experiments | Run `acadus setup experiments`, then use the `acadus-exp` skill when it is installed. |
| `overleaf` | Sync with Overleaf | Ask for the project's git link, then call `acadus_overleaf_connect`. The person stores the git token themselves; never ask for it in the chat. |
| `slides` | Make slides | Use the `slides` skill. |
| `pdf` | Compile and preview the PDF | Call `acadus_compile_manuscript`. |
| `zotero` | Add references from Zotero | Call `acadus_zotero_search`, then `acadus_bib_add_references`. |
| `rewrites` | Reword claims that are no longer true | Follow `$acadus:regenerate`. |
| `rules` | Check that the text still holds | Follow the rules part of the `acadus` skill. |
| `comments` | Comment on the paper | Call `acadus_comments_list`, and answer with `acadus_comments_reply`. |
| `template` | Move to another venue template | Call `acadus_prepare_template_migration`, and `acadus_apply_template_migration` after the person agrees. |
| `submission` | Check before submitting | Call `acadus_submission_check`. |
| `ideas` | Work out ideas and plans | Use the `acadus-kb` skill. |
| `agents` | Let coding agents use Acadus | The tools are connected when `acadus_status` answers. |

<!-- /features -->

Never ask for a password, an API key or a git token in the chat. Tell the person where to put it: an environment
variable in their own terminal, or the settings of their editor.
