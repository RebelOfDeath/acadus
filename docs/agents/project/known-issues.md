---
title: Known issues and limits
order: 630
description: Open defects and deliberate limits of the IDE plugins, with the cases where the two IDEs behave differently.
section: Project
---

This page lists behavior that a user or an agent can run into and that is not fixed. It is written from the code and the audits of the VS Code extension and the PyCharm plugin. Symptom-oriented fixes for common failures are in [Troubleshooting](../manuscript/troubleshooting.md). Limits of acadus-kb and acadus-exp are in their own pages ([acadus-kb troubleshooting](../kb/troubleshooting.md), [Support matrix](../exp/support.md)).

## Overleaf git sync can lose data in three cases

Until these are fixed, use the git sync on projects without binary files that change on both sides, and keep a copy of the Overleaf project. The [Overleaf MCP](../integrations/overleaf-mcp.md) is not affected, but it cannot carry binary files.

- A binary file changed on both sides is read as UTF-8 for the conflict review. The local bytes are overwritten and the damaged copy is pushed.
- When the sync root widens to the project root, a pull writes files that exist only on Overleaf (for example `README.txt`) and the next push deletes them from Overleaf.
- A push interrupted between staging and commit leaves the shadow clone dirty. Pulls and pushes then fail until `.acadus/overleaf-shadow/` is deleted.

## Rewrites

- `acadus.ai.context` has no effect in regeneration. Both IDEs hand the model the whole paragraph around the binding as the sentence to rewrite.
- The old-value check and the substitution fallback run on text in which LaTeX is masked, so digits inside a placeholder can match, and a proposal can be damaged.
- Rewrite offsets are computed before the first approval, so later rewrites in the same file can be skipped when an earlier one changes the text length.

## Differences between the IDEs

| Behavior | PyCharm | VS Code |
|---|---|---|
| Backslash in a value written to the values file | Writes `\textbackslash\{\}`, which prints `\{}` | Writes `\textbackslash ` |
| Inspection message for a stale binding | The message without id and producer | Appends `: <id> (producer <P>)` |
| Option-less `\includegraphics` after a `% acadus:figure` comment | The comment's binding can be lost | The nearest comment is used |
| Auto-regeneration on save | Runs before the save, in no fixed order | Runs after the save, in dependency order |
| Manifest problems | Shown in the Issues view | Schema violations in Problems (none when the Red Hat YAML extension is installed), other problems in the Issues view |
| IDE Settings editor | A settings page | Generated names such as "Mcp: Exp" for some groups |

## Gaps in VS Code

- The focus refresh reads only the project root and `.acadus/`, so an input added elsewhere while the window was unfocused is not seen until the next event.
- A compile with no root document shows the previous result, and an undismissed compile notification suppresses later compile results.
- Staleness is not recomputed when the Python extension activates or the selected interpreter changes.
- Right after Initialize, a startup race can show "No Acadus project is open" and make compile or Overleaf connect fail. Reindex or reopen the window.
- The Initialize preview lists files as left alone that the run then modifies.
- A duplicate artifact id gives a Problems entry on line 1.
- Open Knowledge Base does not report an empty command prefix or a plain-http server address before acting.
- There are no commands for configuring agent roles, or for setting or clearing the Overleaf token. Use the settings and the Overleaf view.
- The manifest writer keeps comments but can change the spacing before trailing comments.
- The Experiments view does nothing on a double-click of a run row. The Overview shows the state of the MCP server but offers no start or stop.
- The knowledge base tab has no high-contrast look, because the acadus-kb web UI has no such theme.
- Windows, Linux, remote SSH windows and dev containers are not covered by regular test runs.

## Limits by design

- The Overleaf MCP server accepts only allow-listed clients and individual premium plans ([Overleaf MCP](../integrations/overleaf-mcp.md)).
- The IDE plugins cannot read each other's settings. Only `Import Settings from PyCharm` crosses over, and only once.
- The headless CLI has no workspace trust prompt, so it never reads program paths from the project's settings file ([Headless CLI](../integrations/headless-cli.md#settings)).
- `acadus.sty` and the generated values file are the only LaTeX that Acadus writes. Other LaTeX build systems need the values file included by hand.

## Reporting

Report defects at `https://github.com/RebelOfDeath/acadus/issues` with the version of the part involved (`acadus-kb --version`, `acadus-exp --version`, the plugin or extension version, `acadus --version`) and the text of the error.
