# Parity checklist: AI rewrites and layered configuration

Area prefix `RWR`. Source docs: `docs/ai-rewrites.md`, `docs/troubleshooting.md`, CHANGELOG entries for AI rewrite, HOCON layering and the agent layer. Kotlin paths are relative to `src/main/kotlin/com/jetbrains/acadus/`. The agent job layer that actually calls the model (engines, roles, job records, timeouts) is specified in `agents.md`; the tools `acadus_propose_rewrite`-style pairs for agents are in `agents.md` and `mcp-tools.json`. Template migration (which has its own prompt and review) is in `setup.md`, not here.

What a rewrite is: when regenerating a producer changes a VALUE artifact that a `\acadusvalue{id}` macro in a `.tex` file renders, Acadus asks a model to reword the paragraph around the macro so the prose stays accurate. The value itself is always written exactly into the generated values file; only the wording is optional. The user approves or rejects each proposed paragraph. When anything fails the paragraph falls back to plain substitution with a notification, and the manuscript is never left half changed.

## Pipeline (core)

### RWR-01 Which backend and engine a rewrite uses
- **Feature:** The backend is chosen in this order: a `provider` set explicitly in `.acadus/acadus.conf` or `~/.acadus/acadus.conf` (`"none"`, `"http"`, `"claude-cli"`); otherwise the app setting **Backend** (`CLAUDE_CLI` default, `HTTP`, `NONE`; `JETBRAINS_AI` exists only for serialization compatibility and behaves as none). The bundled `reference.conf` value `provider = "http"` never counts as an explicit choice. `NONE` (and any other value) uses plain substitution. For `HTTP` and `CLAUDE_CLI` the rewrite runs as a `rewrite` job; the engine is resolved by `AgentRoleResolver` (first match wins): `acadus.agents.roles.rewrite.engine` in a conf file, the `rewrite` row of the Agents table, the legacy mapping (`CLAUDE_CLI` to `claude-cli`, `HTTP` to `openai-compatible`), `acadus.agents.default-engine` in a conf file, the default engine setting (`claude-cli`). Nothing switches engine because one is unavailable: an unusable engine fails the job with a message that names it, and the rewrite degrades to substitution (RWR-06). With engine `claude-cli` the CLI path check of RWR-02 applies; with any other engine the job runs on that engine with the HTTP timeout and token cap (RWR-03).
- **Kotlin:** `adapters/AiRewriteService.kt`, `agents/AgentRoleResolver.kt`, `settings/AcadusConfig.kt`
- **Tests:** `AiRewriteFallbackTest` (`testNoOpRewriteSubstitutesValue`, `testIsAvailableWithNoneBackend`), `AgentRoleConfigFileTest` (all), `MigratedCallersTest`
- **Strings:** n/a
- **VS Code:** Same resolution in core (C4). The engine list gains `vscode-lm` as an optional new engine (plan: New, optional); it takes part in the same resolution and is never chosen automatically.
- **Acceptance:** With Settings backend `NONE` and a `rewrite` role row naming `claude-cli`: no job is submitted and the sentence is substituted. With a conf file `provider = "claude-cli"` and Settings backend `HTTP`: the conf file wins. With nothing configured: backend `CLAUDE_CLI`, engine `claude-cli`.
- **Owner:** C4
- **Plan status:** Same

### RWR-02 Claude CLI path and model for rewrites
- **Feature:** For engine `claude-cli` the executable is `layered("acadus.ai.claude-cli.executable-path", Settings claudeCliExecutablePath)`: a value set explicitly in a conf file wins, then the Settings value (default `claude`), then `reference.conf` (`claude`). A blank result degrades with the notification reason "claude CLI path not configured (check Settings > Tools > Acadus)" and uses substitution. The timeout is `acadus.ai.claude-cli.request-timeout-seconds` (default 60). The model for the `rewrite` role on `claude-cli` is, first match wins: `acadus.agents.roles.rewrite.model` in a conf file, the role row's model, then `layered("acadus.ai.claude-cli.model", Settings claudeCliModel)` (Settings default `claude-sonnet-5`; `reference.conf` default empty, meaning the CLI's own default); a blank model means the engine's default. No output-token cap is applied on this path.
- **Kotlin:** `adapters/AiRewriteService.kt`, `agents/AgentRoleResolver.kt`, `settings/AcadusConfig.kt`
- **Tests:** `AcadusConfigLayeringTest` (`testSettingsEndpointWinsOverBundledDefault`, `testNoBundledEndpointWhenNothingIsConfigured`, `testExplicitConfFileWinsOverSettings`), `AgentRoleConfigFileTest`
- **Strings:** the degradation reason above (inline)
- **VS Code:** Same in core.
- **Acceptance:** Run the three layering tests in vitest. With the path setting blanked and no conf file: the path resolves to `claude` (from `reference.conf`), so no degradation; with a conf file `executable-path = ""` the blank is ignored (explicit blank counts as unset).
- **Owner:** C4
- **Plan status:** Same

