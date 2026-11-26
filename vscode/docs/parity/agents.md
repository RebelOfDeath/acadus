# Agents: agent jobs, engines, and the `acadus_*` MCP tools

Area prefix: AGT. This file covers three things: the agent job layer (`agents/`, owner C4), the MCP host and its rules (`mcp/` support code, owner E7), and one item per toolset (owners follow the area each toolset wraps). The machine-readable catalogue of the 76 tools is `docs/parity/mcp-tools.json`, produced by `docs/parity/tools/extract-mcp-tools.mjs`. A tool is done when its entry in that file matches what the extension's MCP server sends for `tools/list`, and its toolset item below passes.

Sources read: `docs/agents.md`, the agent parts of `docs/settings.md`, `CHANGELOG.md` (0.2.0 and the unreleased fixes), `agents/**`, `mcp/**`, the tests under `src/test/kotlin/com/jetbrains/acadus/agents/` and `.../mcp/`.

Kotlin paths below are relative to `src/main/kotlin/com/jetbrains/acadus/`.

## Agent jobs and engines

### AGT-01 Agent job model and roles
- **Feature:** Every model or agent call is an `AgentJob` with a role (`rewrite`, `citation-check`, `template-migration`, `plan`, `implement`, `health-check`; the last is reserved and unused), a kind (`COMPLETION`: one answer, no tools; `AGENTIC`: a tool loop in a workspace), prompt, optional system prompt, workspace directory, permissions (profile plus allowed and denied tool names), MCP servers (`Stdio(name, command, args, env)` or `Http(name, url)`), output (`Text` or a JSON Schema string), limits (`timeoutMs`, `maxTurns`, `maxCostUsd`, `maxOutputTokens`, all optional), needs (capabilities), optional model override, optional prompt template reference, optional executable override, and an id of the form `<role>-<yyyyMMdd'T'HHmmss>-<6 random chars>`.
- **Kotlin:** agents/AgentJob.kt, agents/AgentEngine.kt
- **Tests:** AgentServiceTest, MigratedCallersTest
- **Strings:** n/a (no user-visible text)
- **VS Code:** Same types in `packages/core`; the job id format is kept because it is the record file name (AGT-06).
- **Acceptance:** Unit test: build a job with only role, kind and prompt; the id matches `^rewrite-\d{8}T\d{6}-[0-9a-f]{6}$`, permissions default to read only, output defaults to text, all limits are unset.
- **Owner:** C4
- **Plan status:** Same

### AGT-02 Role to engine and model resolution
- **Feature:** `AgentRoleResolver.resolve(role)` picks the engine by first match: `acadus.agents.roles.<role>.engine` in a `.acadus/acadus.conf` layer, the role's row in settings, for `rewrite` only the legacy AI rewrite backend (CLAUDE_CLI maps to `claude-cli`, HTTP to `openai-compatible`, NONE gives no match; a `provider` in the conf wins over the setting), `acadus.agents.default-engine` in the conf, then the default engine setting (blank falls back to `claude-cli`). Model by first match: `acadus.agents.roles.<role>.model`, the role row's model, and for `rewrite` on `claude-cli` the Claude CLI model setting. The job's own `model` always wins. Nothing switches engine because one is missing. The role table drops rows with neither engine nor model chosen when saved.
- **Kotlin:** agents/AgentRoleResolver.kt, settings/AcadusConfig.kt, settings/AcadusSettings.kt
- **Tests:** AgentServiceTest, AgentRoleConfigFileTest, AcadusConfigLayeringTest
- **Strings:** n/a
- **VS Code:** Same resolver in core; the role table and default engine come from `acadus.*` settings (see settings.md), the conf layers from the HOCON reader.
- **Acceptance:** With no settings, the `rewrite` role resolves to `claude-cli` with the Claude CLI model setting. Set the rewrite backend to HTTP and it resolves to `openai-compatible`. Add `acadus.agents.roles.rewrite.engine = "codex-cli"` to `.acadus/acadus.conf` and it resolves to `codex-cli`, whatever the settings say. `acadus_agent_engines` reports the same resolution for every role.
- **Owner:** C4
- **Plan status:** Same

