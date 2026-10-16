# Changelog

## Unreleased

Model access without the Claude CLI, new model defaults, and a staleness
rule that a model change cannot trigger.

- New `openai-compatible` provider (`provider.kind = "openai-compatible"`)
  for OpenAI, LiteLLM, vLLM, JetBrains Central, and any other
  chat-completions endpoint, built on `requests`. Keys: `base_url`,
  `api_key_env`, `extra_headers`, `timeout_s`, `structured`, `send_effort`.
  Structured output tries `response_format` json_schema, then one tool with
  `tool_choice: "auto"`, then JSON in plain text with one repair turn, and
  remembers the first mode that works per endpoint and model in
  `.acadus-kb/cache/provider-capabilities.json`. Cost comes from `[pricing]`
  or an `x-litellm-response-cost` header. 429 and 5xx are retried with
  `Retry-After`; 401 and 403 stop the stage. The API key never appears in
  logs or errors.
- `--budget-usd` refuses to start, naming the model and the `[pricing]` key
  to add, when `anthropic-sdk` or `openai-compatible` would run a model that
  has no price. The Claude CLI reports its own costs and is unaffected.
- The `anthropic-sdk` provider uses native structured outputs
  (`output_config.format`) and sends the effort as `output_config.effort`. It
  no longer forces `tool_choice`, which Sonnet 5.5 and Opus 5.5 reject with
  a 400, and sends no `thinking` parameter. Its cost is `null` for a model
  missing from `[pricing]`, where it used to assume Sonnet prices. The `sdk`
  extra now requires `anthropic>=1.15`.
- New defaults for new knowledge bases and for keys a config omits: cards,
  light calls, and synthesis use `claude-sonnet-5-5`; Ask uses
  `claude-opus-5-5` (`provider.model_ask`, read by the Ask harness in a later
  release). Per-stage effort keys `effort_card` (high), `effort_light` (low),
  `effort_synth` (medium), and `effort_ask` (high); the older `effort` key
  still applies to cards and synthesis when the new keys are absent. Existing
  `acadus-kb.toml` files keep the models they pin.
- `[pricing]` gains `claude-sonnet-5-5` (2.00/10.00), `claude-haiku-5-5`
  (0.10/0.50), and a corrected `claude-opus-5-5` (4.00/20.00, was 5.00/25.00).
- A model change no longer makes results stale. A stage version is a hash of
  the prompt, the schema, and the code version; each stage record also stores
  the `model` that produced it. Versions written before this change, with
  the model id in the hash, still count as current, so no existing knowledge
  base re-cards. Claim-pair keys follow the same rule.
- `sync --plan` reports `cards_older_model` (a count and the models) and
  `unpriced_models`.
- New `acadus-kb recard (--older-than-model | --only ID... | --all) [--plan]
  [--budget-usd X]` re-cards current cards on purpose.
- `doctor` reports the provider kind. For `openai-compatible` it checks that
  `base_url` answers and that the key variable is set, without printing it.
  It no longer reports the Claude CLI as missing when the provider does not
  use it. `doctor --smoke` makes one structured call for the non-CLI
  providers and records the mode that worked.
- The Docker image takes the build argument `WITH_CLAUDE_CLI` (default `1`);
  `0` leaves out Node.js and the Claude Code CLI.

## 1.1.0 (2026-10-04)

Fixes and additions for running several knowledge bases side by side, as
the Acadus IDE plugin does with one per project.

- The web UI's session cookie is named per port (`acadus_token_<port>`).
  Browsers share cookies across ports, so two servers on 127.0.0.1 used to
  sign each other out. A request is now accepted when any one of its
  cookie or `X-Acadus-Token` header matches, so a stale cookie no longer
  hides a valid header.
- `agent install claude --scope local` registers the MCP server for the
  current directory only, in the user's own Claude Code config, so the
  knowledge base's absolute path is never committed in `.mcp.json`.
- `add --plan` runs the duplicate check and prints how many papers would be
  added and what they would cost, without adding anything.

## 1.0.0 (2026-10-02)

The first release for use across JetBrains Research.

- The pipeline: intake from `inbox/`, `add`, and Zotero; the text ladder;
  one evidence-checked card per paper; the concept and challenge vocabulary
  with promotion and proposals; citations and typed links; "What's new here"
  deltas; concept and challenge synthesis; an incremental SQLite index.
- Completion of candidates at the promotion threshold: a light call drafts
  the definition and parents a well-known concept is missing.
- Challenges promote on a paper that raises, evidences, or reframes them; one
  that only addressing papers support becomes a `promote-challenge` proposal.
- `acadus-kb heal` and the web UI's Source panel for papers without full
  text: retry, a PDF, a DOI, an arXiv id, a PDF URL, or pasted text, with an
  attempt log for every source tried.
- Duplicate checks before anything is added (`add --on-duplicate`, the Drop
  page) and `acadus-kb dedupe` over the library.
- The MCP server, the `acadus-kb` agent skill, `acadus-kb agent install` for
  Claude Code and Codex, and a Claude Code plugin.
- The web UI, with bundled fonts, and a Docker image.
- The documentation and its site.
