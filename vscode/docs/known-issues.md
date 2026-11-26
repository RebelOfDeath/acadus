# Known issues and follow-up work

State at the 0.1.0 pre-release (2026-11-27). Every workstream of the port is merged; the parity audits (docs/audit/audit-a.md, audit-c.md, audit-b.md if present) and the UI and performance review (docs/audit/ui-review.md) found the items below. Items fixed before the release are removed from this list; the rest are open. Each item names the parity ID where there is one, the place in the code, and the workstream area that owns it (see the ownership table in docs/agent-brief.md).

## Open functional gaps

- SUP-01 (kit, forms): the Checkbox and Select components listened for `vsc-change`, which `@vscode-elements/elements` never dispatches, so form fields did not submit their values. Check that the fix landed (packages/webview-ui/src/kit/Checkbox.tsx, Select.tsx, forms/widgets.tsx) and that every form submits every field (Initialize, Register Producer, Declare Artifact, Record Result, Feedback, Change Paper Template, the PDF toolbar, trajectory filters, Zotero view).
- RUN-24, RUN-35, RUN-36 (exp): `parseTargetList` (packages/core/src/exp/TargetCatalog.ts) must read `implicit` from acadus-exp; otherwise a producer's timeout is ignored on the default run and the target picker shows on every Regenerate.
- SET-06, SET-11, SET-15, SET-17: no commands for Configure Agent Roles, Set Overleaf Token and Clear Overleaf Token.
- PRV-27: staleness is not recomputed when the Python extension activates or the selected interpreter changes; docs/user/coming-from-pycharm.md should say plainly that the LaTeX state hash with a non-default values file or root document reproduces only after Import Settings from PyCharm.
- SUP-17: right after Initialize, a startup race can show "No Acadus project is open" and make compile or Overleaf connect fail.
- SUP-02: the Initialize preview lists files as left as they are that the run then modifies (core scaffold dryRun).
- DSK-53: when the extension host is killed, `acadus-kb serve web` keeps running, with its token in argv.
- PRV-09: a duplicate artifact id gives two Problems entries; dedupe with the manifest diagnostics (decision L19).
- PRV-17, PRV-34, PRV-36: Register as Producer has no editor context menu entry; docs/user/artifacts.md mentions json.dump, which the Declare Artifact quick fix does not offer.
- IDX-04: double-click on a run row in the Experiments view opens nothing.
- IDX-31: an experiment target in the trajectory opens the YAML file; the docs say the Experiments view.
- ACT-01: Initialize does not leave the PDF preview open beside the root document.
- ACT-102: the walkthrough lacks steps for the AI backend and key and the Overleaf token; `acadus.setupWalkthroughShown` is unused; the knowledge base step completes when the command runs, not when a knowledge base exists.
- AGT-15: with no VS Code language model, the vscode-lm role says "not installed".
- AGT-34: the Overview shows the MCP server state, but there is no Start or Stop.
- Manifest writer: keeps comments, but changes the spacing before trailing comments on some lines.

## User interface (docs/audit/ui-review.md)

- Problems rows for stale bindings carry no artifact id.
- A compile failure shows in the PDF panel, a toast and the Problems panel at once, and the stale banner stays above the error card.
- The view welcome of a folder without a manifest has three equal buttons; only Initialize should be a button.
- Notification texts: title and body run together, the useful half gets cut, one leaks a home-directory path, and Initialize repeats itself.
- Forms differ in width, button case and titles; figure rows show Selector and Format placeholders; the Initialize preview is below the fold at 860 px.
- The walkthrough shows literal backticks; 17 command titles carry a second prefix and ellipsis use is inconsistent; the Settings editor shows generated names such as "Mcp: Exp".
- The Provenance tree truncates the reason text; the Zotero unreachable state repeats itself and its icon is misaligned; the Experiments toolbar and Problems column need room.
- The knowledge base tab in high contrast looks the same as dark (acadus-kb's own page).

## Performance (docs/audit/ui-review.md)

- BindingDecorations.apply costs about 3.4 ms per keystroke because each decoration carries a MarkdownString hover; drop it, the hover provider already shows the text.
- Opening the Acadus sidebar starts four webview processes (about 480 MB); make Runs, Experiments and Zotero collapsed by default.
- File hashing reads whole files and hashes them in one synchronous call on the extension host (353 ms for 512 MB); hash in streamed chunks through the FileSystem seam.
- Every webview ships its own copy of the kit CSS (about 41 KB) and the codicon font twice.

## Tests

- Some process and git tests are still sensitive to heavy machine load (ClaudeCliEngineTest, KnowledgeBaseService git cases); they pass on CI and alone. Make them wait for real conditions, as the engine timeout tests now do.
- Audit tests marked `it.fails` with a parity ID (packages/core/test/audit/, packages/core/test/exp/auditRunning.test.ts, packages/extension/test/unit/audit/) document open gaps; remove `.fails` when the gap is fixed.
- Not run anywhere yet: Windows and Linux (use the manual workflow), a remote SSH or dev container window, Copilot agent mode with a signed-in model, the Claude Code VS Code extension.

## Process notes

- The docs site build and GitHub Pages workflow may not be in place; until the docs are published, the help links (DOCS_BASE_URL in packages/extension/src/help/docs.ts) return 404.
- During the audits, probes made real `claude` calls four times (about 0.96 USD in total) before the guard existed. `ACADUS_FORBID_REAL_ENGINES` now makes that impossible in every test and launcher; keep it set in any new harness.
- The current screenshot set (240 images) is kept outside git, in the U1 review worktree; regenerate with scripts/capture-current/run.mjs.
