# Known issues and follow-up work

State at the 0.1.0 release (2026-11-27). Every workstream of the port is merged. The parity audits (docs/audit/audit-a.md, audit-b.md, audit-c.md), the UI and performance review (docs/audit/ui-review.md) and the cross-IDE check (scripts/crosside/README.md) found the items below; what was fixed before the release is not listed. Each item names the parity ID where there is one, the place in the code, and the area that owns it (ownership table in docs/agent-brief.md). Audit tests marked `it.fails` with a parity ID document open gaps; remove `.fails` when a gap is fixed.

## Fix first: Overleaf sync can lose data

Until these are fixed, use Overleaf sync only on projects without binary files that change on both sides, and keep a copy of the Overleaf project.

- OVL-10 (core overleaf): a binary file changed on both sides is read as UTF-8 for the conflict review; the local bytes are overwritten and the corrupted copy is pushed.
- OVL-05 (core overleaf): when the sync root widens to the project root, a pull writes Overleaf-only root files (for example README.txt) and the next push deletes them from Overleaf.
- OVL-04 (core overleaf): a push interrupted between staging and commit leaves the shadow clone dirty, and pulls and pushes fail until `.acadus/overleaf-shadow/` is deleted.

## Functional gaps

- XC-38 (extension shell): the focus refresh reads only the project root and `.acadus/` (`WorkspaceManager.addFocusFolders` has no caller), so an input added elsewhere while the window was unfocused is not seen until the next event.
- MAN-47, XC-15 (shell, PDF): a compile with no root document shows the previous result, and an undismissed compile notification suppresses later compile results.
- RWR-06, RWR-09 (core ai): the old-value check and the substitution fallback run on masked text, so digits inside a placeholder match and a proposal can be damaged (the plugin has the same flaw).
- RWR-19 (forms, run): rewrite offsets are computed before the first approval, so later rewrites in the same file are skipped (the plugin has the same behaviour).
- SET-14 (extension kb): Open Knowledge Base does not report an empty command prefix or a plain-http server address before acting (core `KbServers.problem` has the check; the extension flow does not call it). Tests: packages/extension/test/unit/audit/auditASettings.test.ts.
- SET-06, SET-11, SET-15, SET-17: no commands for Configure Agent Roles, Set Overleaf Token and Clear Overleaf Token.
- PRV-27: staleness is not recomputed when the Python extension activates or the selected interpreter changes; docs/user/coming-from-pycharm.md should say that the LaTeX state hash with a non-default values file or root document reproduces only after Import Settings from PyCharm.
- SUP-17: right after Initialize, a startup race can show "No Acadus project is open" and make compile or Overleaf connect fail.
- SUP-02 (core scaffold dryRun): the Initialize preview lists files as left as they are that the run then modifies.
- PRV-09: a duplicate artifact id still gives a Problems entry on line 1 (packages/extension/src/problems/manifestLocator.ts does not recognise that message).
- PRV-34, PRV-36: the "Register a producer" links in the Overview and the empty Provenance view only show a message when no Python editor is active; they should run the command, which now opens a file picker.
- IDX-04: double-click on a run row in the Experiments view opens nothing.
- AGT-34: the Overview shows the MCP server state, but there is no Start or Stop.
- XC-28: the webview forms have no help link.
- The manifest writer keeps comments but changes the spacing before trailing comments on some lines.

## User interface (docs/audit/ui-review.md)

- The view welcome of a folder without a manifest has three equal buttons; only Initialize should be a button.
- Notification texts: title and body run together, the useful half gets cut, one leaks a home-directory path, and Initialize repeats itself.
- Forms differ in width, button case and titles; figure rows show Selector and Format placeholders; the Initialize preview is below the fold at 860 px.
- The walkthrough shows literal backticks; 17 command titles carry a second prefix and ellipsis use is inconsistent; the Settings editor shows generated names such as "Mcp: Exp".
- The Provenance tree truncates the reason text; the Zotero unreachable state repeats itself and its icon is misaligned; the Experiments toolbar and Problems column need room.
- The knowledge base tab has no high-contrast look, because acadus-kb's web UI has no such theme (requested upstream in PORT_NOTES.md).

## Performance (docs/audit/ui-review.md)

- Opening the Acadus sidebar starts four webview processes (about 480 MB); make Runs, Experiments and Zotero collapsed by default.
- Every webview ships its own copy of the kit CSS (about 41 KB) and the codicon font twice.
- The first Acadus command in a folder without a manifest costs about 70 ms, mostly loading the 2.1 MB bundle; splitting the bundle would help.

## Documentation

- About 40 small corrections across docs/user/ are listed in docs/audit/audit-b.md by section; 29 `verify: E6` markers remain in docs/user/.
- The docs site build (site/build.py) and the publish workflow (.github/workflows/docs.yml) exist, but GitHub Pages is not enabled for the private repository, so the help links (DOCS_BASE_URL in packages/extension/src/help/docs.ts) return 404. Enable Pages with source branch gh-pages and set the real address.

## Tests and platforms

- The v0.1.0 tag's release workflow failed on one integration test in the kb suite, "an experiment target is revealed in the Experiments view, and opens the file when the view cannot show it" (IDX-31, extension kb and views): on the Linux runner the reveal returned false. Every other suite that ran passed. No GitHub release was created; a VSIX built locally from the tagged commit is the 0.1.0 build until this test is fixed and the release is rerun (`gh run rerun` on the Release workflow, or delete and push the tag again).

- A few process and git tests can still fail under very heavy machine load (some ClaudeCliEngine cases, LaTeXCompilationProcessTree, one KnowledgeBaseService case); they pass on CI and alone. The editor suite's Bind as Figure undo test failed once in a combined run after a rebuild.
- Not run anywhere yet: Windows and Linux (use the manual workflow), a remote SSH or dev container window, Copilot agent mode with a signed-in model, the Claude Code VS Code extension, a real Overleaf or Zotero account, state that must survive a VS Code restart (OVL-02, OVL-12, RWR-15, MAN-61).

## Process notes

- During the audits, probes made real `claude` calls five times (about 0.99 USD in total) before the guard existed, and two probes read the machine's local Zotero API (read only). `ACADUS_FORBID_REAL_ENGINES` now makes real engine calls impossible in every test and launcher, and a guard test fails if a new launcher omits it.
- The current screenshot set (240 images) is kept outside git, in the U1 review worktree; regenerate with scripts/capture-current/run.mjs.
