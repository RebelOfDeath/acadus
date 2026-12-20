# Spike: hosting the MCP server inside the extension host

Status: spike result, 2026-11-26. Code: `spikes/mcp-host/`. Decision D4 (HTTP inside the extension host) holds. D7 gets a number: VS Code 1.101.

## Recommendations

1. **Transport.** Streamable HTTP on `127.0.0.1`, path `/mcp`, built with `@modelcontextprotocol/sdk` 1.32.2 on plain `node:http`, in **stateless mode**: every POST gets a fresh `McpServer` and transport, no `Mcp-Session-Id`, GET and DELETE answer 405. Building a server with 76 tools takes 0.9 ms, so the per-request cost does not matter. Stateful mode has two problems seen in the spike: Claude Code never sends DELETE (every `claude mcp list` and every job leaves a session behind), and a window reload drops all sessions, so a long-lived Claude Code terminal would hit "unknown session" on its next call. Stateless needs neither a reaper nor client re-initialisation. Tool calls that take minutes, progress notifications, and cancellation all work in stateless mode (verified).
2. **Minimum VS Code version: 1.101.0.** `McpHttpServerDefinition`, `McpServerDefinitionProvider` and `lm.registerMcpServerDefinitionProvider` first appear in `@types/vscode` 1.101.0 (absent from 1.99.0 and 1.100.0). Inlay hints (the other D7 input) are in the typings since at least 1.66, so the MCP API sets the floor. Set `engines.vscode` to `^1.101.0`.
3. **Lifecycle.** One server per extension host, so one per window and one per remote host. Start it when the extension activates for an Acadus workspace (`workspaceContains:.acadus/manifest.yaml`), stop it in `deactivate` (verified on window close and on quit: `closeAllConnections` plus `close`, about 1 ms, port released). Reuse the previous port when it is free (kept in `workspaceState`), fall back to a random free port otherwise. Never hard-code a port.
4. **Token.** 32 random bytes, base64url, required as `Authorization: Bearer` on every request, compared with `timingSafeEqual`. Keep it in `SecretStorage` per workspace so a reload keeps the same port and token, which keeps long-lived agent sessions and written configs valid (SecretStorage worked with a throwaway user-data-dir on macOS). Offer a command that rotates it. Also reject any request that has an `Origin` header (browsers always send one, MCP clients do not) and any `Host` other than `127.0.0.1:<port>` or `localhost:<port>`. The token is the only gate against other local users and processes, and some tools run project code, so the confirmation modal stays on every tool that the IDE version confirms today.
5. **Agent jobs launched by the extension.**
   - Claude Code: `--strict-mcp-config --mcp-config <json>` where the entry is `{"type":"http","url":"<url>","headers":{"Authorization":"Bearer ${ACADUS_MCP_TOKEN}"}}` and the child process gets `ACADUS_MCP_TOKEN` in its environment. The token never appears in argv (it would show in `ps`). Verified: the `system/init` event lists `acadus` as `connected` and the tools as `mcp__acadus__<tool>`.
   - Codex: `-c mcp_servers.acadus.url="<url>" -c mcp_servers.acadus.bearer_token_env_var="ACADUS_MCP_TOKEN"` plus the same variable in the child environment. Verified: the Codex MCP client sent `initialize` and `tools/list` with a valid token.
   - Contract impact for the lead: the Kotlin `McpServerConfig.Http(name, url)` and `AgentJob` have no place for a header or an environment. The port needs an optional `bearerTokenEnv` on the HTTP config and a per-job `env` map (or an `McpEndpoint` seam that engines ask for the URL and the environment). The server name sets the tool prefix that allow and deny lists use (`mcp__acadus__acadus_status`); pick one name and keep it.