### RWR-03 HTTP engine settings for rewrites
- **Feature:** For any engine other than `claude-cli`, the rewrite job uses the timeout `acadus.ai.http.request-timeout-seconds` (default 60) and the output-token cap `acadus.ai.http.max-tokens` (default 400). The OpenAI-compatible engine also reads `acadus.ai.http.base-url` (layered with the Settings **Endpoint**, default empty and deliberately not defaulted to any provider), `acadus.ai.http.model` (layered with Settings **Model**, then `openai/gpt-4o-mini`), `acadus.ai.http.temperature` (default 0.2) and the API key (RWR-13). With neither the Settings endpoint nor `base-url` set, the engine fails the job with a message and the rewrite degrades to substitution with a notification. A local model server needs some non-empty key (for example `ACADUS_API_KEY=ollama`). Retries on 429 and 5xx and key/URL scrubbing are specified in `agents.md`.
- **Kotlin:** `adapters/AiRewriteService.kt`, `settings/AcadusConfig.kt`, `agents/openai/OpenAiCompatibleEngine.kt`
- **Tests:** `OpenAiCompatibleEngineTest`, `AcadusConfigLayeringTest`
- **Strings:** see `agents.md` for the engine's messages
- **VS Code:** Same in core.
- **Acceptance:** With HTTP selected and no endpoint anywhere: the rewrite is a substitution and a notification names the reason. Set the endpoint to a stub server: the request body carries `max_tokens: 400` and `temperature: 0.2`.
- **Owner:** C4
- **Plan status:** Same

### RWR-04 Rewrite job and user message
- **Feature:** The job is role `rewrite`, kind completion (no tools), system prompt = the `rewrite.system` template text with its template reference (id and version) recorded in the job record, limits = timeout and optional `maxOutputTokens`, executable = the CLI path for `claude-cli`. The user message is assembled as lines, each block followed by a blank line: optional "Other tracked values referenced in this text:" plus the value-context lines; optional "Surrounding paragraph (read-only context): <context>"; then "Original sentence: <masked text>", "Old value: <old>", "New value: <new>", and the final line "Rewrite the sentence." (no trailing newline). Status mapping: succeeded gives RWR-06 validation of the reply text; timed out and every other status degrade with the job's error text, or "the rewrite timed out" or "the rewrite request failed" when blank; an exception degrades with its message or "request failed". The job record `.acadus/agent-jobs/<id>.json` is written by the agent layer.
- **Kotlin:** `adapters/ai/AgentJobRewriteBackend.kt`, `adapters/ai/RewriteBackend.kt`, `agents/AgentJob.kt`, `agents/PromptTemplates.kt`
- **Tests:** `PromptTemplatesTest`, `AgentServiceTest`, `PropagationRewriteTest`
- **Strings:** the message lines above (inline)
- **VS Code:** Same in core; the user message must be byte-identical to the Kotlin one for the same inputs, since fixtures with fake engines assert on it.
- **Acceptance:** With a fake engine recording the job: the prompt equals "Original sentence: ...\nOld value: ...\nNew value: ...\nRewrite the sentence." for a plain case, and starts with the "Other tracked values referenced in this text:" block when value context exists.
- **Owner:** C4
- **Plan status:** Same

### RWR-05 Rewrite system prompt and template versioning
- **Feature:** The system prompt is `src/main/resources/prompts/rewrite.system/v1.txt`, selected by `prompts/index.properties` (`rewrite.system=1`). A released template never changes: a new wording is a new `v<n>.txt` and the index line moves. Text rules: change only the wording needed; same tense, voice and style; no unrelated facts changed; no new claims, hedging or commentary; no citations added; return only the passage text; preserve every opaque token of the form `⟦A0⟧` or `«P1»` exactly and in the same relative position; return it unmodified when nothing needs to change.
- **Kotlin:** `agents/PromptTemplates.kt`
- **Tests:** `PromptTemplatesTest`
- **Strings:** `prompts/rewrite.system/v1.txt`
- **VS Code:** Resource copied unchanged into the bundle (rule 7 of the brief), read through the same template loader.
- **Acceptance:** The bundled file is byte-identical to the Kotlin resource (checksum compare); the job record of a rewrite names `rewrite.system` version 1.
- **Owner:** C4
- **Plan status:** Same

