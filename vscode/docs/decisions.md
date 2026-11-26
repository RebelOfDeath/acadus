# Decisions

Decisions for the port, made by the user or the lead. Every workstream follows them; a workstream that needs one changed asks the lead. The item IDs refer to `docs/parity/`.

## Made by the user (2026-11-26)

- D1. IDE settings stay isolated. The extension keeps its settings in VS Code (`acadus.*` user and workspace settings, `workspaceState`, SecretStorage) and never writes `.idea/`. Shared project state under `.acadus/`, `acadus.conf`, `CLAUDE.md` and `.claude/` stays shared and byte-compatible.
- D2. Own PDF viewer with pdf.js in a webview.
- D4. The MCP server runs inside the extension host over Streamable HTTP on 127.0.0.1 with a bearer token.
- D5. Repository `JetBrains-Research/acadus-vscode`.

## Made by the lead

- L1. Porting rule for Kotlin bugs. Port behaviour as it is, with a `PORT_NOTES.md` entry. Exception: bugs that lose or overwrite user data, or that make a feature do nothing, are fixed in the port, with a `PORT_NOTES.md` entry marked `FIXED` so they can be fixed in the plugin too. Known cases: OVL-11 (the last synced commit advances past unresolved conflicts, so a later push overwrites the Overleaf edit), REF-11 (a `zotero-references.json` with extra fields reads as empty and is then overwritten), auto-regenerate on save and the last-run lookup matching another producer's records by prefix, `.summary.json` files counted as unreadable agent job records, the Initialize message that says "Regenerated 0 producers", and `Use current outputs` in the Overview doing nothing.
- L2. Opening a PyCharm project. With D1 the VS Code side starts without the plugin's project settings. To keep friction low:
  - The Overleaf base commit: when VS Code has no last synced commit and `.acadus/overleaf-shadow/` has a HEAD, that HEAD is the base (after every completed pull or push the plugin leaves the shadow clone at the last synced commit). Logged, no prompt.
  - A command `Acadus: Import Settings from PyCharm` reads `.idea/acadus.xml` and `.idea/acadus-runner.xml` once, shows what it would set, and writes VS Code workspace settings and workspace state on confirmation. It never writes `.idea/` and never runs on its own; a one-time notification offers it when those files exist and the VS Code side has no Acadus settings yet. Secrets are not imported (the PyCharm password safe is not readable); the notification says so.
  - Version 1 fingerprints recorded in PyCharm contain the IDE's interpreter signature and ignore setting, so they may not reproduce. Such artifacts show as changed with an Explain Freshness text that names the reason (recorded by another environment) and offers to regenerate. New fingerprints are version 2.
- L3. Webview UI stack: Preact with hooks, `@vscode-elements/elements` web components for native controls, `@vscode/codicons`, VS Code theme CSS variables only. One shared message protocol between extension and webviews, typed in `packages/webview-ui/src/protocol/`.
- L4. Minimum VS Code 1.101.0 (first version with `registerMcpServerDefinitionProvider` and `McpHttpServerDefinition`).
- L5. Keybindings (D10): the four formatting toggles keep their PyCharm keys, scoped to `editorLangId == latex && editorTextFocus && !editorReadonly`. In `.tex` files Cmd/Ctrl+Shift+B therefore toggles bold; Acadus has its own compile command. Users can rebind.
- L6. Setup prompt (XC-12): the Acadus view container is always contributed; with no manifest it shows a `viewsWelcome` with Initialize and a link to the walkthrough. Activation stays limited to `workspaceContains:.acadus/manifest.yaml` and commands.
- L7. Settings scopes: executable paths (`claude`, `codex`, `acadus-exp`, `acadus-kb`, `latexmk`, `synctex`, ARS) are `machine-overridable` and listed in `capabilities.untrustedWorkspaces.restrictedConfigurations`. Machine-specific per-workspace paths (knowledge base external path and command, implementation worktree root) are `machine-overridable` too. Application-level PyCharm settings map to user scope; project-level ones to `resource` scope (multi-root aware). The plugin's one-time seeding of project settings from application settings is dropped, since VS Code's scopes layer live.
- L8. Knowledge base tab (KB-34, KB-35): the webview loads acadus-kb's web UI through a small reverse proxy in the extension host that adds the auth headers. The proxy listens on 127.0.0.1 and is exposed to the webview with `asExternalUri`, so remote workspaces work.
- L9. Numbers formatted for the manuscript or for users (for example `ExperimentFormat.number`) match the Kotlin and Java formatting exactly, including exponent style, since the text ends up in the paper. Tests pin it.
- L10. CRLF: offsets that the Kotlin code takes from an IDE document (normalised to `\n`) are converted for VS Code documents and files with CRLF line endings.
- L11. AI rewrites keep the plugin's whole accept or reject review (RWR-17). The partial-accept review editor is used where the plugin has hunk-level review: Overleaf conflicts, `.bib` conflicts, template migration, and implementation review.
- L12. `compileAfterPropagate` is dead in the plugin and is not ported.
- L13. A compile command `Acadus: Compile Manuscript` is added (the plugin compiles only from banners, notifications and automatic modes), and LaTeX errors with a known line go to the Problems panel.
- L14. Bundled resources are copied from `git ls-files` in the plugin only, never from untracked build leftovers (SUP-10).