6. **What the user does to connect Claude Code.** Command "Acadus: Connect Agents". It runs, in the project directory, `claude mcp add --scope local --transport http acadus <url> --header 'Authorization: Bearer ${ACADUS_MCP_TOKEN}'` (local scope: private to the user, keyed to the directory, no approval prompt, same scope the plugin already uses for the hosted knowledge base) and puts `ACADUS_MCP_URL` and `ACADUS_MCP_TOKEN` into the integrated terminals of that window through `environmentVariableCollection` (`persistent = false`, so a stale value from an earlier window does not come back). A `claude` started in a VS Code terminal then connects. Started anywhere else, Claude Code prints `Missing environment variables: ACADUS_MCP_TOKEN` and skips the server, so the command shows the two `export` lines for that case. Do not write the token into a committed `.mcp.json`; `claude mcp get` prints header values in clear text. Copilot needs no step: the provider registration is enough. Codex: the command writes `[mcp_servers.acadus]` with `bearer_token_env_var` to `~/.codex/config.toml` only after asking, or prints the `codex mcp add acadus --url <url> --bearer-token-env-var ACADUS_MCP_TOKEN` command.
7. **Remote (SSH, dev containers, Codespaces).** Declare `extensionKind: ["workspace"]`, so the extension host that owns the files also owns the server. The agents (Claude Code, Codex, `claude` jobs) run on the same host and reach `127.0.0.1` there. VS Code's own client connects from the extension host that registered the definition (its log line reads "Starting server from LocalProcess extension host" in a local window; the workbench code builds the string from the host kind), which points at the remote host in a remote window. This part is read from the workbench source and not run, because no SSH target was available. Test it in phase 3.

## What the plugin does today

- `META-INF/acadus-mcp.xml` registers 15 `McpToolset` classes (76 `@McpTool` functions) on the IDE's built-in MCP server. The IDE server serves all open projects and tells each call its project through the coroutine context (`McpBridge.kt`, `currentCoroutineContext().project`).
- `McpBridge.kt` is the only adapter file. `acadusCall` runs blocking `*Ops` code off the EDT, `acadusTask` wraps long work in a cancellable progress bar (30 uses), `confirmWithUser` shows a yes/no dialog (21 call sites in the toolsets) unless the MCP Server plugin's brave mode is on (read by reflection), `translateErrors` maps `AcadusToolException` to `McpExpectedError`.
- `AcadusMcpSession` is a project service with in-memory pending rewrites, Overleaf conflicts and one template migration, so propose and apply pairs span MCP calls. It does not survive a restart. In the extension host the same object lives as long as the window, which is why the server has to be in-process.
- Connect Agents (`KnowledgeBaseService.connectAgents`) only connects the knowledge base: `acadus-kb agent install claude --scope local --name acadus-kb` for a folder knowledge base, or `claude mcp add --scope local --transport http` with an `Authorization: Bearer ${ENV}` header for a hosted one. It does not configure the IDE server; the IDE's own MCP settings page does that (`docs/agents.md`).
- Implementation jobs (`ImplementationService.mcpServers`) hand the agent `acadus-ide` (an HTTP URL read by reflection from `McpServerService.getServerSseUrl`, no credentials), `acadus-kb` and `acadus-exp` (stdio). `ClaudeCliEngine.mcpConfigJson` writes `{"type":"http","url":...}`, `CodexCliEngine.mcpOverrides` writes `-c mcp_servers.<name>.url=...`. Neither can carry a token.

## What was built

`spikes/mcp-host/` is an extension with a standalone `src/mcpHost.ts` (no `vscode` import) and:

| Piece | File |
|---|---|
| Server: auth, Origin and Host checks, stateless and stateful modes, idle session reaper, shutdown, preferred port with fallback | `src/mcpHost.ts` |
| Tools: `acadus_spike_active_editor` (reads `activeTextEditor`), `acadus_spike_confirm_action` (modal), `acadus_spike_slow` (progress and cancellation) | `src/tools.ts` |
| Provider registration, terminal environment, port and token persistence, test control channel | `src/extension.ts` |
| Config writers for Claude Code (env form and literal form), `--mcp-config` file, Codex `config.toml`, `codex exec` overrides; all written to a scratch directory | `src/agentConfig.ts` |
| Drivers: SDK client, DevTools-protocol dialog clicker, launch script, host tests without VS Code, registration benchmark | `scripts/` |