### RWR-06 Reply validation and substitution fallback
- **Feature:** `RewriteReplyValidator.validate(reply, masked, old, new)`: the reply is trimmed, one leading and one trailing `"` removed, a leading code fence (``` plus optional language tag and one newline) and a trailing fence removed, trimmed again. Blank gives degraded "model returned empty reply". If the masked input contains the old value as literal text but the reply does not contain the new value, degraded "model omitted the new value" (a macro-bound value is masked, so its absence is legitimate). Every sentinel of the forms `⟦A<digits>⟧` and `«P<digits>»` present in the masked input must appear in the reply, else degraded "model dropped sentinels: <list joined by ', '>". Otherwise proposed with the cleaned reply. `degrade(masked, old, new, reason)` returns the masked text with the first occurrence of the old value replaced by the new one (unchanged when absent) together with the reason. The substitution backend always returns that replacement as a normal proposal (no notification). Degraded outcomes notify once per distinct reason per IDE session (RWR-11).
- **Kotlin:** `adapters/ai/RewriteReplyValidator.kt`, `adapters/ai/SubstitutionBackend.kt`, `adapters/ai/RewriteBackend.kt`
- **Tests:** `RewriteReplyValidatorTest`, `AiRewriteFallbackTest` (`testNoOpRewriteSubstitutesValue`, `testNoOpRewritePreservesNonValueText`, `testNoOpRewriteHandlesNoMatch`)
- **Strings:** the reasons above (inline)
- **VS Code:** Same pure functions and the same test cases.
- **Acceptance:** Reply "```text\nThe score is 0.91.\n```" is accepted as "The score is 0.91."; a reply missing `«P1»` is degraded with "model dropped sentinels: «P1»"; an empty reply is degraded with "model returned empty reply".
- **Owner:** C4
- **Plan status:** Same

### RWR-07 LaTeX protection
- **Feature:** Before the model sees a paragraph, spans are replaced in this order by placeholders `«P1»`, `«P2»`, ... (numbered in replacement order across all patterns): display math environments (`equation`, `align`, `gather`, `multline` with optional `*`, and `displaymath`), `\[ ... \]`, `\( ... \)`, `$ ... $` (not `$$`, not escaped `\$`), cite commands (`\cite`, `\parencite`, `\textcite`, `\autocite`, `\citeauthor`, `\citeyear`, `\citealt`, `\citep`, `\citet`, with optional `[...]` and a brace argument), reference commands (`\ref`, `\eqref`, `\cref`, `\Cref`, `\pageref`, `\autoref`, `\nameref`, `\label`), `\acadusvalue{...}`, and finally any other `\name[opt]{arg}` command with a brace argument. A paragraph that is entirely math (a `$...$` without inner `$`, `\[...\]`, `\(...\)` or one of equation, align, gather, displaymath wrapped around the whole text) is not sent: the old value is replaced by the new one directly. Restore replaces each placeholder by its original text after the model answers. Regex flags: `.` matches newlines in all multi-line patterns.
- **Kotlin:** `engine/latex/LaTeXRewriteProtector.kt`
- **Tests:** `LaTeXRewriteProtectorTest` (all 18 cases)
- **Strings:** n/a
- **VS Code:** Port the regexes verbatim (JavaScript `s` flag for DOTALL; take care that Java `\\[` and look-behind `(?<!\\)` translate exactly); the same 18 tests.
- **Acceptance:** Run the ported `LaTeXRewriteProtectorTest`. A sentence `We get $x$ in \cite{a} and \acadusvalue{acc}.` masks to `We get «P1» in «P2» and «P3».`
- **Owner:** C3
- **Plan status:** Same

### RWR-08 Anchor protection
- **Feature:** HTML-comment anchors matching `<!--\s*/?acadus:[^-]*-->` are replaced by `⟦A0⟧`, `⟦A1⟧`, ... before the model call and restored after. (Markdown support was removed, so these anchors no longer appear in `.tex` files; the code still runs.)
- **Kotlin:** `engine/AnchorProtector.kt`
- **Tests:** covered through `PropagationRewriteTest`; no dedicated class
- **Strings:** n/a
- **VS Code:** Port as is; keep the pass in the pipeline because tests and the sentinel validator still reference it.
- **Acceptance:** `<!--acadus:value id=acc-->92%<!--/acadus:value-->` masks to `⟦A0⟧92%⟦A1⟧` and restores byte for byte.
- **Owner:** C3
- **Plan status:** Same

### RWR-09 `proposeRewrite` pipeline
- **Feature:** `proposeRewrite(sentence, old, new, isLaTeX, paragraph, valueContext)`: (1) for `.tex` text, LaTeX-protect; an entirely math text returns `sentence.replaceFirst(old, new)` without a backend call. (2) Anchor-protect the masked text. (3) The `context` passed to the backend is `paragraph` only when `acadus.ai.context` is `paragraph` and a paragraph was supplied. (4) Resolve and call the backend (RWR-01). (5) A proposed result is used; a degraded result logs and notifies (RWR-11) and uses its substitution text. (6) Restore anchors, then LaTeX placeholders. `isAvailable()` is true for every backend except where the engine check fails; the Kotlin backends all report true (the settings tool reports it as `rewriteBackendAvailable`).
- **Kotlin:** `adapters/AiRewriteService.kt`, `adapters/ai/RewriteBackend.kt`
- **Tests:** `LaTeXRewriteProtectorTest` (`testAiRewriteWithLaTeXProtection`, `testAiRewriteSkipsFullMathSentence`), `AiRewriteFallbackTest`, `PropagationRewriteTest`
- **Strings:** n/a
- **VS Code:** Same in core.
- **Acceptance:** Fully-math input makes no job. A backend returning a sentinel-dropping reply yields the substitution text and one notification.
- **Owner:** C4
- **Plan status:** Same
- **Note for PORT_NOTES:** the only caller that produces rewrites, `PropagationService`, passes the whole paragraph as `sentence` and `paragraph = null`, so `acadus.ai.context = "paragraph"` and the "Surrounding paragraph" block never take effect in the IDE flow (the docs describe sentence versus paragraph context). Port as is.

### RWR-10 Where proposals come from
- **Feature:** After a producer run, for each VALUE artifact whose output hash changed and that had a previous rendered text, a rewrite is attempted for each pre-run binding of that artifact in a `.tex` file: the unit is the paragraph around the macro (blank-line delimited; leading whitespace trimmed), de-duplicated by (file, paragraph start) so two changed values in one paragraph are rewritten once. The value context lists every other `\acadusvalue` id in the paragraph that is also a value of this run, as `- <id>: was <old>, now <new>` for changed ones or `- <id>: <current> (unchanged)`. Each attempt counts in `rewriteAttempts`. A rewrite equal to the original paragraph produces no proposal. A proposal records the binding, the original and proposed paragraph, the manuscript path and the paragraph's start and end offsets. Rewrites are not proposed for propagate-from-outputs, and only `.tex` files are considered.
- **Actions:** Acadus.RegenerateElement, Acadus.RegenerateAllStale
- **Kotlin:** `engine/PropagationService.kt`, `engine/latex/LaTeXBindingParser.kt`, `model/PropagationResult.kt`
- **Tests:** `PropagationRewriteTest` (`testRegenerateProposesRewriteWhenBoundValueChanges`, `testGroundingStaysCleanAfterRewriteBecauseMacroIsUntouched`), `LaTeXPropagationTest`
- **Strings:** value context lines (inline)
- **VS Code:** Same in core (C3 owns the propagation service; this item records its rewrite part).
- **Acceptance:** Two macros in one paragraph both change: one rewrite call, one proposal, and the value context lists the other macro as "was ..., now ...". Change one value whose paragraph does not mention others: no context block.
- **Owner:** C3
- **Plan status:** Same

### RWR-11 Degradation notification
- **Feature:** When a rewrite degrades to substitution, a warning notification (group "Acadus", title "Acadus AI rewrite degraded to substitution", content = the reason) with the action "Open Acadus Settings" is shown. It is shown once per distinct reason per IDE session per project (a set of notified reasons in `AiRewriteService`). The run summary also distinguishes "backend ran with nothing to change" (RWR-18) from "never ran".
- **Kotlin:** `adapters/AiRewriteService.kt`, `ui/AcadusNotifications.kt`
- **Tests:** none
- **Strings:** inline literals (quoted above)
- **VS Code:** `showWarningMessage` with an "Open Acadus Settings" button that opens the Settings UI filtered to `acadus`; same once-per-reason rule held in the workspace container.
- **Acceptance:** Two rewrites in a row failing with the same reason show one notification; a different reason shows a second.
- **Owner:** E1
- **Plan status:** Same

## Configuration (core, C4)

### RWR-12 HOCON layers and caching
- **Feature:** `AcadusConfig` builds its effective configuration as `.acadus/acadus.conf` (project, committed) over `~/.acadus/acadus.conf` (user, found through `user.home`) over the bundled `reference.conf`, resolved with Typesafe Config. The "override only" view (project over user, without `reference.conf`) tells an explicit choice apart from a bundled default. A file that fails to parse is treated as empty (silently). If the project file sets `acadus.ai.http.api-key` the key is dropped from the parsed config and a warning notification is shown (RWR-14). The cache is rebuilt when either file's modification time changes (a missing file counts as 0), or when `invalidate()` clears it (called after knowledge base setup and after the settings tool changes an IDE-scope setting). A change to `.acadus/acadus.conf` also rebuilds the provenance graph (the VFS listener lets that file through). `layered(path, settingsValue)`: an explicit non-blank string in the override view wins; else the non-blank Settings value; else the `reference.conf` string; else empty. Template migration ignores the `acadus.ai` keys. Settings from Settings are the third layer, and the first layer that sets a key wins.
- **Kotlin:** `settings/AcadusConfig.kt`, `startup/AcadusVfsListener.kt`
- **Tests:** `AcadusConfigLayeringTest` (all), `AgentRoleConfigFileTest` (all)
- **Strings:** n/a
- **VS Code:** A HOCON reader in TypeScript with the same layering (spike R2: includes, substitutions and fallback merging must behave as Typesafe on `reference.conf` and the test fixtures; a subset reader is the fallback). The home directory is `os.homedir()`; tests redirect it. The file watcher invalidates the cache and the mtime check stays.
- **Acceptance:** Run the ported layering tests with a temp home. Edit `.acadus/acadus.conf` while the extension runs: the next rewrite uses the new value without a restart. A file with a syntax error acts as if absent.
- **Owner:** C4
- **Plan status:** Same

### RWR-13 `reference.conf` keys and accessors
- **Feature:** Bundled defaults (`src/main/resources/reference.conf`) and typed accessors: `acadus.ai.provider` (`"http"`; values `http`, `claude-cli`, `none`; only an explicit value in a file counts), `acadus.ai.context` (`"sentence"`; or `"paragraph"`; accessor falls back to `"sentence"` on error), `acadus.ai.http.base-url` (`""`), `acadus.ai.http.model` (`"openai/gpt-4o-mini"`), `acadus.ai.http.temperature` (`0.2`), `acadus.ai.http.max-tokens` (`400`), `acadus.ai.http.request-timeout-seconds` (`60`), `acadus.ai.http.api-key` (user file only; not in `reference.conf`), `acadus.ai.claude-cli.executable-path` (`"claude"`), `acadus.ai.claude-cli.model` (`""`), `acadus.ai.claude-cli.request-timeout-seconds` (`60`), `acadus.knowledge-base.path` (`"literature"`, blank falls back to `literature`), and the commented-out `acadus.agents.default-engine` and `acadus.agents.roles.<role>.engine|model` which are read only from the override view (RWR-01). The file also carries the explanatory comments quoted in `docs/ai-rewrites.md`.
- **Kotlin:** `settings/AcadusConfig.kt`, `src/main/resources/reference.conf`
- **Tests:** `AcadusConfigLayeringTest`, `AgentRoleConfigFileTest`
- **Strings:** the comments in `reference.conf`
- **VS Code:** Bundle `reference.conf` unchanged (it is shared config, the file stays HOCON); the TypeScript accessors keep the same names and defaults. The agent-role keys are also documented in `settings.md`.
- **Acceptance:** Every key above resolves to its stated default with no files present; the bundled `reference.conf` is byte-identical to the Kotlin one.
- **Owner:** C4
- **Plan status:** Same

### RWR-14 No API key in the project file
- **Feature:** If `.acadus/acadus.conf` contains `acadus.ai.http.api-key`, Acadus refuses to read it and shows a warning notification (group "Acadus", title "Acadus: api-key found in .acadus/acadus.conf", content "Move the api-key to ~/.acadus/acadus.conf or use the ACADUS_API_KEY environment variable. The project file is committed to git."). The notification fires whenever the config is rebuilt while the key is present.
- **Kotlin:** `settings/AcadusConfig.kt`
- **Tests:** none
- **Strings:** inline literals (quoted above)
- **VS Code:** Same rule and text; `showWarningMessage`.
- **Acceptance:** Put `acadus.ai.http.api-key = "x"` in the project file: the warning appears and a rewrite does not use that key.
- **Owner:** C4
- **Plan status:** Same

### RWR-15 API key resolution and storage
- **Feature:** Resolution order: env `ACADUS_API_KEY`, env `OPENAI_API_KEY` (each non-blank), `acadus.ai.http.api-key` read from the user file only (parsed on its own, no project layer), then the IDE password safe entry service "Acadus", key `acadus.ai.apiKey` (non-blank). `storeApiKey(key)` writes the password-safe entry, and a null or blank key deletes it. The key is never written to a project file or log. The Kotlin settings page fills its password field with the resolved key (from any source, read on a background thread); see Unclear behaviour.
- **Kotlin:** `settings/AcadusConfig.kt`, `settings/AcadusConfigurable.kt`
- **Tests:** none
- **Strings:** n/a
- **VS Code:** `SecretStorage` key `acadus.ai.apiKey`; the same order; a command "Acadus: Set API Key" stores it (Proposed id `acadus.setApiKey`).
- **Acceptance:** With env `ACADUS_API_KEY=a` and `OPENAI_API_KEY=b`: the key is `a`. Remove both and set the user conf key: it is used. Remove that and set the stored key: it is used.
- **Owner:** C4
- **Plan status:** Same

### RWR-16 AI rewrite settings group and Test connection
- **Feature:** Group "AI Rewrite" with **Backend** (Claude CLI, HTTP, None; comment "Recommended: Claude CLI, uses the claude CLI already on this machine. HTTP calls an OpenAI-compatible endpoint. NONE only substitutes values, no rewriting."), and fields shown only for the selected backend: HTTP shows **Endpoint** (comment "Base URL, e.g. https://openrouter.ai/api/v1 or https://api.openai.com/v1"), **Model** ("Model id, e.g. openai/gpt-4o-mini or gpt-4o"), **API Key** ("Stored in the system keychain."), and a **Test connection** button ("Sends a minimal request to verify the base URL, model, and key."); Claude CLI shows **Claude CLI model** ("Model alias or id. Defaults to claude-sonnet-5.") (the CLI path and its Check button moved to the Agents group, `agents.md`). Test connection resolves the endpoint and model through `layered` and the key as typed else stored; if the base URL, model or key is blank it warns "Please fill in the base URL, model, and API key first." (title "Acadus: test connection"); otherwise it POSTs `{"model":"<model>","messages":[{"role":"user","content":"ping"}],"max_tokens":1}` to `<base>/chat/completions` with `Authorization: Bearer <key>` (10 s connect, 15 s read) off the UI thread and shows an info dialog "OK: HTTP <code>" for 2xx, or an error dialog "Error: HTTP <code>" or "Error: <message>". The same group appears in the first-run wizard.
- **Kotlin:** `settings/AiRewriteSettingsGroup.kt`, `settings/AcadusConfigurable.kt`, `ui/AcadusSetupWizardDialog.kt`
- **Tests:** `AgentSettingsPanelTest` (agents part only)
- **Strings:** `settings.aiBackend`, `settings.aiBackend.none`, `settings.aiBackend.jetbrainsAi`, `settings.aiBackend.http`, `settings.httpEndpoint`, `settings.httpModel`; inline comments (quoted above)
- **VS Code:** Settings for backend, endpoint, model and Claude CLI model (see `settings.md`); API key and Test connection as commands (`acadus.setApiKey`, `acadus.testRewriteConnection`, Proposed) with the same messages.
- **Acceptance:** Choose HTTP, leave the endpoint blank, press Test connection: the "Please fill in..." warning. With a stub returning 200: "OK: HTTP 200"; with 401: "Error: HTTP 401".
- **Owner:** E1
- **Plan status:** Same

## Review and apply (extension, E5)

### RWR-17 Rewrite review
- **Feature:** For each proposed rewrite whose proposed text differs from the original, a dialog titled "Proposed Prose Rewrite" (700 by 400) shows a two-sided diff, left "Original", right "Proposed", with buttons **Approve** and **Reject** (help links to the manuscript docs page). Approve applies the rewrite (RWR-19) and counts as approved, Reject counts as skipped. Rewrites are reviewed one by one in the order of the flow's input; there is no hunk-level choice in Kotlin for rewrites (the shared hunk-level review is used by Overleaf pulls, `.bib` conflicts and template migration).
- **Actions:** Acadus.RegenerateElement, Acadus.RegenerateAllStale, Acadus.PropagateFromOutputs
- **Kotlin:** `ui/RewriteApprovalDialog.kt`, `ui/RewriteApprovalFlow.kt`, `actions/RegenerateRunner.kt`
- **Tests:** none
- **Strings:** `rewrite.title`, `rewrite.approve`, `rewrite.reject`
- **VS Code:** The shared review editor (plan: "Review editor"; "Partial accept per hunk" is listed as a new UI), showing original versus proposed with approve and reject; per-hunk choice is Proposed as an improvement and recorded as a deliberate difference if added.
- **Acceptance:** Regenerate a producer whose value changed: a review opens with the old and new paragraph; Approve rewrites the paragraph in `main.tex` and saves it; Reject leaves the file unchanged.
- **Owner:** E5
- **Plan status:** Same

### RWR-18 Flow summary and notifications
- **Feature:** `RewriteApprovalFlow.run(results)`: failed producer results each raise the run-failure notification (specified with the run flow in `running.md`); for successful results all proposals are reviewed (RWR-17). After the loop, if at least one result succeeded, an info notification (group "Acadus") reads "Regenerated <n> producer(s), <m> artifact(s) updated" and then, when proposals exist, ", <k> rewrite(s) proposed", or when none were proposed but attempts were made, ", AI rewrite checked <a> passage(s), no wording change needed" (singular "producer", "artifact", "rewrite", "passage" for 1). The first approval sets the onboarding flag `onboardingApproved` (Get Started step "Approve a rewrite"). `FlowSummary` carries the failure, approved and skipped counts.
- **Kotlin:** `ui/RewriteApprovalFlow.kt`, `ui/AcadusNotifications.kt`, `ui/GetStartedPanel.kt`
- **Tests:** none
- **Strings:** inline literals (quoted above)
- **VS Code:** Same texts in `showInformationMessage`; the onboarding flag is workspace state.
- **Acceptance:** Regenerate with no wording change: "Regenerated 1 producer, 1 artifact updated, AI rewrite checked 1 passage, no wording change needed". With one proposal: "..., 1 rewrite proposed" then the review.
- **Owner:** E5
- **Plan status:** Same

### RWR-19 Applying an approved rewrite
- **Feature:** `tryApplyRewrite(rewrite, replacement = proposed)` runs on the UI thread: the file is found by project-relative path ("project directory not found", "<path> not found", "<path> is not a text file" otherwise). With stored offsets (both non-negative): the document length must cover the end offset ("document changed since rewrite was proposed"), and the text at those offsets must equal the original paragraph ("sentence changed since rewrite was proposed"), then the range is replaced as one undoable command and the document is saved. Without offsets: the first exact occurrence of the original text is replaced ("sentence not found in document" when absent) and saved. A skip raises the warning notification "Rewrite skipped: <reason>" and counts as skipped; the agent tool adds "; regenerate to get a fresh proposal".
- **Kotlin:** `ui/RewriteApprovalFlow.kt`, `ui/AcadusNotifications.kt`, `model/PropagationResult.kt`
- **Tests:** `PropagationRewriteTest`
- **Strings:** inline literals (quoted above)
- **VS Code:** `WorkspaceEdit` with a text document version check, `document.save()`; offsets are UTF-16 code unit offsets in Kotlin and in JavaScript strings, so they carry over unchanged, but a CRLF document must give the same offsets (the Kotlin document model normalizes line endings to `\n`: record the difference and convert offsets when the document uses CRLF).
- **Acceptance:** Approve a rewrite, edit the paragraph before approving a second one on the same file at stale offsets: the second shows "Rewrite skipped: sentence changed since rewrite was proposed" and the file is unchanged.
- **Owner:** E5
- **Plan status:** Same

### RWR-20 Shared hunk-level review panel
- **Feature:** `PartialAcceptDiffPanel` and its dialog are the shared review UI for Overleaf pulls, `.bib` conflicts and template migration. Per candidate file: modified (both sides present) shows an editable current side against a read-only incoming side with the diff viewer's per-hunk transfer arrows, result = the edited current text; added (current missing) and removed (incoming missing) are a checkbox "Add this file" or "Delete this file" over a read-only text view, default unchecked, result = incoming text, or deletion (null), or unchanged; a file the user never opens keeps the default of no change accepted (opt-in per file). Result map: path to final content, null means delete. List prefixes: `[+] ` added, `[-] ` removed, `[~] ` modified. Instruction line above the list (see `overleaf.md`, OVL-16). Dialog title "Acadus: Review Changes", OK "Apply Selected Changes", Cancel "Discard". Nothing is written by the panel itself.
- **Kotlin:** `ui/PartialAcceptDiffPanel.kt`, `ui/PartialAcceptDiffDialog.kt`, `ui/DiffCandidate.kt`
- **Tests:** none
- **Strings:** inline literals (quoted above)
- **VS Code:** The review editor webview (E5) used by five features; the contract is `review(candidates) -> results map | undefined` in `Prompts` (plan: `Prompts.review`).
- **Acceptance:** Open the review with one modified, one added and one removed candidate: the three prefixes appear; accept only the added one: results contain its incoming text, the modified one's current text, and the removed one's current text unchanged.
- **Owner:** E5
- **Plan status:** Same

### RWR-21 Pending rewrites for agents
- **Feature:** When an agent regenerates, proposed rewrites are parked in memory (`AcadusMcpSession`) with ids `rw1`, `rw2`, ... instead of opening dialogs. `apply` writes one (optionally with a replacement text) via RWR-19 and removes it; `discard` removes one, or all with id `all`. Pending rewrites are lost on restart. Only rewrites that change the text are stored.
- **Kotlin:** `mcp/RegenerationToolset.kt`, `mcp/AcadusMcpSession.kt`
- **Tests:** `AcadusMcpOpsTest`, `McpBraveModeTest`
- **Strings:** see `mcp-tools.json`
- **VS Code:** See `agents.md` (propose/apply pairs, confirmation, brave mode).
- **Acceptance:** `agents.md` acceptance for the regeneration toolset.
- **Owner:** E7
- **Plan status:** Same

### RWR-22 Value check against the manuscript (claim grounding)
- **Feature:** `ClaimGroundingService.verifyValues()` lists every binding of a VALUE artifact whose rendered text differs from the artifact's current formatted value as a `GroundingProblem(binding, expected, actual)`. After a rewrite is applied the problem list stays empty because the macro is untouched (the rewrite changes prose, not the macro). It feeds the "Value does not match its source artifact" inspection (`inspection.valueMismatch`). `checkCitations` on the same service delegates to ARS (see `references.md`).
- **Kotlin:** `engine/ClaimGroundingService.kt`, `model/GroundingProblem.kt`
- **Tests:** `ClaimGroundingTest`, `PropagationRewriteTest` (`testGroundingStaysCleanAfterRewriteBecauseMacroIsUntouched`)
- **Strings:** `inspection.valueMismatch`
- **VS Code:** Same in core; diagnostics are specified in `manuscript.md`.
- **Acceptance:** Run the ported `ClaimGroundingTest`; after approving a rewrite, `verifyValues()` returns no problems.
- **Owner:** C3
- **Plan status:** Same

## Unclear behaviour

- `settings/AcadusConfigurable.kt` `loadFromSettings`: the API key field is filled with `resolveApiKey()`, which can come from `ACADUS_API_KEY` or `OPENAI_API_KEY`; the document listener marks the field changed, so pressing Apply can store an environment-supplied key in the password safe. Whether that is intended was not stated.
- `adapters/AiRewriteService.kt` `isAvailable()`: every backend returns true, so the tool field `rewriteBackendAvailable` is always true for backends other than the substitution fallback; whether it is meant to reflect engine availability was not stated.
- `settings/AcadusConfig.kt` `ensureConfigCached`: a conf file that is edited twice within the same filesystem mtime granularity is not reloaded; the Kotlin code accepts that.
- `adapters/AiRewriteService.kt`: the `CLAUDE_CLI` branch ignores `acadus.ai.http.max-tokens`; the HTTP branch applies it to any engine that is not `claude-cli`, including `codex-cli`, whose handling of an output-token cap is specified in `agents.md`.
- The Kotlin `PartialAcceptDiffPanel` offers no way to choose "take the incoming side" for a whole modified file other than transferring all hunks; whether the VS Code review should add a one-click action was not decided.
