---
title: MCP Apps cards
order: 525
description: The status card and the rewrite review card that acadus mcp shows in hosts that render MCP Apps, with their resources, tool calls and fallbacks.
section: Integrations
---

`acadus mcp` ([Headless CLI](headless-cli.md)) ships two small interactive cards that follow the [MCP Apps](https://github.com/modelcontextprotocol/ext-apps) extension of MCP (`io.modelcontextprotocol/ui`, specification version 2026-01-26). A host that renders MCP Apps shows a card in a sandboxed iframe next to the tool's result. Every other host shows the tool's text result, which is the same with or without the cards.

## Which hosts show the cards

The [MCP Apps README](https://github.com/modelcontextprotocol/ext-apps#supported-clients) lists ChatGPT, Claude, VS Code, Goose, Postman and MCPJam as clients with MCP Apps support. OpenAI's page [MCP Apps in ChatGPT](https://developers.openai.com/apps-sdk/mcp-apps-in-chatgpt/) says components run in an iframe in ChatGPT and mentions widgets for MCP servers configured in Codex Desktop. Claude Code in a terminal and the Codex CLI show text only. The [MCP clients page](https://modelcontextprotocol.io/clients) lists the support of each client.

## The cards

| Card | Resource | Shown for |
|---|---|---|
| Status | `ui://acadus/status-card.html` | `acadus_status` |
| Proposed rewrites | `ui://acadus/rewrite-card.html` | `acadus_list_pending_rewrites`, `acadus_regenerate`, `acadus_regenerate_all_stale` |

The **status card** shows the project's folder name, a one-line summary ("3 results out of date, from 2 producers." or "All 7 results are current."), whether the PDF is current when the status has a PDF state, and any problems. Stale results are grouped by producer with the reason of each (Input changed, Output file missing, Never produced, Value mismatch, Output changed outside Acadus, Fingerprint from a newer Acadus). Its buttons:

- **Regenerate stale** calls `acadus_regenerate_all_stale`.
- **Regenerate** next to a producer calls `acadus_regenerate` with its `producerId`.
- **Explain** next to a producer calls `acadus_explain_freshness` and shows whether its inputs changed since the last run, when and at which commit it last ran, missing inputs and the list of inputs.

After a regeneration the card calls `acadus_status` again. When rewrites wait for review it calls `acadus_list_pending_rewrites` and shows them in the same card.

The **rewrite card** lists each pending rewrite with its `file:line`, the value it is about, the current sentence and the proposed one. The tokens that differ are highlighted (deleted in the current sentence, inserted in the proposed one), which in a value substitution are the changed numbers. After a regeneration it also says what ran, how many values changed and how many rewrites were proposed. Its buttons:

- **Approve** calls `acadus_apply_rewrite` with the `rewriteId`. If the text changed since the proposal, the card shows the reason it was not applied.
- **Reject** calls `acadus_discard_rewrite` with the `rewriteId`.

Nothing is applied without a click. After each decision the card calls `acadus_list_pending_rewrites` again and moves the focus to the next rewrite.

Every call from a card carries the `projectPath` of the tool call that opened it. The buttons call the server's own tools, so a host that asks before a tool call asks before these too. When the host accepts `ui/update-model-context`, the card tells the model what the person did ("the user approved rewrite rw1 (main.tex:4)"), so the agent knows on its next turn. When the host does not forward tool calls (no `serverTools` capability), the card shows the data without buttons and says to ask the agent.

## What the server sends

- `tools/list` adds `_meta.ui.resourceUri` to the four tools above, and the older flat key `_meta["ui/resourceUri"]` that the SDK's `registerAppTool` also writes. Hosts pass `_meta` to the card, not to the model, and the tool descriptions are unchanged. The server sends the field to every client; a host without MCP Apps ignores it.
- The server announces the `resources` capability. `resources/list` returns the two cards with MIME type `text/html;profile=mcp-app`, and `resources/read` returns the HTML with `_meta.ui.prefersBorder: true`. An unknown URI is an `InvalidParams` error.
- Tool results are unchanged: one text block with the JSON result, and no `structuredContent` (ChatGPT passes `structuredContent` to the model, so adding it would cost tokens). The cards parse the JSON text.

## Look and accessibility

The cards use the host's theme (`light` or `dark`), the style variables of the specification (`--color-background-primary`, `--color-text-primary`, `--font-sans` and others), the host's font CSS and safe area insets. Without host variables they fall back to the Acadus palette of `site/site.css`. The signal orange marks stale results and focus rings.

The buttons are `<button>` elements with names that say what they act on ("Explain why train is stale"). The focus ring is visible, a polite live region reports each action's result, and the live region keeps its height so the card does not jump. While a call runs the buttons ignore clicks without losing the focus.

## How the bundle is built

The cards are TypeScript and CSS in `vscode/packages/cli/src/mcp/apps/view/`, with the plain logic (result parsing, grouping, the sentence diff and the tool call arguments) in `src/mcp/apps/logic.ts`. `scripts/build-cards.mjs` bundles them with esbuild into one minified script (about 15 kB) and one stylesheet. `esbuild.mjs` and the cli `vitest.config.mjs` define them as `__ACADUS_CARD_SCRIPT__` and `__ACADUS_CARD_CSS__`, and `src/mcp/apps/resources.ts` writes them inline into each card's HTML. The HTML has no URL, external script, stylesheet or font, so the specification's default CSP (no `connect-src`, no external resources) is enough and the resource declares no `csp`.

The cards speak the MCP Apps bridge (JSON-RPC over `postMessage`) with a small client in `src/mcp/apps/view/bridge.ts`, typed with the message types of `@modelcontextprotocol/ext-apps` 1.7. The SDK's `App` class would add about 500 kB of protocol schemas to each card. The messages are `ui/initialize`, `ui/notifications/initialized`, `ui/notifications/tool-input`, `ui/notifications/tool-result`, `ui/notifications/tool-cancelled`, `ui/notifications/host-context-changed`, `ui/notifications/size-changed`, `tools/call`, `ui/update-model-context`, `ping` and `ui/resource-teardown`.

## Tests and screenshots

`vscode/packages/cli/test/mcpApps.test.ts` checks the resources and their MIME type, the `_meta` of the tools, that the HTML is self-contained, the card logic, and the calls the cards make against the real server on a temporary project (status, explain, regenerate, approve and reject a proposed rewrite).

`npm run screenshots:cards -w packages/cli` builds the CLI, reads the two cards from `dist/acadus.cjs mcp`, and loads each in headless Chromium inside a test host (`test/cards/host.ts`) that uses the SDK's `AppBridge` under the default CSP and answers tool calls with canned results. It fails on a console error, a CSP violation, a missing call or a call without the `projectPath`, and writes light and dark screenshots to `vscode/artifacts/cards/`.