### AGT-03 AgentService run pipeline
- **Feature:** `AgentService.run(job, indicator)` blocks and never throws: it resolves role to engine and model, fails the job with a message when the engine is not installed, fails it when the engine lacks a required capability (completion or agentic by kind, MCP when the job lists servers, plus the job's `needs`), fails it when a JSON Schema output is not valid JSON, submits to the engine, waits with the job timeout and the cancel indicator, rewrites an `engineUnavailable` result into the "engine unavailable" message and an empty failed error into the generic "failed" message, validates structured output, and writes the job record (AGT-06). An unexpected exception becomes a FAILED result with the "threw" message.
- **Kotlin:** agents/AgentService.kt, agents/AgentEngine.kt
- **Tests:** AgentServiceTest, MigratedCallersTest, ClaudeCliEngineTest, CodexCliEngineTest, OpenAiCompatibleEngineTest
- **Strings:** `agent.error.unknownEngine`, `agent.error.engineNotInstalled`, `agent.error.missingCapabilities`, `agent.error.invalidSchema`, `agent.error.engineUnavailable`, `agent.error.failed`, `agent.error.threw`
- **VS Code:** Same service in core, with a `Progress` plus cancellation token in place of the indicator.
- **Acceptance:** With a fake engine registered: an unknown engine id yields FAILED with the `engineNotInstalled` text naming the role and the installed engines; an AGENTIC job on a completion-only engine yields FAILED naming the missing capability "agentic"; a job with a malformed schema string yields FAILED with the `invalidSchema` text and the engine is never called; a record is written in each case.
- **Owner:** C4
- **Plan status:** Same

### AGT-04 Waiting, timeout and cancellation
- **Feature:** `CompletableAgentHandle.await` polls the result every 100 ms. When the cancel indicator turns true the job is cancelled (engine hook runs) and the result is CANCELLED. When the timeout passes the job is cancelled and the result is TIMED_OUT. After a stop the layer waits up to 5 s for the engine to finish; a job that did not succeed after being stopped gets the stop status and the matching message (`timedOut` with the seconds, or `cancelled`), whatever the engine reported; a job that succeeded keeps SUCCEEDED. An interrupt counts as cancel. `cancel()` is idempotent and safe after the job ended; a hook set after a cancel runs at once. Listeners get every earlier event on registration, then new ones.
- **Kotlin:** agents/CompletableAgentHandle.kt, agents/AgentEngine.kt
- **Tests:** AgentServiceTest
- **Strings:** `agent.error.timedOut` ("The agent did not finish within {0} seconds."), `agent.error.cancelled` ("The agent job was cancelled.")
- **VS Code:** Same logic in core against a cancellation token; the 100 ms poll may become event driven if the result is identical.
- **Acceptance:** Fake engine that never completes: a 1 s timeout returns TIMED_OUT with "within 1 seconds"; cancelling the token returns CANCELLED; the engine's cancel hook ran once. A fake engine that completes SUCCEEDED while cancel is requested keeps SUCCEEDED.
- **Owner:** C4
- **Plan status:** Same

### AGT-05 Structured output validation
- **Feature:** When a job has a JSON Schema, the reply text is parsed with `JsonSchemaSubset.extractJson`: the whole text, then a fenced block (a triple-backtick block, optional `json` tag), then the span from the first `{` to the last `}`, then first `[` to last `]`. No JSON gives INVALID_OUTPUT with "The reply was not JSON.". Validation supports only `type` (single or array; object, array, string, number, integer, boolean, null; an integer must be whole), `required`, `properties` (unlisted properties allowed), `enum`, and `items`; all other keywords are ignored. Violations are paths like `$.a[0].b` joined with "; " in "The reply does not match the expected JSON shape: ...". On success `parsed` holds the value.
- **Kotlin:** agents/JsonSchemaSubset.kt, agents/AgentService.kt
- **Tests:** JsonSchemaSubsetTest, AgentServiceTest
- **Strings:** `agent.error.noJson`, `agent.error.schemaViolation`
- **VS Code:** Same code in core; no JSON Schema library may be added, so the subset stays identical.
- **Acceptance:** Table test: a fenced reply, a reply wrapped in prose, an array root, a missing required property (message names `$` and the key), a wrong nested type (message names `$.x[1].y`), an integer given as 2.5, and an unknown keyword (`minimum`) that must not fail.
- **Owner:** C4
- **Plan status:** Same

### AGT-06 Job records in `.acadus/agent-jobs/`
- **Feature:** Each job writes `.acadus/agent-jobs/<job id>.json` (not committed; the scaffolder gitignores the folder) through a `.json.tmp` file and an atomic replace. Pretty printed, `encodeDefaults` on, null fields omitted. Fields: `schema` ("acadus-agent-job/1"), `id`, `role`, `kind` (lower case), `engine`, `model`, `promptTemplateId`, `promptTemplateVersion`, `permissionProfile` (lower case with hyphens: `read-only`, `edit-workspace`, `edit-and-run`), `workspace`, `mcpServers` (names only), `status` (`succeeded`, `failed`, `timed_out`, `cancelled`, `invalid_output`), `startedAt`, `finishedAt` (ISO instants), `durationMs`, `inputTokens`, `outputTokens`, `costUsd`, `turns`, `changedFiles`, `transcript`, `error`. No prompt, reply, MCP environment, key or token is stored; known secrets (the AI API key) are replaced by `***` in `error`. A failure to write is logged and ignored. Records are shared between IDEs (read by `acadus_agent_jobs`).
- **Kotlin:** agents/AgentJobRecord.kt, agents/AgentService.kt
- **Tests:** AgentServiceTest, AgentsOpsTest
- **Strings:** n/a
- **VS Code:** Same file, same bytes layout (key order as the Kotlin encoder writes it: declaration order). A record written in VS Code must be listed by the PyCharm plugin and the other way round.
- **Acceptance:** Run a fake job that errors with a message containing the API key; the record exists, `error` shows `***`, there is no prompt text anywhere in the file, and no `.tmp` file remains. Copy a PyCharm-written record into a VS Code project; `acadus_agent_jobs` lists it.
- **Owner:** C4
- **Plan status:** Same

### AGT-07 Versioned prompt templates
- **Feature:** Prompts that ship with the plugin live in `prompts/<id>/v<n>.txt`, with the current version of each id in `prompts/index.properties` (`rewrite.system=1`, `template-migration.reconcile=1`, `plan=1`, `implement=1`). A released version never changes. `render` replaces `{{name}}` placeholders (letters, digits, underscore, starting with a letter) with the given values, inserts values as they are with no second pass, and throws when a value is missing. A job records the template id and version it used.
- **Kotlin:** agents/PromptTemplates.kt, agents/AgentJob.kt
- **Tests:** PromptTemplatesTest, PromptContentTest
- **Strings:** n/a (the prompt texts are bundled resources, copied unchanged)
- **VS Code:** The four template files are copied byte for byte into the extension bundle; the index file too.
- **Acceptance:** Loading `implement` with no version returns v1; rendering with a missing variable fails naming it; a value containing `{{x}}` is inserted literally; the bundled files hash equal to the Kotlin repository's.
- **Owner:** C4
- **Plan status:** Same

### AGT-08 Permission profiles
- **Feature:** Three profiles: READ_ONLY, EDIT_WORKSPACE, EDIT_AND_RUN. Each engine maps them to its own enforced limits: claude-cli `--disallowedTools` (READ_ONLY denies `Edit`, `Write`, `NotebookEdit`, `Bash`; EDIT_WORKSPACE denies `Bash`; EDIT_AND_RUN denies nothing), plus `--permission-mode bypassPermissions` for agentic jobs above read only; codex-cli sandbox (`read-only`, `workspace-write`, `danger-full-access`); openai-compatible has no tools. A job may allow a tool by name to lift a profile rule of that name (`Bash(git status)` lifts the `Bash` denial for that pattern); codex-cli ignores allowed tools and refuses a job with denied tools under any profile above read only.
- **Kotlin:** agents/AgentJob.kt, agents/claudecli/ClaudeCliEngine.kt, agents/codexcli/CodexCliEngine.kt
- **Tests:** ClaudeCliArgvTest, CodexCliArgvTest, ClaudeCliEngineTest, CodexCliEngineTest
- **Strings:** n/a
- **VS Code:** Same mapping tables in core, tested against the same expected argument vectors.
- **Acceptance:** Argument-vector tests: claude-cli READ_ONLY agentic has `--disallowedTools Edit,Write,NotebookEdit,Bash` and no `--permission-mode`; EDIT_WORKSPACE has `--permission-mode bypassPermissions` and `--disallowedTools Bash`; allowing `Bash(git status)` under EDIT_WORKSPACE removes `Bash` from the denial list; codex-cli EDIT_AND_RUN has `--sandbox danger-full-access`.
- **Owner:** C4
- **Plan status:** Same

### AGT-09 claude-cli engine
- **Feature:** Runs `claude -p <prompt> --output-format json --strict-mcp-config --no-session-persistence`. Adds `--system-prompt`, `--model` (job model, else resolved model), `--tools ""` for COMPLETION jobs, `--permission-mode bypassPermissions` for AGENTIC jobs above READ_ONLY, `--allowedTools` (comma joined), `--disallowedTools` (profile denials minus allowed names, plus job denials; completion jobs use only the job's own), `--mcp-config` with `{"mcpServers": {...}}` (stdio entries have `command`, `args`, optional `env`; http entries have `type: "http"` and `url`), `--max-turns`, `--max-budget-usd`. The job workspace is the process working directory; the environment is the console parent environment (the login shell PATH on macOS). Capabilities: completion, agentic, mcp, claude code skills (no streaming: text and usage events are emitted once at the end). The executable is the job's `executable`, else the Claude CLI path setting, else `claude`. Result: envelope `is_error` true gives FAILED with the envelope text; exit code not 0 gives FAILED with "claude CLI exited N: <stderr or stdout>"; unparseable output gives FAILED; usage from `usage.input_tokens`, `usage.output_tokens`, `total_cost_usd`, `num_turns`. A process that cannot start gives FAILED with `engineUnavailable` true and "Claude Code invocation failed: ...". `check`: `<cli> --version` (5 s) then a real headless call "Reply with the single word OK and nothing else." (60 s); details such as "<version>, and a headless call succeeded", "<cli> not found on PATH", "<version>, but a headless call timed out after 60s".
- **Kotlin:** agents/claudecli/ClaudeCliEngine.kt, agents/claudecli/ClaudeCli.kt
- **Tests:** ClaudeCliArgvTest, ClaudeCliEngineTest
- **Strings:** inline literals in ClaudeCliEngine.kt (quoted above); `agent.error.engineUnavailable` wraps `engineUnavailable` results
- **VS Code:** Same engine using `ProcessRunner`; PATH resolution follows risk R6 of the plan (VS Code started from the Dock).
- **Acceptance:** Argument-vector tests for each flag above; with a fake `claude` script that prints an envelope, usage and cost are recorded; with a missing binary the job fails with the "engine unavailable" message and the record says `failed`; the Check action on a fake binary reports each of the three messages.
- **Owner:** C4
- **Plan status:** Same

### AGT-10 Claude Code is invoked from one place
- **Feature:** Only the `agents/claudecli/` package may build a Claude Code command line. A guard test fails when any other source or test file mentions the helper that does. Other code submits an `AgentJob`.
- **Kotlin:** agents/claudecli/ClaudeCli.kt
- **Tests:** ClaudeCliGuardTest
- **Strings:** n/a
- **VS Code:** A guard test in core that scans `packages/*/src` for the command builder's name outside the engine folder (the plan names this pattern for the no-`vscode`-import rule too).
- **Acceptance:** Add a reference to the builder outside the engine folder; the guard test fails and names the file. Remove it; the test passes.
- **Owner:** C4
- **Plan status:** Same

### AGT-11 codex-cli engine
- **Feature:** Runs `codex exec --json --ephemeral --skip-git-repo-check --color never --sandbox <mode> -C <dir> [--model m] [-c ...] -`, prompt on stdin (system prompt first, blank line, prompt, then the schema instruction when the job has one; `--output-schema` is not used). The sandbox comes from the profile (COMPLETION always `read-only`, with `-c features.shell_tool=false -c web_search="disabled"`). Working directory is the job workspace, else a fresh temp directory `acadus-codex-*` deleted before the result is published. MCP servers become `-c mcp_servers.<name>.command|args|env|url=<TOML>` overrides (the user's own `config.toml` servers stay). Refusals before start: an agentic job above read only with denied tools (message names the tools), and an MCP server name outside letters, digits, `-`, `_`. Capabilities: completion, agentic, mcp, streaming (no Claude Code skills, so the citation check job fails on it with the missing-capability message). Events (JSONL): `item.started`/`item.completed` for `agent_message` (final text is the last one), `command_execution`, `mcp_tool_call`, `file_change` (changed files), `turn.completed` usage (cached input tokens are subtracted from input), `turn.failed` and `error` give FAILED with the inner API error message when the text is JSON. `check`: `codex --version` then `codex login status`; exit 0 is "<version>, <what it said>", an unknown subcommand is "<version> (login not checked)", otherwise "not logged in ... Run `codex login`". Written against codex-cli 0.157.1.
- **Kotlin:** agents/codexcli/CodexCliEngine.kt
- **Tests:** CodexCliArgvTest, CodexCliEngineTest
- **Strings:** inline literals in CodexCliEngine.kt (quoted above)
- **VS Code:** Same engine using `ProcessRunner`; stdin write then close is required (Codex waits for end of input).
- **Acceptance:** Argument-vector tests for each sandbox; a fake `codex` that prints a JSONL stream gives the final text, changed files and usage; a job with denied tools under EDIT_WORKSPACE fails without starting a process; no `acadus-codex-*` directory remains afterwards.
- **Owner:** C4
- **Plan status:** Same

### AGT-12 openai-compatible engine
- **Feature:** COMPLETION jobs only (capabilities: completion, structured output) over the chat-completions wire. Base URL, model, temperature (default 0.2), request timeout (default 60 s plus 5 s slack) come from the AI HTTP settings or `acadus.ai.http.*` in `.acadus/acadus.conf`; the key from the same places as the rewrite backend (`ACADUS_API_KEY`, `OPENAI_API_KEY`, or the stored key). A role-row model wins over the model setting. A schema job asks for `response_format` `json_schema`; a 400 that names the format steps down to `json_object` and then to plain text with the schema in the system prompt; `max_tokens` is resent as `max_completion_tokens` when the endpoint demands it; `temperature` is dropped when rejected (at most 6 adjustments). 429 and 5xx are retried twice (after `Retry-After` up to 30 s, else about 2 s plus jitter). The format that worked is remembered per endpoint and model until the IDE closes. Cost comes from the `x-litellm-response-cost` header when present. `check`: GET `<base>/models` with the key (15 s); 2xx, 404 and 405 count as available (404 and 405 say the key is untested), 401 and 403 are "rejected the API key", other statuses and network errors are unavailable; a blank URL or key gives a specific "no endpoint" or "no API key" reason.
- **Kotlin:** agents/openai/OpenAiCompatibleEngine.kt
- **Tests:** OpenAiCompatibleEngineTest, RewriteReplyValidatorTest
- **Strings:** inline literals in OpenAiCompatibleEngine.kt
- **VS Code:** Same engine on Node's `fetch`; tests use a local HTTP server fake. The API key comes from SecretStorage.
- **Acceptance:** Against a local fake endpoint: a 400 naming `response_format` on the first request leads to a `json_object` request, and a second job to the same endpoint and model starts at `json_object`; two 503 replies then a 200 succeed; three 503 replies fail with the rate or server message; the Check action maps 401 to "rejected the API key".
- **Owner:** C4
- **Plan status:** Same

### AGT-13 Endpoint and key scrubbing
- **Feature:** No result, event, message or record from the openai-compatible engine shows the key or more of the endpoint than `scheme://host[:port]`. `publicEndpoint` returns that form (or "(no endpoint)"); `scrubUrl` replaces the URL, path segments of 4 or more characters that are not plain API words (`v1`, `openai`, `anthropic`, `api`, `chat`, `completions`, `messages`, `models`), query text and values, and URL passwords with `[redacted]` (the full URL becomes the public form); `clean` also replaces the key with `***` and anything shaped like `sk-` plus 8 or more key characters with `sk-[redacted]`. Rules match `public_endpoint` and `scrub_url` in acadus-kb.
- **Kotlin:** agents/openai/EndpointScrub.kt
- **Tests:** OpenAiCompatibleEngineTest
- **Strings:** n/a
- **VS Code:** Same functions in core, with the same cases.
- **Acceptance:** Endpoint `https://gw.example.com:8443/v1/s3cr3tpath?token=abcd1234` with key `sk-abcdefgh12345`: an error text containing both shows `https://gw.example.com:8443`, `[redacted]` and `***`, and none of `s3cr3tpath`, `abcd1234`, the key.
- **Owner:** C4
- **Plan status:** Same

### AGT-14 Engine registry and the optional Copilot engine
- **Feature:** Engines register under the `com.jetbrains.acadus.agentEngine` extension point (dynamic); `AgentEngines.all/find/ids/check`. `check` for an unknown id returns unavailable with the `unknownEngine` text. Installed engines are `claude-cli`, `openai-compatible`, `codex-cli` in that registration order.
- **Kotlin:** agents/AgentEngine.kt, resources/META-INF/plugin.xml
- **Tests:** AgentServiceTest
- **Strings:** `agent.error.unknownEngine`
- **VS Code:** An engine registry object in core with the same three registered; no extension point.
- **Acceptance:** `acadus_agent_engines` lists exactly the three ids in that order; `check` of `nope` is unavailable with "No agent engine called "nope" is installed. Installed engines: claude-cli, openai-compatible, codex-cli."
- **Owner:** C4
- **Plan status:** Same

### AGT-15 Copilot language models as an engine (optional)
- **Feature:** The plan adds `vscode.lm` as an engine option. It is a COMPLETION engine at most (Copilot models do not run an Acadus agent loop with workspace edits). No Kotlin equivalent.
- **Kotlin:** n/a
- **Tests:** none
- **Strings:** n/a
- **VS Code:** Proposed: engine id `vscode-lm`, registered by the extension only when `vscode.lm.selectChatModels` returns a model; capabilities completion and structured output (reply validated by the layer); never the default; the user chooses it per role in settings; first use shows VS Code's own consent prompt for the model.
- **Acceptance:** With the engine chosen for the `rewrite` role and Copilot signed in, a rewrite proposal is produced and a job record with `engine: vscode-lm` appears. Without Copilot the role fails with the "engine unavailable" text and nothing falls back.
- **Owner:** E1
- **Plan status:** New

### AGT-16 Which feature submits which job
- **Feature:** The callers of the job layer and how each builds its job. `rewrite`: COMPLETION, system prompt from template `rewrite.system`, timeout from the AI settings (seconds times 1000), `maxOutputTokens` from the AI config, executable override from the Claude CLI path; a non-success status degrades to plain substitution (`RewriteReplyValidator.degrade`). `citation-check`: AGENTIC, READ_ONLY, workspace is the project, prompt `/ars-citation-check` plus the bib path and the JSON contract, schema `REPORT_SCHEMA` (needs `checked` and `unresolved`), timeout `CLI_TIMEOUT_MS`, needs `CLAUDE_CODE_SKILLS`, so it runs only on `claude-cli`. `template-migration`: AGENTIC, EDIT_WORKSPACE, workspace is the shadow copy, prompt from template `template-migration.reconcile` (variables `template`, `skill`, `referenceMainTex`), timeout `claudeTimeoutMs`. `plan`: COMPLETION, schema `PLAN_SCHEMA`, timeout 10 minutes, template `plan`. `implement`: AGENTIC, EDIT_AND_RUN, workspace is the worktree, system prompt from template `implement`, schema `SUMMARY_SCHEMA`, time limit from the Implementation settings (minutes, at least 1) and cost limit when above 0, MCP servers per AGT-17.
- **Kotlin:** adapters/ai/AgentJobRewriteBackend.kt, adapters/ArsAdapter.kt, engine/TemplateMigrationService.kt, implementation/PlanService.kt, implementation/ImplementationService.kt
- **Tests:** MigratedCallersTest, AiRewriteFallbackTest, ArsAdapterTest, TemplateMigrationServiceTest, PromptContentTest
- **Strings:** the status-specific messages are inline in each caller (for example "ARS did not answer within N seconds.", "Claude Code timed out after Nms ...")
- **VS Code:** Same callers in their own core modules, each with a `MigratedCallersTest` port that asserts role, kind, profile and limits through a fake engine.
- **Acceptance:** `MigratedCallersTest` port: each caller submits exactly the role, kind, profile, workspace and limits listed above (assert on the job the fake engine receives).
- **Owner:** C4
- **Plan status:** Same

### AGT-17 MCP servers handed to an implement job
- **Feature:** An implement job may be given up to three MCP servers, each behind a setting: the host's own Acadus tools as an `Http` server named `acadus-ide` (only when the host MCP server is running; the URL is the host's SSE URL), `acadus-kb` as `Stdio` with `--kb <root> serve mcp` plus `--read-only` when the installed acadus-kb supports it (otherwise only for engines that can deny tools by name, with the write tools denied as `mcp__acadus-kb__<tool>` for tools `mark, propose, idea_suggest, idea_ground, idea_edit, idea_contribute, session_new, session_say, session_recap, result_record, transcript_extract`; other engines get a warning in the outcome), and `acadus-exp` as `Stdio` with `--project <worktree> serve mcp`. A running implement agent must not call `acadus_implement_plan`.
- **Kotlin:** implementation/ImplementationService.kt, settings/ImplementationSettingsGroup.kt
- **Tests:** ImplementationFlowTest
- **Strings:** warning text "acadus-kb was not given to the agent: this acadus-kb has no read-only MCP mode ..." inline in ImplementationService.kt
- **VS Code:** The `acadus-ide` entry carries the extension host MCP server URL and its per-session token header (AGT-31). The other two are unchanged. Owner is C8 for the job assembly; the URL provider is E7 (AGT-31).
- **Acceptance:** With all three settings on and the host server running, the job's MCP list names `acadus-ide`, `acadus-kb`, `acadus-exp` in that order; with the host server stopped `acadus-ide` is absent without an error.
- **Owner:** C8
- **Plan status:** Same

### AGT-18 Agents settings section
- **Feature:** Settings > Tools > Acadus > Agents holds: a default engine picker (comment `agent.settings.defaultEngineComment`), one row per installed engine with the program path for claude-cli and codex-cli (comments say to enter a path or `claude`/`codex` to find it on PATH) and a Check button, and one row per role (all six) with an engine picker ("Default engine" first) and a model text field. Check runs off the UI thread, shows "Checking..." and then the status detail, uses the program path as typed (not yet saved), and never changes a setting. A configured engine that is no longer installed stays in the list so it can be replaced. The unsaved text rule is the same for the OpenAI endpoint check (`checkConnection(baseUrl, key)`).
- **Kotlin:** settings/AgentRolesSettingsGroup.kt, settings/AcadusConfigurable.kt
- **Tests:** AgentSettingsPanelTest
- **Strings:** `agent.settings.group`, `agent.settings.defaultEngine`, `agent.settings.defaultEngineComment`, `agent.settings.useDefault`, `agent.settings.enginesComment`, `agent.settings.claudePathComment`, `agent.settings.codexPathComment`, `agent.settings.openaiComment`, `agent.settings.check`, `agent.settings.checking`, `agent.settings.rolesComment`
- **VS Code:** `acadus.*` settings for default engine, engine paths and role rows (defined in settings.md), plus a command or settings-page button that runs Check, shown in the output channel or a notification. VS Code settings have no inline buttons, so Proposed: command `acadus.agents.checkEngines` (quick pick of engines, result in a notification), and a CodeLens-free link in the setting description.
- **Acceptance:** Changing the Codex path setting to a bad path and running the Check command for `codex-cli` reports "... not found on PATH" without saving anything else; the role rows round-trip through settings JSON.
- **Owner:** E1
- **Plan status:** Same

## MCP host

### AGT-20 Tool registration and naming
- **Feature:** 76 tools in 15 toolsets are registered on the host MCP server only when the host MCP feature exists (optional dependency `com.intellij.mcpServer`, file `acadus-mcp.xml`). Each tool's name is the exact `@McpTool(name = ...)` string, all start with `acadus_`, and names are unique. Toolsets: Provenance (8 tools), Manifest (3), Regeneration (6), Runner (2), Manuscript (2), Settings (4), Overleaf (5), References (9), ProjectSetup (7), KnowledgeBase (11), Ideation (2), Experiments (6), Agents (2), Implementation (7), Trajectory (2). The tests guard that the server's reflection builds a schema for every tool, that no toolset is silently dropped (declared names equal registered names), that descriptions are trimmed and free of em or en dashes, that names are unique, and the argument sets of the ideation, trajectory, agent, runner, experiment and implementation tools.
- **Kotlin:** mcp/*Toolset.kt, resources/META-INF/acadus-mcp.xml
- **Tests:** AcadusMcpToolRegistrationTest
- **Strings:** the tool descriptions (in `mcp-tools.json`)
- **VS Code:** The extension's MCP server (Streamable HTTP in the extension host) registers all 76 with the same names, descriptions and input schemas. A snapshot test compares `tools/list` with `mcp-tools.json` (name, description, per parameter name, JSON type, required, description).
- **Acceptance:** Start the extension, connect an MCP client (for example `npx @modelcontextprotocol/inspector`), list tools: 76 `acadus_*` names, no duplicates; for `acadus_record_result` the required inputs are `runId`, `outcome`, `statement` and `tests` is optional; `acadus_status` has the optional boolean `reindex`.
- **Owner:** E7
- **Plan status:** Same

### AGT-21 Tool inputs, results and error rules
- **Feature:** The IDE server adds a `projectPath` argument to every tool; the Kotlin signatures never declare it. A parameter with a Kotlin default is optional; nullable parameters have default null. Results are `@Serializable` data objects (a bare list result makes the server drop the toolset); two tools return plain strings (`acadus_read_run_log`, `acadus_set_secret`). A failure the agent should read becomes an MCP tool error with the message text unchanged (`AcadusToolException`, `McpExpectedError`); a `ManifestUnreadableException` becomes "The manifest could not be updated: <message>. Fix .acadus/manifest.yaml and retry."; any other exception is a bug. Standard messages: "This project is not an Acadus project yet (no .acadus/ directory). Call acadus_initialize_project first." (most tools check this), "This project has no base directory on disk.", "Path '<p>' is outside the project directory.", "Unknown artifact kind '<k>'. Use 'figure' or 'value'." Unknown ids point at the listing tool, for example "Unknown producer '<id>'. acadus_list_producers lists the declared producers."
- **Kotlin:** mcp/AcadusToolSupport.kt, mcp/McpBridge.kt
- **Tests:** AcadusMcpOpsTest, AcadusMcpToolRegistrationTest
- **Strings:** the messages above, inline in AcadusToolSupport.kt and the Ops classes
- **VS Code:** Core `ToolError` class mapped by the MCP host to `isError: true` results with the same text. The message texts are part of the contract: copy them. `projectPath` is Proposed to be an optional argument added by the host that selects the workspace folder (AGT-22).
- **Acceptance:** Call `acadus_list_producers` in a folder without `.acadus/`: an error result with the exact "not an Acadus project yet" text. Call `acadus_explain_freshness` with an unknown id: the error names `acadus_list_producers`.
- **Owner:** E7
- **Plan status:** Same

### AGT-22 Which project a call targets
- **Feature:** The IDE server serves every open project; each call acts on one, taken from the client's project path, and the server asks when several projects are open and the client named none. `acadus_kb_*` calls therefore always reach the knowledge base of the project they name.
- **Kotlin:** mcp/McpBridge.kt
- **Tests:** none
- **Strings:** n/a
- **VS Code:** Proposed: one `AcadusWorkspace` container per workspace folder; the host accepts an optional `projectPath` argument (absolute path of a workspace folder or any path inside it) and, when omitted with several Acadus folders open, returns a tool error that lists the folders ("Several Acadus projects are open: ... Pass projectPath."). With one folder no argument is needed.
- **Acceptance:** Open a multi-root workspace with two Acadus folders; `acadus_status` without `projectPath` errors listing both; with `projectPath` of the second it reports that folder's counts.
- **Owner:** E7
- **Plan status:** Not in plan

### AGT-23 Execution model of tool calls
- **Feature:** Quick calls (`acadusCall`) run off the UI thread. Long ones (`acadusTask`: producer runs, compile, Overleaf pull and push, template migration, citation check, knowledge base work, implement, plan, trajectory read, experiments start and record, environment check, engine check) run under a cancellable progress bar titled "Acadus: ..." so the user sees what the agent started and can stop it; cancelling the MCP call cancels the indicator and the process runners honor it. Long calls wait until the work ends. The docs advise raising the client's tool timeout (Claude Code reads `MCP_TOOL_TIMEOUT` in milliseconds).
- **Kotlin:** mcp/McpBridge.kt
- **Tests:** none
- **Strings:** the progress titles, inline in each toolset (for example "Acadus: regenerating <id>", "Acadus: compiling manuscript")
- **VS Code:** `vscode.window.withProgress` (location Notification, cancellable) with the same titles; the cancellation token is wired to the HTTP request abort and to `ProcessRunner`.
- **Acceptance:** Call `acadus_compile_manuscript`: a cancellable notification "Acadus: compiling manuscript" shows until the compile ends. Abort the client request mid-run; the child process is killed.
- **Owner:** E7
- **Plan status:** Same

### AGT-24 Confirmation prompts and brave mode
- **Feature:** `confirmWithUser(title, details)` shows an Allow/Deny warning dialog on the UI thread unless brave mode is on (then it returns at once). Deny throws an expected error "The user declined: <title without the "Acadus: " prefix>." The prompt is Acadus's own because the MCP Server plugin's prompt moved on 2026.3. 20 tools call it (see the flag table; three call it conditionally). Titles and details are inline literals in each toolset (for example `Acadus: regenerate '<id>'` with "An AI agent wants to rerun producer '<id>' ... and propagate its outputs."). `acadus_regenerate` validates the producer and runner first and only then asks; `acadus_update_setting` asks only for settings that choose a program to run; `acadus_implementation_feedback` asks only with `confirm` true and at least one draft; `acadus_discuss_result` asks once to start a session and again, with the cost estimate, before sending the seed.
- **Kotlin:** mcp/McpBridge.kt, mcp/*Toolset.kt
- **Tests:** AcadusMcpOpsTest (testExecutableSettingsAreFlaggedForConfirmation), McpBraveModeTest
- **Strings:** inline in each toolset; the decline message in McpBridge.kt
- **VS Code:** Modal `vscode.window.showWarningMessage(details, { modal: true, detail: ... }, 'Allow')` with "Deny" as the cancel action. Same titles and details. The text of every prompt is copied from the Kotlin literal.
- **Acceptance:** With brave mode off, `acadus_regenerate` shows a modal naming the producer; Deny returns a tool error "The user declined: regenerate '<id>'." and nothing runs; Allow runs it. With brave mode on, no modal appears for any of the 20 tools.
- **Owner:** E7
- **Plan status:** Same

### AGT-25 Brave mode setting
- **Feature:** Brave mode is the MCP Server plugin's "run without asking" switch, read by name through reflection (a state field up to 2026.2, an interface property from 2026.3); when it cannot be read the answer is false, so the user is asked. Acadus has no setting of its own for it.
- **Kotlin:** mcp/McpBridge.kt
- **Tests:** McpBraveModeTest
- **Strings:** n/a
- **VS Code:** Proposed: a new user-scope setting (machine scope, not workspace, so a repository cannot switch it on) default false, described as "Run Acadus agent tools that execute code or publish without asking first". A read error or a workspace-level value counts as false. Setting key to be named in settings.md by the lead.
- **Acceptance:** The setting defaults to false; a `.vscode/settings.json` value of true is ignored; changing the user setting takes effect on the next tool call without a restart.
- **Owner:** E7
- **Plan status:** New

### AGT-26 Session state for propose and apply
- **Feature:** `AcadusMcpSession` (project service, memory only, lost on restart) holds the state the UI keeps in a modal dialog: pending prose rewrites (ids `rw1`, `rw2`, ... from a per-session counter; rewrites whose proposed text equals the original are dropped), outstanding Overleaf conflicts keyed by path (replaced on every successful pull or push), and one pending template migration (preview, from, to). There can be one migration at a time.
- **Kotlin:** mcp/AcadusMcpSession.kt
- **Tests:** AcadusMcpOpsTest (testNoOpRewritesAreNotParked, testApplyRewriteWritesProposalAndClearsIt, testDiscardAllRewrites, testApplyWithoutPendingMigrationIsRefused)
- **Strings:** n/a
- **VS Code:** The same class in the extension (shared with the UI, which is why the MCP server runs in the extension host). When the user approves a rewrite in the review editor, the pending entry is removed too.
- **Acceptance:** `acadus_regenerate` proposing two rewrites returns ids `rw1` and `rw2`; `acadus_list_pending_rewrites` lists both; reload the window and the list is empty.
- **Owner:** E7
- **Plan status:** Same

### AGT-27 Path safety in tool arguments
- **Feature:** Project-relative path arguments are resolved against the canonical project directory (a leading `/` is stripped); anything resolving outside is refused with "Path '<p>' is outside the project directory." Run log ids containing `/`, `\` or `..` are refused ("Invalid run id"). Overleaf conflict resolutions outside the sync root are refused ("Refused paths outside the sync root: ..."). Result paths are returned relative to the project when inside it.
- **Kotlin:** mcp/AcadusToolSupport.kt, mcp/ProvenanceToolset.kt, mcp/OverleafToolset.kt
- **Tests:** AcadusMcpOpsTest (testRunLogIdsCannotEscapeTheRunsFolder, testOverleafResolutionRefusesUnknownPathsAndEscapes)
- **Strings:** inline literals quoted above
- **VS Code:** Same helpers in core, with symlink-aware canonicalisation (`fs.realpath`) and a Windows test (`..\` and drive letters).
- **Acceptance:** `acadus_detect_artifacts` with `script: "../outside.py"` errors with the outside-project text; `acadus_read_run_log` with `runId: "../x"` errors "Invalid run id".
- **Owner:** E7
- **Plan status:** Same

### AGT-28 Secrets are write-only
- **Feature:** `acadus_set_secret` stores `ai_api_key`, `overleaf_token` (needs a connected remote) or `overleaf_account_token` in the password safe, or clears it when the value is empty; the reply is "Stored <name> in the IDE password safe." or "Cleared <name>.". No tool returns a secret value: `acadus_get_settings` reports only which secrets are set (`secretsConfigured`), and `acadus_kb_status` never includes the server token.
- **Kotlin:** mcp/SettingsToolset.kt, settings/OverleafCredentials.kt, settings/AcadusConfig.kt
- **Tests:** AcadusMcpOpsTest (testUnknownSecretIsRefused)
- **Strings:** the replies above, inline
- **VS Code:** SecretStorage. The reply text changes "the IDE password safe" to "VS Code's secret storage" (record in PORT_NOTES.md).
- **Acceptance:** Set `ai_api_key`, then `acadus_get_settings`: `secretsConfigured.aiApiKey` is true and the key text appears nowhere in the response; set it to empty and the flag is false.
- **Owner:** E7
- **Plan status:** Same

### AGT-29 Server access control
- **Feature:** The IDE's MCP server is the IDE's own, enabled in its settings page, which can also write client configuration. Acadus adds only tools to it.
- **Kotlin:** resources/META-INF/acadus-mcp.xml
- **Tests:** none
- **Strings:** n/a
- **VS Code:** The plan fixes the transport: Streamable HTTP on 127.0.0.1 with a per-session token. Proposed on top of it: a random port, the token required as a bearer header on every request, requests with an `Origin` header that is neither absent nor loopback refused (DNS rebinding), and the server stopped with the extension host.
- **Acceptance:** `curl` to the port without the token returns 401; with a foreign `Origin` returns 403; after reloading the window the old token returns 401.
- **Owner:** E7
- **Plan status:** Changed

### AGT-30 How agents find the server
- **Feature:** Today: the user enables the bundled MCP Server plugin and its server, and the IDE page writes client configuration for Claude Code and others; in the agent, `/mcp` shows the server and the `acadus_*` tools. The Overview shows whether the tools are available (see AGT-34).
- **Kotlin:** ui/OverviewPanel.kt, resources/META-INF/acadus-mcp.xml
- **Tests:** none
- **Strings:** inline in OverviewPanel.kt ("Enable the bundled MCP Server plugin to give agents every Acadus action as acadus_* tools.", link "MCP Server settings")
- **VS Code:** Copilot and other VS Code agents get the server through `vscode.lm.registerMcpServerDefinitionProvider` returning an `McpHttpServerDefinition` (URL plus headers with the token). Claude Code and Codex get it through config files that an Acadus command writes: Proposed: command `acadus.connectAgents` writes `.mcp.json` (Claude Code project scope) with an `acadus` http server, and `~/.codex/config.toml` or `codex mcp add` for Codex; because the port and token change per session the entry points at a small stable launcher or is rewritten on activation (decision D4 and the phase 0 spike settle which). Cursor and other forks may not see the tools in the first release.
- **Acceptance:** With the extension active, `claude mcp list` (Claude Code, project folder) shows the Acadus server connected and `acadus_status` works from a Claude Code session; Copilot agent mode lists the tools in its tool picker.
- **Owner:** E7
- **Plan status:** Changed

### AGT-31 Host MCP URL for implement jobs
- **Feature:** `IdeMcp.url()` reads the host server's SSE URL by reflection and returns null when the server is not running; the implement job includes it only then (AGT-17).
- **Kotlin:** implementation/ImplementationService.kt
- **Tests:** none
- **Strings:** n/a
- **VS Code:** A core interface `HostMcpEndpoint { url(): string | undefined }` implemented by the extension: the HTTP URL and a header map with the session token, or undefined when the server is stopped.
- **Acceptance:** With the server running, a fake engine receives an `acadus-ide` http server entry with a URL starting `http://127.0.0.1:`; stop the server and the entry disappears.
- **Owner:** E7
- **Plan status:** Same

### AGT-32 Connect Agents: MCP registration for the knowledge base
- **Feature:** Connect Agents gives Claude Code this project's knowledge base and no other: for a folder connection it runs `acadus-kb agent install claude --scope local --name acadus-kb` (skill in `.claude/skills/acadus-kb/`, MCP server at Claude Code's local scope keyed to the directory so the absolute `--kb` is never committed) and appends the CLAUDE.md section; a partial result (Claude not reachable) adds the note "Claude Code was not reachable, so the server was not registered; run the command above, or Connect Agents again once `claude` is on PATH." For a hosted connection it runs `claude mcp remove --scope local acadus-kb` (failure ignored), then `claude mcp add --scope local --transport http acadus-kb <url>/mcp --header "Authorization: Bearer ${<ENV>}"` with the variable name and not the token, and tells the user to export that variable where Claude Code starts. A command connection is refused with instructions for `acadus-kb agent install claude --docker <container>`. Success records `knowledgeBaseAgentsConnectedPath` and version in project settings. The server name is always `acadus-kb`.
- **Kotlin:** engine/kb/KnowledgeBaseService.kt, actions/kb/KnowledgeBaseActions.kt, mcp/KnowledgeBaseToolset.kt
- **Tests:** KnowledgeBaseServiceTest, KnowledgeBaseServerTest, KnowledgeBaseOpsTest
- **Strings:** inline literals in KnowledgeBaseService.kt (quoted above)
- **VS Code:** Same calls through `ProcessRunner`; the "agents connected" state moves to workspace state (D1: IDE settings stay isolated). A second Connect Agents item for the Acadus server itself is AGT-30. Also covered in knowledge-base.md by the knowledge base fork.
- **Acceptance:** With a fake `acadus-kb` and fake `claude`, Connect Agents on a hosted connection runs `mcp remove` then `mcp add` with the header text `Authorization: Bearer ${<ENV>}`; the token string appears in no argument and no file.
- **Owner:** C6
- **Plan status:** Same

### AGT-33 The `acadus` skill and CLAUDE.md section
- **Feature:** Initialize writes `.claude/skills/acadus/SKILL.md` (only when missing) and appends a `## Acadus` section to `CLAUDE.md` (appended after a blank line when the file exists and does not already contain the section text). The skill (front matter `name: acadus`, a one-line description) teaches the model, manifest fields and selectors, `values` shorthand, the no-hand-edit rule for `acadus-values.tex`, `.acadus/graph.json` and caches, `\acadusvalue{id}` and both figure binding forms, the end-to-end steps for adding a tracked value, the staleness reasons table, and a section "Acadus MCP tools" that names `acadus_status` first and the tools `acadus_register_producer`, `acadus_regenerate_all_stale`, `acadus_apply_rewrite`, `acadus_compile_manuscript`, `acadus_update_setting`. The CLAUDE.md snippet tells agents to follow the skill when editing the manifest, producer scripts or bindings. Texts are bundled and copied unchanged.
- **Kotlin:** engine/ProjectScaffolder.kt
- **Tests:** ProjectScaffolderTest
- **Strings:** the skill and snippet texts (`ACADUS_SKILL_MD`, `ACADUS_CLAUDE_MD_SNIPPET`)
- **VS Code:** Same files, byte-identical content, written by the Initialize command (setup.md covers the command; this item pins the texts).
- **Acceptance:** After Initialize, `.claude/skills/acadus/SKILL.md` equals the Kotlin constant byte for byte and `CLAUDE.md` ends with the `## Acadus` section; running Initialize again changes neither file.
- **Owner:** C7
- **Plan status:** Same

### AGT-34 Overview line for agent tools
- **Feature:** The Overview tab shows whether the MCP Server plugin is on. When it is off the line reads "Enable the bundled MCP Server plugin to give agents every Acadus action as acadus_* tools."; when on, a "MCP Server settings" link opens that settings page.
- **Kotlin:** ui/OverviewPanel.kt
- **Tests:** none
- **Strings:** inline in OverviewPanel.kt
- **VS Code:** Proposed: in the Overview view, a row "Agent tools" showing the server state (running, port hidden, number of connected clients when known) with actions Start, Stop and "Connect agents" (`acadus.connectAgents`, AGT-30).
- **Acceptance:** With the server stopped the row says so and offers Start; after Start the row says running and `acadus_status` answers.
- **Owner:** E4
- **Plan status:** Changed

## Toolsets

Each toolset item lists its tools and the user feature each one mirrors. Parameters, descriptions and result fields are in `mcp-tools.json`; the tests named are the Kotlin tests that exercise the Ops classes. Every tool in a toolset needs its own acceptance check: call it through an MCP client against `python/examples/iris-classification` (copied to a temp folder) and compare the result fields with `mcp-tools.json`.

### AGT-40 Provenance toolset (8 tools)
- **Feature:** `acadus_status` (entry point: initialized, manifest and manuscript locations, root document, paper template, producer/artifact/binding counts, stale artifacts with reasons, problems, whether the PDF is current, Overleaf connected, pending rewrite count, onboarding progress, knowledge base summary, and next steps text; `reindex` rebuilds the graph first as the Reindex action does); `acadus_list_artifacts` (Overview and Provenance tree, with value, bindings and the binding snippet; `staleOnly`, `producerId` filters); `acadus_list_producers` (producers with run kind, target, parameter names, downstream producers, last produced commit and time, stale artifacts); `acadus_explain_freshness` (Explain Freshness dialog: input hashes, recorded and current inputs hash, per artifact status); `acadus_list_bindings` (bindings, unbound artifacts, unknown ids); `acadus_verify_values` (claim grounding mismatches); `acadus_list_runs` (Runs tab, newest first, limit 1 to 200 default 20, clamped); `acadus_read_run_log` (stdout or stderr tail, default stderr, 20000 chars, at least 100, empty string when no log).
- **Kotlin:** mcp/ProvenanceToolset.kt, mcp/AcadusToolSupport.kt, engine/ProvenanceGraphService.kt, engine/StalenessDetector.kt, engine/ClaimGroundingService.kt, model/RunRecords.kt
- **Tests:** AcadusMcpOpsTest (testRunLogIdsCannotEscapeTheRunsFolder, testUninitializedProjectPointsAtInitialize), RunnerToolsTest (testListProducersShowsTheRunKindTargetAndParams)
- **Strings:** the next-step sentences in `ProvenanceOps.status` (inline), for example "Call acadus_initialize_project to scaffold this repository as an Acadus project."
- **VS Code:** Core ops over the same graph and staleness services (C2), exposed by the MCP host (E7).
- **Acceptance:** On the iris example: `acadus_status` counts match the Overview; edit an input file and `acadus_list_artifacts` with `staleOnly` shows the artifact with status `input_changed`; `acadus_explain_freshness` shows `inputsHashMatches: false`; `acadus_read_run_log` with `stream: "bogus"` errors "Unknown stream 'bogus'. Use 'stdout' or 'stderr'.".
- **Owner:** C2
- **Plan status:** Same

### AGT-41 Manifest toolset (3 tools)
- **Feature:** `acadus_detect_artifacts` (Register Producer output detection for a `.py` script; errors for a missing file or a non-Python file; deduplicated by path, with a 1-based line), `acadus_declare_artifact` (Declare Artifact: creates the producer when needed, id must match `[A-Za-z0-9_]+`, kind `figure` or `value`, selector required for values, returns binding snippets), `acadus_register_producer` (Register as Producer; without `artifacts` registers the detected outputs and errors when none; default producer id is the script file name without extension; default interpreter `project`; an existing id merges artifacts only). Writes go through `ManifestWriteService` and the graph is rebuilt synchronously, so the next call sees them. `args`, `env`, `cwd` are not settable here.
- **Kotlin:** mcp/ManifestToolset.kt, engine/ManifestWriteService.kt, engine/PythonArtifactHeuristics.kt
- **Tests:** none for the Ops (ManifestWriteServiceTest and ManifestParserTest cover the services)
- **Strings:** inline error texts, for example "Artifact id '<id>' may only contain letters, digits and underscores (the manuscript macros only match those)."
- **VS Code:** Core ops over the same services; detection uses tree-sitter (D8).
- **Acceptance:** `acadus_declare_artifact` with `artifactId: "bad id"` errors with the letters-digits text; with a valid value artifact on a new producer the manifest gains the producer and the report's `bindingSnippets` holds `\acadusvalue{<id>}`; the manifest diff is byte-identical to what the Declare Artifact command writes.
- **Owner:** C2
- **Plan status:** Same

### AGT-42 Regeneration toolset (6 tools)
- **Feature:** `acadus_regenerate` (Regenerate and Propagate for one producer or the producer of an artifact; `target` and `params` only with acadus-exp, an error with the built-in runner and nothing runs; asks first), `acadus_regenerate_all_stale` (Regenerate All Stale in dependency order, downstream of a failed producer skipped with a reason; `target` applies to every producer), `acadus_propagate_from_outputs` (Propagate from Current Outputs, no rewrites, no prompt), `acadus_list_pending_rewrites`, `acadus_apply_rewrite` (approves a parked rewrite, or applies `replacementText`; skipped with "<reason>; regenerate to get a fresh proposal" when the passage changed; on success clears the entry and sets the onboarding approved flag), `acadus_discard_rewrite` (one id, or `all` with "discarded N rewrite(s)"). Reports carry per producer run data (`runner`, `runId`, `state`, `failureCode` such as `acadus-exp-missing`, `unknown-target`, `not-supported`), `stderrTail` (last 4000 chars on failure) and `remainingStale`.
- **Kotlin:** mcp/RegenerationToolset.kt, engine/PropagationService.kt, ui/RewriteApprovalFlow.kt
- **Tests:** AcadusMcpOpsTest (rewrite tests), RunnerToolsTest (regenerate with target, built-in refusal, acadus-exp missing, command producer)
- **Strings:** inline messages, for example "A target or parameters need the acadus-exp runner, and this project uses the built-in runner (Settings > Tools > Acadus).", "No pending rewrite '<id>'. acadus_list_pending_rewrites lists them."
- **VS Code:** Core ops over `PropagationService` (C3); the apply path goes through the same code as the review editor.
- **Acceptance:** Change a script output, call `acadus_regenerate`: a modal appears; after Allow the report lists the run with `runner` and `runId`, `proposedRewrites` has ids; `acadus_apply_rewrite` with `rw1` changes the `.tex` sentence and the id is gone from `acadus_list_pending_rewrites`; editing that sentence first makes apply return `applied: false` with the stale-passage reason.
- **Owner:** C3
- **Plan status:** Same

### AGT-43 Runner toolset (2 tools)
- **Feature:** `acadus_targets` (acadus-exp `targets list`: name, validity, default flag, host, scheduler, environment, problems; a note for the built-in runner "The built-in runner runs on this machine only and has no targets. Select acadus-exp in Settings > Tools > Acadus for targets.", a note when acadus-exp is missing or silent, and "No targets are configured; acadus-exp uses an implicit local target." when all are implicit), `acadus_check_target` (acadus-exp `targets check`; errors under the built-in runner, when acadus-exp is not found with the install command, and when the check did not run; a failed check is a result, an unknown target is an error; asks first because it may reach the host).
- **Kotlin:** mcp/RunnerToolset.kt, adapters/exp/TargetCatalog.kt
- **Tests:** RunnerToolsTest
- **Strings:** inline messages quoted above
- **VS Code:** Core ops over `TargetCatalog` (C5).
- **Acceptance:** With the fake acadus-exp, `acadus_targets` lists its targets; under the built-in runner it returns the built-in note and no error; `acadus_check_target` with brave mode off shows a modal naming the target.
- **Owner:** C5
- **Plan status:** Same

### AGT-44 Manuscript toolset (2 tools)
- **Feature:** `acadus_compile_manuscript` (compiles the root document with the configured engine and waits; errors "No LaTeX root document found ..." and "A compile is already running; call acadus_compile_manuscript again once it finishes."; reports success, exit code, duration, root document, PDF path, errors with file and line, up to 30 warnings with the full `warningCount`, and `outputTail` (last 3000 chars) only when it failed with no parsed error; records the compile so the PDF counts as current), `acadus_bind_figure` (Bind as Figure: inserts `<indent>% acadus:figure id=<id>` above a line that has `\includegraphics`; errors for a value artifact, a non-`.tex` file, a line out of range, a line with no `\includegraphics`, a line already bound; saves the document and rebuilds the graph).
- **Kotlin:** mcp/ManuscriptToolset.kt, engine/latex/LaTeXPdfSyncService.kt, actions/BindFigureAction.kt
- **Tests:** none for the Ops (LaTeXCompilationTest and LaTeXBindingParserTest cover the services)
- **Strings:** inline messages quoted above
- **VS Code:** Core ops over the LaTeX services (C3); the edit goes through a `WorkspaceEdit` when the document is open, so the editor buffer and disk agree.
- **Acceptance:** `acadus_bind_figure` on a line with `\includegraphics` inserts the comment with the same indent and a second call on that line errors "already bound"; `acadus_compile_manuscript` on the iris example returns `success: true` and a `pdfPath`.
- **Owner:** C3
- **Plan status:** Same

### AGT-45 Settings toolset (4 tools)
- **Feature:** `acadus_get_settings` (every setting with key, scope `ide` or `project`, type, current value, allowed values, writable flag, description; effective AI configuration after `.conf` layering (`providerOverrideFromConf`, `httpBaseUrl`, `httpModel`, `claudeCliPath`, `claudeCliModel`, `rewriteContext`, `rewriteBackendAvailable`); which secrets are set; the two conf file locations), `acadus_update_setting` (key and string value, validated: enums case-insensitive, booleans strictly `true` or `false`, integers within a range, read-only keys refused; asks first for keys that choose a program; for IDE-scope keys invalidates the config cache), `acadus_set_secret` (AGT-28), `acadus_check_environment` (LaTeX engine on PATH with install link when missing, biber and bibtex, AI rewrite backend availability, citation check configured, Overleaf connected; optional real Claude CLI call and Zotero test). The settings table is in on-disk.md and settings.md; the keys the tool exposes today are: ide scope `aiBackend` (enum CLAUDE_CLI, HTTP, NONE), `httpEndpointBaseUrl`, `httpModelName`, `claudeCliExecutablePath` (confirm), `claudeCliModel`, `codexExecutablePath` (confirm; blank resets to `codex`), `arsMode` (enum), `arsExecutablePath` (confirm), `arsCheckoutPath` (confirm), `latexEngine` (enum), `executionTimeoutSeconds` (1 to 3600), `autoRegenOnSave`, `autoRegenMaxSeconds` (1 to 300), `agentDefaultEngine` (confirm; blank resets to `claude-cli`), `acadusKbExecutablePath` (confirm), `knowledgeBaseBudgetUsd` (read-only), and for each of the six roles `agentEngine.<role>` (confirm) and `agentModel.<role>`; project scope `manuscriptRoot` (a trailing `/` is added), `latexRootDocument`, `generatedValuesPath`, `latexPdfSync` (enum), `paperTemplate` (read-only), `overleafRemoteUrl` (read-only), `overleafLastSyncedCommit` (read-only), `overleafAutoPullMinutes` (0 to 1440), `zoteroLocalApiBaseUrl`, `zoteroAdditionalGroupIds`, `zoteroBibPath`, `knowledgeBaseExternalPath` (read-only), `knowledgeBaseConnection` (read-only), `knowledgeBaseServerUrl` (read-only).
- **Kotlin:** mcp/SettingsToolset.kt, settings/AcadusSettings.kt, settings/AcadusProjectSettings.kt, engine/latex/LaTeXToolchainCheck.kt
- **Tests:** AcadusMcpOpsTest (testEnumSettingsAreCaseInsensitiveAndValidated, testIntegerAndBooleanSettingsRejectBadValues, testReadOnlyAndUnknownSettingsAreRefused, testGeneratedValuesPathIsResolvedFromTheProject, testProjectSettingsApplyToThisProject, testExecutableSettingsAreFlaggedForConfirmation, testUnknownSecretIsRefused)
- **Strings:** setting descriptions are inline in `SettingsOps.settings`; error texts such as "Setting '<key>' takes one of A, B, not '<x>'." and "Unknown setting '<key>'. acadus_get_settings lists them."
- **VS Code:** The setting keys keep their Kotlin names on the wire (`latexEngine`, `agentEngine.rewrite`) and map to `acadus.*` configuration keys inside the extension (mapping table in settings.md). IDE scope maps to user settings, project scope to workspace settings (D1). Settings with no VS Code counterpart (for example `knowledgeBaseConnection` if kept in workspace state) are reported read-only.
- **Acceptance:** `acadus_update_setting` with `latexEngine` and `PDFLATEX` (any case) succeeds and the VS Code setting changes; with `executionTimeoutSeconds` `0` errors with the 1 to 3600 range text; with `claudeCliExecutablePath` shows a modal first; `acadus_get_settings` lists the same keys and defaults as the PyCharm plugin.
- **Owner:** E1
- **Plan status:** Changed

### AGT-46 Overleaf toolset (5 tools)
- **Feature:** `acadus_overleaf_connect` (Connect to Overleaf: accepts a project id, git URL, or URL with an embedded token; token fallback order is the explicit token, the one embedded in the URL, one stored for that remote, the account default; stores the remote in project settings and the token in the password safe; ensures the shadow folder is ignored; no prompt), `acadus_overleaf_pull`, `acadus_overleaf_push` (asks first; pushes nothing when conflicts exist), `acadus_overleaf_show_conflict` (local and Overleaf content, null for an absent side), `acadus_overleaf_resolve_conflicts` (actions `keep_local`, `take_overleaf`, `delete`, `custom` with `content`; writes locally only; reply lists applied and remaining conflict paths and the note "Resolved files are written locally; acadus_overleaf_push sends them to Overleaf."). A successful pull or push replaces the outstanding conflicts and rebuilds the graph.
- **Kotlin:** mcp/OverleafToolset.kt, adapters/OverleafSyncAdapter.kt, adapters/OverleafUrlNormalizer.kt, settings/OverleafCredentials.kt
- **Tests:** AcadusMcpOpsTest (testOverleafResolutionsWriteTheChosenSide, testOverleafResolutionRefusesUnknownPathsAndEscapes)
- **Strings:** the notes in `OverleafOps.sync` and error texts, inline
- **VS Code:** Core ops over `OverleafSyncAdapter` (C7); conflicts also surface in the review editor and share the session map.
- **Acceptance:** Against a local bare git repository as the remote: pull with a both-sides change reports the conflict and leaves the local file untouched; `acadus_overleaf_show_conflict` returns both texts; resolving with `take_overleaf` writes the remote text; push then succeeds (modal first).
- **Owner:** C7
- **Plan status:** Same

### AGT-47 References toolset (9 tools)
- **Feature:** `acadus_zotero_list_libraries` (personal library id `0` plus groups), `acadus_zotero_search` (default library `0`, limit 1 to 100 default 25, `truncated` flag), `acadus_zotero_list_collections`, `acadus_zotero_collection_items`, `acadus_bib_add_references` (BibTeX exported from Zotero into the tracked `.bib`; refuses cite-key collisions with untracked entries; reports whether the manuscript declares that `.bib`; needs at least one key), `acadus_bib_remove_reference` (refuses when the entry was edited outside Acadus unless `force`), `acadus_bib_status` (bibliography files, tracked references, conflicts of kind edited or deleted), `acadus_bib_resolve_conflicts` (actions `keep_current`, `restore_tracked`, `remove`, `custom` with `content`; a key with no conflict is an error), `acadus_check_citations` (ARS check; error "The citation check is not configured: set arsMode (and its path) with acadus_update_setting." when unconfigured; reports unresolved citations with reasons).
- **Kotlin:** mcp/ReferencesToolset.kt, adapters/ZoteroAdapter.kt, adapters/BibSyncService.kt, adapters/ArsAdapter.kt
- **Tests:** none for the Ops (ZoteroAdapterTest, BibSyncServiceTest, ArsAdapterTest, CheckCitationsActionTest cover the services)
- **Strings:** inline error and outcome messages
- **VS Code:** Core ops over the same services (C7).
- **Acceptance:** With a fake Zotero local API: `acadus_zotero_search` returns items; `acadus_bib_add_references` adds an entry and tracks it; edit that entry in the `.bib`, then `acadus_bib_status` lists it as edited and `acadus_bib_remove_reference` without `force` refuses.
- **Owner:** C7
- **Plan status:** Same

### AGT-48 ProjectSetup toolset (7 tools)
- **Feature:** `acadus_list_templates` (bundled templates and which one is current), `acadus_initialize_project` (Initialize Research Project; defaults `manuscriptRoot` "paper", `template` "plain", `appendRequirements` true, others false; `dryRun` scaffolds into a temp folder and returns what would be created and skipped; unknown template is an error, never a fallback to plain; on a real run sets the manuscript root and template in project settings, rebuilds the graph and opens the manuscript and compiles), `acadus_prepare_template_migration` (errors when the template is unchanged, a migration is already pending, or git has uncommitted changes without `allowUncommittedChanges`; asks first; copies to a shadow folder, runs the migration job and a compile check; returns infrastructure and content changes with current and proposed paths), `acadus_apply_template_migration` (infrastructure files always; content files per `acceptAll`, `acceptPaths`, `rejectPaths`; unknown paths are errors; recompiles), `acadus_discard_template_migration`, `acadus_list_skills`, `acadus_install_skill` (installs or with `install: false` removes a registry skill in `.claude/skills/`).
- **Kotlin:** mcp/ProjectSetupToolset.kt, engine/ProjectScaffolder.kt, engine/TemplateMigrationService.kt, engine/SkillRegistryService.kt
- **Tests:** AcadusMcpOpsTest (testInitializeDryRunTouchesNothing, testUnknownTemplateIsRefusedInsteadOfFallingBackToPlain, testApplyWithoutPendingMigrationIsRefused)
- **Strings:** inline messages quoted above
- **VS Code:** Core ops over the scaffolder and migration service (C7); the migration preview is also reachable from the review editor.
- **Acceptance:** `acadus_initialize_project` with `dryRun: true` in an empty folder leaves it empty and lists `.acadus/manifest.yaml`; with `template: "nope"` errors listing the valid ids; prepare then discard leaves the manuscript byte-identical.
- **Owner:** C7
- **Plan status:** Same

### AGT-49 KnowledgeBase toolset (11 tools)
- **Feature:** `acadus_kb_status` (existence, location, connection kind folder, command or server, paper and open-proposal counts, whether Claude Code is connected, acadus-kb version, upstreams with pull time and staleness, the org server without its token, the MCP server name `acadus-kb`, hints), `acadus_kb_create` and `acadus_kb_link` (set up or link a folder, connect Claude Code; ask first), `acadus_kb_connect_agents` (AGT-32; asks first), `acadus_kb_open` (kind `paper`, `concept`, `challenge` or `view`, default `view`; views: empty for Today, `drop`, `papers`, `concepts`, `challenges`, `contradictions`, `traverse`, `ask`, `review`; a claim id opens its paper; `subscription` opens a subscribed knowledge base; no prompt), `acadus_kb_pull` (all subscriptions or one; asks first), `acadus_kb_contribute` (paper or concept to a subscription, `teamNotes` for papers; `supported: false` when acadus-kb has no `contribute`; asks first), `acadus_kb_plan_sync` and `acadus_kb_plan_add` (free estimates of papers, cards, estimated USD cost and the budget), `acadus_kb_sync` and `acadus_kb_add` (spend money on model calls; asks first; `budgetUsd` can only lower the configured budget; items are DOIs, arXiv ids, URLs or project `.pdf`, `.bib`, `.txt` files, at least one).
- **Kotlin:** mcp/KnowledgeBaseToolset.kt, engine/kb/KnowledgeBaseService.kt, adapters/kb/AcadusKbCli.kt, actions/kb/KnowledgeBaseActions.kt
- **Tests:** KnowledgeBaseOpsTest
- **Strings:** inline messages and hint sentences in `KnowledgeBaseOps.status`
- **VS Code:** Core ops over `KnowledgeBaseService` (C6); `acadus_kb_open` opens the knowledge base editor tab (E6).
- **Acceptance:** With a fake acadus-kb: `acadus_kb_plan_add` returns a cost and spends nothing; `acadus_kb_add` shows a modal naming the item count and, after Allow, runs `add`; a `budgetUsd` above the setting is capped to the setting.
- **Owner:** C6
- **Plan status:** Same

### AGT-50 Ideation toolset (2 tools)
- **Feature:** `acadus_export_run` (writes `.acadus/exports/<run id>.json` in `acadus-run/2`, or `acadus-run/1` when asked; empty format means `/2`; refuses a run with no fingerprint, a running run, or paths outside the project; no prompt), `acadus_record_result` (exports the run then runs `acadus-kb ideation result add`; outcome `supports`, `contradicts`, `mixed` or `inconclusive`; statement required; `tests` is `<idea>@<version>` or `acadus-kb:<kb>/<idea>@<version>`, empty when the run names one; asks first with the idea versions and the status proposal note; needs a folder-connected knowledge base with ideation, else `supported: false`; on success offers Discuss Result).
- **Kotlin:** mcp/IdeationToolset.kt, engine/RunExportService.kt, trajectory/DiscussResult.kt
- **Tests:** IdeationOpsTest
- **Strings:** inline messages, for example "Unknown export format '<f>'. Use acadus-run/2 or acadus-run/1."
- **VS Code:** Core ops (export is C1, recording is C6); the Discuss Result offer is a notification with an action (E6).
- **Acceptance:** With the fake acadus-kb: `acadus_export_run` for a finished run writes the file and its bytes equal the acadus-exp fixture rules; `acadus_record_result` with outcome `maybe` errors "Unknown outcome 'maybe'. Use one of: ...".
- **Owner:** C6
- **Plan status:** Same

### AGT-51 Experiments toolset (6 tools)
- **Feature:** `acadus_experiments` (list from acadus-exp with state not-started, running, complete or incomplete and run counts; invalid files listed with problems), `acadus_experiment_status` (state, driver alive, why the last invocation stopped, every planned run), `acadus_experiment_compare` (per configuration and metric mean, sample standard deviation, min, max, n), `acadus_run_experiment` (starts a background driver; asks first and shows how many runs will start; `rerun` plans every run again; `target` empty uses the experiment's own), `acadus_cancel_experiment` (no prompt; no-op when nothing runs), `acadus_record_experiment_result` (one result citing every finished run; asks first; refused for unfinished runs; `experimentIncluded` false and `attempts` when the acadus-kb is older; offers Discuss Result). All need the acadus-exp runner ("Experiments need the acadus-exp runner, and this project uses the built-in runner (Settings > Tools > Acadus).").
- **Kotlin:** mcp/ExperimentsToolset.kt, adapters/exp/ExperimentService.kt, engine/ExperimentResultRecorder.kt
- **Tests:** ExperimentToolsTest
- **Strings:** inline messages
- **VS Code:** Core ops over `ExperimentService` (C5).
- **Acceptance:** With the fake acadus-exp: `acadus_experiment_status` for a running experiment shows `driverAlive: true`; `acadus_run_experiment` shows a modal with the run count; `acadus_cancel_experiment` twice returns the same state the second time.
- **Owner:** C5
- **Plan status:** Same

### AGT-52 Agents toolset (2 tools)
- **Feature:** `acadus_agent_jobs` (records in `.acadus/agent-jobs/`, newest first by `finishedAt` then id; filters `role`, `status` (case-insensitive, hyphen allowed for underscore; unknown is an error listing statuses); `limit` 1 to 200 default 20, otherwise an error; `matching` counts before the limit; unreadable or foreign files counted in `unreadable`; records with unknown fields still read), `acadus_agent_engines` (installed engines with capabilities as lower-case words, default engine, each role's engine, model and whether that engine is installed; `check` runs each engine's check (claude-cli uses the configured path after conf layering, openai-compatible uses the project conf); `engine` filter; unknown engine is an error "No agent engine called '<id>'. Installed engines: ...").
- **Kotlin:** mcp/AgentsToolset.kt, agents/AgentJobRecord.kt, agents/AgentRoleResolver.kt
- **Tests:** AgentsOpsTest
- **Strings:** inline error texts
- **VS Code:** Core ops (C4).
- **Acceptance:** `AgentsOpsTest` port (10 cases): ordering, filters with limit applied after matching, unreadable counted, a record with an extra field reads, empty folder gives an empty list, bad arguments are tool errors.
- **Owner:** C4
- **Plan status:** Same

### AGT-53 Implementation toolset (7 tools)
- **Feature:** `acadus_plan_idea` (plan job, writes `.acadus/plans/<id>.md` as draft; costs model money; no prompt), `acadus_plans` (list, optional status draft, approved, implemented, abandoned), `acadus_approve_plan` (asks first), `acadus_implement_plan` (asks first with branch and worktree path; `commitPlan` commits an uncommitted plan file first), `acadus_implementation_feedback` (drafts only unless `confirm`; with `confirm` asks first and files proposals through acadus-kb, storing proposal ids in the record; "There is nothing to file." and "Preview only. Call again with confirm true to file N proposal(s)."), `acadus_review_implementation` (branch, base and tip, merged flag, commits, changed files), `acadus_mark_plan_implemented` (refused when the branch is not merged unless `force`).
- **Kotlin:** mcp/ImplementationToolset.kt, implementation/PlanService.kt, implementation/ImplementationService.kt, implementation/Feedback.kt
- **Tests:** FeedbackTest (feedback Ops), ImplementationFlowTest, PlanTest; the tool argument sets are in AcadusMcpToolRegistrationTest
- **Strings:** inline messages, for example "The branch of plan <id> is not merged into the current branch. Merge it first, or pass force to mark the plan implemented anyway."
- **VS Code:** Core ops (C8); never pushes or merges.
- **Acceptance:** With a fake engine and a git project: `acadus_implementation_feedback` without `confirm` returns drafts and `filed: false` and shows no modal; with `confirm` shows a modal listing the drafts; `acadus_mark_plan_implemented` on an unmerged branch errors with the text above.
- **Owner:** C8
- **Plan status:** Same

### AGT-54 Trajectory toolset (2 tools)
- **Feature:** `acadus_idea_trajectory` (joins acadus-kb and project events; `kinds` comma separated from version, grounding, session, related-idea, plan, code, experiment, run, result, status (unknown kind is an error); `version` 0 keeps all; `limit` default 200, at most 500; `open` also opens the trajectory tab; same-instant events ordered by kind in the order listed in the description; notes say when only one side was available), `acadus_discuss_result` (start a session about a result id of the form `result-...`; `send` sends the seed after a second confirmation naming the estimated cost; `session` sends into an existing session; needs a folder or command connection with ideation; opens the knowledge base tab at the session route).
- **Kotlin:** mcp/TrajectoryToolset.kt, trajectory/TrajectoryService.kt, trajectory/DiscussResult.kt, ui/TrajectoryTab.kt
- **Tests:** TrajectoryToolsTest, TrajectoryServiceTest, DiscussResultTest
- **Strings:** inline messages, for example "'resultId' is the id of a result in the knowledge base, like result-triage-cut-latency-q7m2xa."
- **VS Code:** Core ops (C6); `open` and the knowledge base route open editor tabs (E6).
- **Acceptance:** With the fake acadus-kb: `acadus_idea_trajectory` with `kinds: "bogus"` errors listing the kinds; `acadus_discuss_result` with `send: false` returns `seedText` and starts a session with one modal; with `send: true` a second modal shows the cost estimate.
- **Owner:** C6
- **Plan status:** Same

## Per-tool flags

Generated from `mcp-tools.json` (the `requiresConfirmation`, `respectsBraveMode` and `proposeApply` fields). "Confirm" is the confirmWithUser dialog; brave mode skips it. "Conditional" is explained in the tool's toolset item. Mechanism `session` means state held in `AcadusMcpSession`; `estimate-then-run` is a free estimate tool followed by the paid tool; `plan-file` is the draft plan file and its approval; `tracked-state` is state recomputed from the `.bib` file and tracking records; `call-with-flag` is one tool with a `confirm` or `send` flag.

| Tool | Toolset | Confirm | Brave mode skips it | Propose/apply |
|---|---|---|---|---|
| `acadus_agent_jobs` | Agents | no | n/a | none |
| `acadus_agent_engines` | Agents | no | n/a | none |
| `acadus_experiments` | Experiments | no | n/a | none |
| `acadus_experiment_status` | Experiments | no | n/a | none |
| `acadus_experiment_compare` | Experiments | no | n/a | none |
| `acadus_run_experiment` | Experiments | yes | yes | none |
| `acadus_cancel_experiment` | Experiments | no | n/a | none |
| `acadus_record_experiment_result` | Experiments | yes | yes | none |
| `acadus_export_run` | Ideation | no | n/a | none |
| `acadus_record_result` | Ideation | yes | yes | none |
| `acadus_plan_idea` | Implementation | no | n/a | propose (plan-file) with acadus_approve_plan |
| `acadus_plans` | Implementation | no | n/a | none |
| `acadus_approve_plan` | Implementation | yes | yes | apply (plan-file) with acadus_plan_idea |
| `acadus_implement_plan` | Implementation | yes | yes | none |
| `acadus_implementation_feedback` | Implementation | conditional (confirm true) | yes | propose-and-apply (call-with-flag) |
| `acadus_review_implementation` | Implementation | no | n/a | none |
| `acadus_mark_plan_implemented` | Implementation | no | n/a | none |
| `acadus_kb_status` | KnowledgeBase | no | n/a | none |
| `acadus_kb_create` | KnowledgeBase | yes | yes | none |
| `acadus_kb_link` | KnowledgeBase | yes | yes | none |
| `acadus_kb_connect_agents` | KnowledgeBase | yes | yes | none |
| `acadus_kb_open` | KnowledgeBase | no | n/a | none |
| `acadus_kb_pull` | KnowledgeBase | yes | yes | none |
| `acadus_kb_contribute` | KnowledgeBase | yes | yes | none |
| `acadus_kb_plan_sync` | KnowledgeBase | no | n/a | propose (estimate-then-run) with acadus_kb_sync |
| `acadus_kb_sync` | KnowledgeBase | yes | yes | apply (estimate-then-run) with acadus_kb_plan_sync |
| `acadus_kb_plan_add` | KnowledgeBase | no | n/a | propose (estimate-then-run) with acadus_kb_add |
| `acadus_kb_add` | KnowledgeBase | yes | yes | apply (estimate-then-run) with acadus_kb_plan_add |
| `acadus_detect_artifacts` | Manifest | no | n/a | none |
| `acadus_declare_artifact` | Manifest | no | n/a | none |
| `acadus_register_producer` | Manifest | no | n/a | none |
| `acadus_compile_manuscript` | Manuscript | no | n/a | none |
| `acadus_bind_figure` | Manuscript | no | n/a | none |
| `acadus_overleaf_connect` | Overleaf | no | n/a | none |
| `acadus_overleaf_pull` | Overleaf | no | n/a | propose (session) with acadus_overleaf_show_conflict, acadus_overleaf_resolve_conflicts |
| `acadus_overleaf_push` | Overleaf | yes | yes | propose (session) with acadus_overleaf_show_conflict, acadus_overleaf_resolve_conflicts |
| `acadus_overleaf_show_conflict` | Overleaf | no | n/a | inspect (session) with acadus_overleaf_pull, acadus_overleaf_push |
| `acadus_overleaf_resolve_conflicts` | Overleaf | no | n/a | apply (session) with acadus_overleaf_pull, acadus_overleaf_push |
| `acadus_list_templates` | ProjectSetup | no | n/a | none |
| `acadus_initialize_project` | ProjectSetup | no | n/a | none |
| `acadus_prepare_template_migration` | ProjectSetup | yes | yes | propose (session) with acadus_apply_template_migration, acadus_discard_template_migration |
| `acadus_apply_template_migration` | ProjectSetup | no | n/a | apply (session) with acadus_prepare_template_migration |
| `acadus_discard_template_migration` | ProjectSetup | no | n/a | discard (session) with acadus_prepare_template_migration |
| `acadus_list_skills` | ProjectSetup | no | n/a | none |
| `acadus_install_skill` | ProjectSetup | no | n/a | none |
| `acadus_status` | Provenance | no | n/a | none |
| `acadus_list_artifacts` | Provenance | no | n/a | none |
| `acadus_list_producers` | Provenance | no | n/a | none |
| `acadus_explain_freshness` | Provenance | no | n/a | none |
| `acadus_list_bindings` | Provenance | no | n/a | none |
| `acadus_verify_values` | Provenance | no | n/a | none |
| `acadus_list_runs` | Provenance | no | n/a | none |
| `acadus_read_run_log` | Provenance | no | n/a | none |
| `acadus_zotero_list_libraries` | References | no | n/a | none |
| `acadus_zotero_search` | References | no | n/a | none |
| `acadus_zotero_list_collections` | References | no | n/a | none |
| `acadus_zotero_collection_items` | References | no | n/a | none |
| `acadus_bib_add_references` | References | no | n/a | none |
| `acadus_bib_remove_reference` | References | no | n/a | none |
| `acadus_bib_status` | References | no | n/a | inspect (tracked-state) with acadus_bib_resolve_conflicts |
| `acadus_bib_resolve_conflicts` | References | no | n/a | apply (tracked-state) with acadus_bib_status |
| `acadus_check_citations` | References | no | n/a | none |
| `acadus_regenerate` | Regeneration | yes | yes | propose (session) with acadus_list_pending_rewrites, acadus_apply_rewrite, acadus_discard_rewrite |
| `acadus_regenerate_all_stale` | Regeneration | yes | yes | propose (session) with acadus_list_pending_rewrites, acadus_apply_rewrite, acadus_discard_rewrite |
| `acadus_propagate_from_outputs` | Regeneration | no | n/a | none |
| `acadus_list_pending_rewrites` | Regeneration | no | n/a | inspect (session) with acadus_regenerate, acadus_apply_rewrite |
| `acadus_apply_rewrite` | Regeneration | no | n/a | apply (session) with acadus_regenerate, acadus_regenerate_all_stale |
| `acadus_discard_rewrite` | Regeneration | no | n/a | discard (session) with acadus_regenerate, acadus_regenerate_all_stale |
| `acadus_targets` | Runner | no | n/a | none |
| `acadus_check_target` | Runner | yes | yes | none |
| `acadus_get_settings` | Settings | no | n/a | none |
| `acadus_update_setting` | Settings | conditional | yes | none |
| `acadus_set_secret` | Settings | no | n/a | none |
| `acadus_check_environment` | Settings | no | n/a | none |
| `acadus_idea_trajectory` | Trajectory | no | n/a | none |
| `acadus_discuss_result` | Trajectory | 2 prompts (start, send) | yes | propose-and-apply (call-with-flag) |

## How `mcp-tools.json` was produced and checked

Run `node docs/parity/tools/extract-mcp-tools.mjs <acadus-plugin path> docs/parity/mcp-tools.json`. The script reads the 15 `*Toolset.kt` files, resolves each `@McpDescription` (string literals joined with `+`, Kotlin escapes such as `\\` and `\$` resolved; any string template makes it fail), parses parameters and `@Serializable` result classes anywhere under `src/main/kotlin`, and exits non-zero unless there are exactly 76 tools in 15 toolsets, names are unique and start with `acadus_`, descriptions are trimmed and free of em or en dashes (the rules of `AcadusMcpToolRegistrationTest`), and every tool has an entry in its `ANNOTATIONS` table (the facts that cannot be read from the code: whether the tool changes the project, propose/apply pairing, notes). Two runs produce identical bytes.

Hand checks against the Kotlin source (every field compared, not only the name):

1. `acadus_declare_artifact` (Manifest): eight parameters, the `\$.key.sub[0]` escape resolved to `$.key.sub[0]` in the description, `extraInputs` default `emptyList()` gives `[]`, nullable `String? = null` parameters give `optional: true`, result `ManifestWriteReport` with five fields.
2. `acadus_regenerate` (Regeneration): four optional parameters including `Map<String, String>?` as an object with string `additionalProperties`; the four-part description; one `confirmWithUser` call; propose role with the three rewrite tools.
3. `acadus_kb_open` (KnowledgeBase): the multi-line `@McpDescription` on the `id` parameter concatenated correctly; defaults `"view"`, `""`, `""`; no confirmation.
4. `acadus_overleaf_resolve_conflicts` (Overleaf): `List<ConflictResolution>` becomes an array whose items reference `ConflictResolution`, whose three fields (`path`, `action` with its KDoc as description, `content` optional) are in `types`.
5. `acadus_read_run_log` (Provenance): `String` result with no fields, `Int` default 20000 as integer, `"stderr"` default.
6. `acadus_idea_trajectory` and `acadus_discuss_result` (Trajectory): defaults 0, 200, false and `""`; the two `confirmWithUser` calls of `acadus_discuss_result` counted as 2 and marked conditional.
7. The argument sets and required sets asserted by `AcadusMcpToolRegistrationTest` for 14 tools (`acadus_export_run`, `acadus_record_result`, `acadus_idea_trajectory`, `acadus_discuss_result`, `acadus_agent_jobs`, `acadus_agent_engines`, `acadus_experiments`, `acadus_run_experiment`, `acadus_record_experiment_result`, `acadus_implement_plan`, `acadus_implementation_feedback`, `acadus_mark_plan_implemented`, `acadus_plans`, `acadus_status`) all match the JSON, and the description phrases that test looks for are present.

## Unclear behaviour

- mcp/McpBridge.kt, AcadusToolSupport.kt: the `projectPath` argument is added by the IDE's MCP server, so its exact schema (required or optional, description text) cannot be read from this repository. The registration test subtracts it from both the property set and the required set, which suggests it may be listed as required in some IDE versions. `mcp-tools.json` records it only in `serverAddedParameters`.
- mcp/*Toolset.kt: how the IDE server treats a nullable parameter that has no default. All nullable parameters in the toolsets have `= null`, so the extractor sets `optional` from the presence of a default. If a non-default nullable parameter is added later, its `required` status is unknown.
- mcp/ManifestToolset.kt, ManuscriptToolset.kt, ReferencesToolset.kt, ImplementationToolset.kt (apart from feedback): no Kotlin test drives these `*Ops` classes directly, so their error texts and edge cases are specified here only from the code, not from a test.
- mcp/ReferencesToolset.kt `acadus_check_citations` and mcp/ImplementationToolset.kt `acadus_plan_idea`: both can start a model call without a confirmation, unlike other model-calling tools. This is the Kotlin behaviour and is ported as it is; whether it is intended is not stated anywhere.
- mcp/ProjectSetupToolset.kt `acadus_prepare_template_migration`: the shadow folder location and cleanup after a failed prepare are inside `TemplateMigrationService` (not read in depth here); the template-migration fork should pin them.
- agents/codexcli/CodexCliEngine.kt: the minimum codex-cli version is stated as 0.157 in the docs and as "written against 0.157.1" in code; no version gate exists in the code, so older versions fail at run time with whatever Codex prints.
- mcp/AcadusMcpSession.kt: nothing bounds the number of pending rewrites; whether old ones should expire is not specified.