Everything ran against the installed VS Code 1.146.0 with a throwaway `--user-data-dir` and `--extensions-dir`. Claude Code ran with `CLAUDE_CONFIG_DIR` and `HOME` pointing at a temp directory, Codex with `CODEX_HOME` and `HOME` the same, so `~/.claude.json` and `~/.codex/config.toml` were never read or written by the checks. No model was called: `claude mcp list` only health-checks; for `--mcp-config` the job ran with `ANTHROPIC_BASE_URL=http://127.0.0.1:9` (nothing listens) and was killed after the `init` event; Codex ran `codex exec` with a model provider whose base URL is `127.0.0.1:9`.

## Results

| Check | Result |
|---|---|
| SDK client from outside lists and calls the tools | Passes: 3 tools listed, `active_editor` returned the file open in the window, invalid arguments return a JSON-RPC validation error |
| Auth: no token, wrong token, token of another window | 401 each |
| Browser `Origin` header; `Host: evil.example` (raw `http.request`) | 403 each |
| Confirmation modal from a tool call | Passes. With `window.dialogStyle: custom` the dialog is DOM, so the test clicked it over the DevTools protocol and took a screenshot (VS Code's native dialog cannot be clicked without macOS assistive access, which was not granted). Allow returned "allowed", Cancel returned `isError` "declined". The dialog appears in the window of the server that received the call, not in the other window |
| Client gives up while the modal is open | The dialog stays on screen until answered (no API closes a modal). A late Allow must not run the action: the tool checks `extra.signal.aborted` after the dialog and refuses (verified) |
| Long call, progress, cancellation | `acadus_spike_slow` 3 s sent 3 progress notifications; an aborted 30 s call stopped at 2 s on the server (the abort closes the POST, which aborts the handler) |
| Provider registration for VS Code's agents | `Acadus (spike)` appears in "MCP: List Servers". Starting it called `provideMcpServerDefinitions`, then `resolveMcpServerDefinition` (the token goes in there, so the eager provide call never carries it), then VS Code sent `initialize`, a GET (answered 405, accepted), `initialized`, `tools/list`, and its log read "Discovered 3 tools". A tool call through Copilot was not run (it needs a signed-in model). First start did not show a trust prompt in this environment; the workbench marks extension collections `TrustedOnNonce` unless the provider is trusted by default, so expect one in a normal profile |
| `claude mcp list`, literal `.mcp.json` | Connected, after the project is trusted and the server approved (a project `.mcp.json` server shows "Pending approval" otherwise; the test pre-seeded trust in the temp config directory) |
| `claude mcp list`, `.mcp.json` with `${ACADUS_MCP_URL}` and `${ACADUS_MCP_TOKEN}` | Connected with both set. Variables missing: warning "Missing environment variables" and the server is skipped. Wrong token: "Server rejected the configured Authorization header (HTTP 401)". Stale port: `ECONNREFUSED` |
| `claude mcp add --scope local --transport http acadus <url> --header 'Authorization: Bearer ${ACADUS_MCP_TOKEN}'` in a temp config | Connected, no approval needed; fails with the same warning when the variable is unset |
| `claude -p ... --strict-mcp-config --mcp-config <file>` | `init` event: `{"name":"acadus","status":"connected"}`, tools `mcp__acadus__acadus_spike_*` |
| Codex, `CODEX_HOME/config.toml` with `bearer_token_env_var`, and `-c` overrides with an empty `CODEX_HOME` | The server saw `codex-mcp-client/0.166.0` with a valid token and a `tools/list`. `codex mcp list` and `codex mcp get` only print the config; they do not connect, so `codex exec` against an unreachable model is the only no-model check |
| Window reload, random port and token | New port each time (53193, 53267, 53291 in the log) |
| Window reload, stable port and persisted token | Same port, same token across two reloads |
| Preferred port taken by another process | Falls back to a random port (`fellBack=true`); configs with a literal port go stale, configs with `${ACADUS_MCP_URL}` follow |
| Two windows in one VS Code instance (installed VSIX; windows opened with the same `--extensionDevelopmentPath` reuse one window) | Two extension host PIDs, two ports, two tokens; the token of window A on the port of window B returns 401; each server's tools see their own window's editor |
| Shutdown: close window, quit | `deactivate` ran, the port was closed within the second, no process left |
| Dispose with a call in flight | Port closed in 1 ms, the call fails on the client |
| Stateful mode, Claude Code health check and killed job | Sessions stay open (3 after three clients); a 1 s idle reaper closes them, spares a session with a running call, and a call on a reaped session gets an error the SDK client surfaces (no automatic re-initialise) |
| Integrated terminal environment | A terminal created after activation had `ACADUS_MCP_URL` and `ACADUS_MCP_TOKEN` |
| 76-tool registration cost | 0.90 ms to build, 0.41 ms for `tools/list` (45 KB), 0.03 ms per call, in-process |

## Findings that change the port

- **Port and token across reloads.** Both change on every reload unless the extension persists them. A written config that holds them goes stale at once. Persist the port and token (recommendation 3 and 4), and prefer config that names environment variables.
- **One server per window.** Each window has its own extension host, so its own server, port and token. There is no clash unless two hosts try the same preferred port, and the fallback handles that. Two windows opened on the same folder are not possible in VS Code, so a stored port is not contended by design.
- **Several Acadus projects in one window.** The IDE server picks the project from the client's project path. A multi-root workspace has one server for all roots, so tools that act on a project need an optional `projectPath` argument (default: the only root, or the folder of the active editor).
- **VS Code's own client** accepted a stateless server that answers GET with 405.
- **Claude Code approval.** A server in a project `.mcp.json` needs a one-time approval and a trusted workspace. Local scope needs neither, which is why Connect Agents should use it.
- **Token exposure.** `claude mcp get` and `claude mcp list` print `headers` values. A literal token in `.mcp.json` or in `~/.claude.json` is readable there. Use the `${ACADUS_MCP_TOKEN}` form.
- **The Claude Code VS Code extension and the terminal variable.** The environment collection applies to terminals VS Code creates. The Claude Code VS Code extension was not installed in the spike, so whether it starts `claude` in an integrated terminal (variables apply) or spawns it from its own extension host (they do not) is open. If it spawns, the `claude mcp add ... ${ACADUS_MCP_TOKEN}` form fails there. The fallback is a literal token in the local-scope entry, rewritten whenever the token rotates; with a persisted token and port that is rare.
- **Cursor and other forks** register MCP servers through their own API and were not tested.
- **Noise in the extension host log.** Bundling the SDK pulls in zod 4, which reads the `navigator` global at load; VS Code logs a "PendingMigrationError ... navigator is now a global in nodejs" deprecation warning with a stack trace at activation. Harmless today. Import the SDK lazily and check the warning again when the monorepo bundles it.
- **SDK typings.** The SDK ships separate ESM and CJS type trees, so a script run as ESM and an extension bundled as CJS disagree on `McpServer`'s type. The extension builds clean; only the ESM test scripts would not typecheck, so the spike typechecks `src/` only.

## Not verified

- A tool call from Copilot agent mode (needs a signed-in model).
- The Claude Code VS Code extension.
- A real SSH, dev container or Codespaces window.
- The first-start trust prompt for the provider in a normal profile.
- Windows and Linux. Nothing in the code is platform specific. Finding `claude` and `codex` on `PATH` is risk R6.
- Cursor, Windsurf.

## Reproduce

```
cd spikes/mcp-host && npm install && npm run build
node scripts/standalone.mts            # host tests without VS Code
node scripts/bench-register.mts        # 76-tool cost
scripts/launch.sh <scratch-dir> one    # VS Code window with the extension (USE_VSIX=1 for the installed form)
node scripts/client.mts <scratch-dir>/out/info-<key>.json
```

`scripts/cdp-dialog.mts` needs `CODE_ARGS="--remote-debugging-port=9333"` at launch. Everything lives under the scratch directory.
