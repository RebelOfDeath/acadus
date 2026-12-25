---
title: acadus-kb configuration
order: 430
description: Every key of acadus-kb.toml with its default and meaning, and the environment variables.
section: Literature
---

`acadus-kb.toml` sits at the root of the knowledge base. Every key has a
default, so a file needs only the keys it changes. `acadus-kb init` writes a
starter file with the common ones.

## Knowledge base

| Key | Default | Meaning |
|---|---|---|
| `kb.name` | folder name | Title for the web UI, briefs, and the Quartz home page |
| `kb.shard_papers_by_year` | `false` | Store papers as `papers/<year>/<id>.md` |
| `kb.id` | none | The knowledge base's identifier, `kb-` and 26 characters of Crockford base32 (`0-9`, `a-z` without `i`, `l`, `o`, `u`) from 128 random bits, for example `kb-01jb3k9x4q8m2r7t5v6w0y1z2a`. It names the knowledge base, never its folder, server, or slug, so it survives a move, a rename, and a clone. It is written only when something needs it: `acadus-kb id --create`, or `acadus-kb extensions enable ideation`. `init` does not write one, so a knowledge base that never needs an id keeps its config as it is. The write is committed on its own when the config has no other uncommitted change, since mirrors, the org server, and clones read the committed file. A copy of the folder carries the same id; `acadus-kb id --reset` gives a copy its own, and `doctor` warns when this knowledge base and its upstreams (or two upstreams) report the same one. A mirror made by `pull` carries its upstream's configuration, and `acadus-kb upstreams` shows the id read from it to a knowledge base that enables an extension or has an id of its own |
| `kb.kind` | `personal` | `personal` keeps reading status, notes, and focus concepts in the records and this file. `shared` keeps them per person in an overlay, so records carry no `reading` block and `## Notes` is the team's. A personal knowledge base keeps that state in its records and config (and commits it); a shared one keeps it in the git-ignored `overlay/` folder, or in a server's database. Change the kind with `acadus-kb kind set`, which moves the data; editing the key by hand does not. See [architecture.md](architecture.md#personal-state-and-knowledge-base-kinds) |

## Model provider

`provider.kind` picks how model calls are made.

| Kind | Calls go through | Needs |
|---|---|---|
| `claude-cli` (default) | `claude -p`, one subprocess per call | Claude Code logged in, or `ANTHROPIC_API_KEY` |
| `codex-cli` | `codex exec`, one subprocess per call | The Codex CLI logged in with a ChatGPT plan (`codex login`) or an OpenAI API key |
| `anthropic-sdk` | The Anthropic Messages API, with Message Batches for large backfills | The `sdk` extra (`pip install acadus-kb[sdk]`) and `ANTHROPIC_API_KEY`, or `provider.base_url` and `provider.api_key_env` for a gateway |
| `openai-compatible` | A chat-completions endpoint: OpenAI, a LiteLLM proxy, vLLM, a gateway's OpenAI wire, or any other | `provider.base_url` (or `provider.base_url_env`) and usually an API key |

A gateway's OpenAI wire serves OpenAI models. Claude models, Opus 5.5
for Ask included, are reached through the gateway's Anthropic wire, so a setup
that wants Claude through such a gateway uses `anthropic-sdk` with `provider.base_url_env`
pointing at that URL. Both kinds run cards, the light calls, synthesis, and the
Ask harness.

| Key | Default | Meaning |
|---|---|---|
| `provider.kind` | `claude-cli` | `claude-cli`, `codex-cli`, `anthropic-sdk`, or `openai-compatible` |
| `provider.claude_bin` | `claude` | Path or name of the Claude Code binary (`claude-cli`) |
| `provider.codex_bin` | `codex` | Path or name of the Codex CLI binary (`codex-cli`) |
| `provider.codex_home` | unset | A Codex home for the calls, set as `CODEX_HOME` (`codex-cli`). Unset means your own `~/.codex` login; see [the `codex-cli` provider](#the-codex-cli-provider) |
| `provider.model_card` | `claude-sonnet-5-5` | Model for cards |
| `provider.model_light` | `claude-sonnet-5-5` | Alias adjudication, completion, claim pairing, hygiene |
| `provider.model_synth` | `claude-sonnet-5-5` | Concept state, challenge narratives, deltas, briefs |
| `provider.model_ask` | `claude-opus-5-5` | Model for the Ask harness and for Ask through `codex exec` (`web.ask_engine`, below). Ask through `claude -p` keeps using `model_synth` and `effort`, as before |
| `provider.effort_card` | `high` | Effort for cards: `low`, `medium`, `high`, `xhigh`, or `max`. Without this key the older `provider.effort` applies, then `high` |
| `provider.effort_light` | `low` | Effort for the light calls |
| `provider.effort_synth` | `medium` | Effort for synthesis, deltas, and briefs. Without this key the older `provider.effort` applies, then `medium` |
| `provider.effort_ask` | `high` | Effort for the Ask harness, with `model_ask` |
| `provider.effort` | unset | The effort of releases before the per-stage keys. A config that sets only this key keeps its meaning: it applies to cards and synthesis |
| `provider.send_effort` | `true` | `false` stops `anthropic-sdk` and `openai-compatible` from sending the effort at all |
| `provider.concurrency` | `4` | Card calls at once |
| `provider.retries` | `3` | Attempts per call. `claude-cli` and `codex-cli` retry the process; `openai-compatible` retries a request after a 429, a 5xx, or a network error |
| `provider.retry_backoff_s` | `2` | Base of the exponential backoff between retries |
| `provider.max_budget_usd_per_call` | `0.50` | Passed as `--max-budget-usd` (`claude-cli`); raise it for long papers |
| `provider.isolation` | `auto` | `bare` when `ANTHROPIC_API_KEY` is set, else `safe-mode`. Both keep your own Claude Code customizations out of the calls (`claude-cli`) |
| `provider.max_turns` | `2` | Passed as `--max-turns`; raised by one per retry (up to 4) after `error_max_turns` (`claude-cli`) |
| `provider.timeout_s` | `600` | Per-call timeout |
| `provider.stream` | `true` | `anthropic-sdk` and `openai-compatible` stream the Ask harness's replies so text reaches the page as it is written. `false` sends plain requests. An endpoint that rejects streaming is detected and gets plain requests automatically |
| `provider.max_output_tokens` | `64000` | Output limit per call for `anthropic-sdk` and `openai-compatible`. Thinking tokens count against it, so a card at `effort_card = "high"` needs the room. `anthropic-sdk` streams every request whose limit is above the SDK's non-streaming threshold (21333 tokens, or a model's own lower limit), which includes the default; `openai-compatible` sends it as `max_tokens` or `max_completion_tokens`, whichever the endpoint accepts. An endpoint's 400 that says the value is over the model's limit is retried once with the stated limit (else half, at least 4096) and the working value is remembered per endpoint and model |
| `provider.batch`, `provider.batch_min` | `false`, `20` | Message Batches for cards, with the `anthropic-sdk` provider |
| `pricing."<model>"` | see below | `input` and `output` USD per million tokens, for estimates, budgets, and costs computed by `anthropic-sdk` and `openai-compatible` |

### Models and prices

New knowledge bases start with Sonnet 5.5 for cards, the light calls, and
synthesis, and Opus 5.5 for Ask. `acadus-kb init` writes these into
`acadus-kb.toml`. An existing knowledge base keeps the models its file pins;
a key the file omits takes the default above.

With `provider.kind = "codex-cli"`, the model keys the file omits default to
Codex models instead, since Codex with a ChatGPT login refuses Claude model
ids: `gpt-6-sol` for cards and synthesis, `gpt-6-luna` for the light calls,
and `gpt-6-astra` for Ask. `acadus-kb init --provider codex-cli` writes these
into the file. Run `codex` and type `/model` to see the models your plan offers.

The built-in `[pricing]` table lists these models (USD per million input and
output tokens):

| Model | Input | Output |
|---|---|---|
| `claude-sonnet-5-5` | 2.00 | 10.00 |
| `claude-opus-5-5` | 4.00 | 20.00 |
| `claude-haiku-5-5` | 0.10 | 0.50 |
| `claude-sonnet-5` | 2.00 | 10.00 |
| `claude-opus-5` | 5.00 | 25.00 |
| `claude-haiku-4-5-20251001` | 1.00 | 5.00 |

Add any other model to your own file. A model id with a slash needs quotes:

```toml
[pricing."vendor/custom-model"]
input = 1.0
output = 4.0
```

`sync --plan` estimates a model that is not listed at the Sonnet 5.5 price
and names it under `unpriced_models`. The Claude CLI reports each call's real
cost, so a budget works with any model there. `anthropic-sdk` and
`openai-compatible` (and `codex-cli`) compute cost from this table: a model that is not listed
has no cost (the run log records `null`), and a run with `--budget-usd` and
such a model refuses to start, naming the model and the key to add. With
`openai-compatible`, a LiteLLM proxy's `x-litellm-response-cost` header
supplies the cost of an unlisted model when no budget is set.

### A model change does not make results stale

A stage result counts as stale when its prompt file, its schema, its code
version, or its input text changes. The model id is not part of that check:
changing `provider.model_card` leaves every card current, and `sync --plan`
reports `cards_older_model` (how many cards were made with another model,
and which). Each stage record in a paper's frontmatter stores the `model`
that produced it. To redo cards with the new model on purpose, use
`acadus-kb recard` (see [cli.md](cli.md)). Records written before this rule,
whose version hash included the model id, still count as current.

### The `codex-cli` provider

`codex-cli` runs each call as `codex exec`, so a ChatGPT plan that includes
Codex can build the knowledge base. Log in once with `codex login`; an OpenAI
API key login works too. Each call runs from a fresh temporary directory with
a read-only sandbox, the stage's prompt in place of Codex's own instructions
(`model_instructions_file`), the paper text on stdin, and `--output-schema`
for the reply. Your `config.toml`, exec-policy rules, project `AGENTS.md`
files, hooks, the shell tool, web search, and Codex's other agent features
are switched off for the call.

| Key | Default | Meaning |
|---|---|---|
| `provider.codex_bin` | `codex` | The binary. Tested with Codex CLI 0.157.1 |
| `provider.codex_home` | unset | A separate Codex home, passed as `CODEX_HOME` |
| `provider.timeout_s` | `600` | Per-call timeout |

Codex always adds the global `AGENTS.md` in its home (`~/.codex/AGENTS.md`)
to a call, and has no switch to turn that off. When that file holds coding
instructions you would rather keep out of extraction, give the calls their
own home and log in there once:

```sh
mkdir -p ~/.acadus-kb/codex-home
CODEX_HOME=~/.acadus-kb/codex-home codex login
```

```toml
[provider]
kind = "codex-cli"
codex_home = "~/.acadus-kb/codex-home"
```

`acadus-kb doctor` warns when a global `AGENTS.md` would reach the calls, and
`doctor --smoke` checks whether the model can see it. `--output-schema`
accepts only OpenAI strict schemas, so optional properties are sent as
nullable and the added nulls are removed before the reply is validated, as
with `openai-compatible`. The effort keys are passed as
`model_reasoning_effort`. Codex reports tokens but no cost, so cost comes from
`[pricing]` when the model is listed and is unknown otherwise. With a ChatGPT
login the calls count against the plan's usage limits and are not billed per
token; a usage-limit error stops the stage.

### The `anthropic-sdk` provider

By default the SDK reads its own environment: `ANTHROPIC_API_KEY` (or
`ANTHROPIC_AUTH_TOKEN`) and `ANTHROPIC_BASE_URL`. Three keys override that, for
a gateway with an Anthropic wire:

| Key | Default | Meaning |
|---|---|---|
| `provider.base_url` | unset | The API base URL, passed to the SDK client. Unset means the SDK's own resolution |
| `provider.base_url_env` | unset | Name of an environment variable that holds the URL. Use it when the URL carries a secret (for example `.../wire/<secret>/<agent>/<route>`). The variable wins over `provider.base_url` when it is set; a named variable that is empty and has no `base_url` to fall back on is an error that names it |
| `provider.api_key_env` | unset | Name of the environment variable that holds the key, passed to the SDK client. Unset means `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN` |

`provider.retries`, `provider.max_output_tokens` (default 64000; requests above
21333 tokens are streamed, which the SDK requires), `provider.send_effort`,
`provider.stream`, and `provider.batch*` apply as in the table above. Structured
calls (cards and the other stages) use native structured outputs with the effort
in `output_config.effort`. The Ask harness uses the same client for a tool loop
on Opus 5.5 or Sonnet 5.5: it sends no `thinking` parameter (thinking is always
on for those models), uses `tool_choice: auto` (a forced choice is a 400), puts
the results of parallel tool calls in one user message, and hands the reply's
content blocks back unchanged so thinking blocks keep their signatures.

A base URL can hold a secret, so no output shows more than its scheme, host,
and port. That covers `doctor`, error messages, attempt records and run logs,
and the capability cache for `openai-compatible`. Put such a URL in the
environment and name it with `base_url_env`, so the file you commit never
contains it.

### The `openai-compatible` provider

| Key | Default | Meaning |
|---|---|---|
| `provider.base_url` | none, required unless `base_url_env` gives one | The endpoint's base URL, for example `https://api.openai.com/v1`. Requests go to `<base_url>/chat/completions` |
| `provider.base_url_env` | unset | Name of an environment variable that holds the URL, for a gateway whose URL contains a secret (some gateways put one in the path). The variable wins over `base_url` when set. Only scheme, host, and port are ever shown in output |
| `provider.api_key_env` | `OPENAI_API_KEY` | Name of the environment variable that holds the key. The key goes only in the `Authorization: Bearer` header. It is never written to a log or an error message |
| `provider.extra_headers` | `{}` | A table of extra request headers, for a gateway that wants its own token or routing header. Values are also kept out of errors |
| `provider.timeout_s` | `600` | Read timeout per request |
| `provider.structured` | `auto` | `auto`, `json_schema`, `tool`, or `text` (below) |
| `provider.send_effort` | `true` | Send `reasoning_effort` |

Structured output is a ladder, tried from the strongest guarantee down:

1. `json_schema`: `response_format` with `type: json_schema` and `strict:
   true`. Strict mode wants `additionalProperties: false` and every property
   required. A schema with optional properties is sent as a transformed copy
   in which they are required and nullable, and the nulls are removed from the
   reply. A schema that cannot be expressed this way (an object without
   declared properties) skips this rung.
2. `tool`: one function whose parameters are the schema, with `tool_choice:
   "auto"` and an instruction to call it. A forced `tool_choice` is never
   sent, because Sonnet 5.5 and Opus 5.5 answer it with a 400.
3. `text`: the schema goes in the system prompt, and the JSON is taken from
   the reply, including a fenced block or an object inside prose.

In every rung the result is validated against the original schema, and an
invalid reply gets one repair turn that quotes the validation error. With
`structured = "auto"`, an HTTP 400 or 422 moves to the next rung, and the
first rung that works for an (endpoint, model) pair is remembered in
`.acadus-kb/cache/provider-capabilities.json`, so the next calls start there.
Delete the file, or run `doctor --smoke`, to probe from the top again. The
other three values pin one rung and never fall back.

`reasoning_effort` is sent with the stage's effort. If the endpoint answers
400 and names that field, the call is retried once without it, and the
choice is remembered. A 400 that asks for `max_completion_tokens` in place
of `max_tokens` is handled the same way. Calls that fail with 429, 5xx, or a
network error are retried up to `provider.retries` times, waiting for the
`Retry-After` header when there is one (at most 120 seconds). A 401 or 403
is fatal: the stage starts no further calls and the sync ends as `partial`.

Cost per call comes from `[pricing]` when the model is listed, otherwise from
an `x-litellm-response-cost` response header, otherwise it is unknown. Input
tokens that the endpoint reports as cached are counted at the input price.

See [getting-started.md](getting-started.md#running-without-claude-code) for
worked examples.

## Cards and the evidence check

| Key | Default | Meaning |
|---|---|---|
| `card.max_input_tokens` | `60000` | Text budget per card; longer papers keep whole sections up to it |
| `card.evidence_ratio` | `0.90` | Fuzzy threshold for finding a quote in the text |
| `card.max_rejected_fraction` | `0.40` | Above this share of rejected quotes, the card is retried once |
| `card.expected_output_tokens` | `3000` | Output size assumed by cost estimates |
| `card.on_text_change` | `verify` | What happens to a paper's card when its text changes (a new arXiv version replaced the old text). `verify`: keep the card when at least `card.evidence_ratio` of its quotes are in the new text (and there is at least one quote); otherwise card the paper again. `ask`: file a `reuse-card` proposal and wait for your decision. `recard`: always card again, as releases before the paper cache did. Needs no cache backend; see [paper-cache.md](paper-cache.md#your-own-card-when-the-text-changes) |

## The paper cache

Off by default. See [paper-cache.md](paper-cache.md) for what a record stores,
exact and near hits, and the policies.

| Key | Default | Meaning |
|---|---|---|
| `cache.backend` | `none` | `none`, `folder`, or `server`. With `none` the card stage behaves as it did before the cache existed. A knowledge base that the org server hosts uses the server's cache whatever this says |
| `cache.path` | `""` | The folder backend's directory, shared by every knowledge base that names it. `~` is expanded; a relative path is relative to the knowledge base |
| `cache.url` | `""` | The server backend: the org server's base URL. `https://` only, except for a loopback address |
| `cache.token_env` | `""` | The server backend: the name of the environment variable that holds a personal access token (`ACADUS_TOKEN` when empty). The token is never read from the config file |
| `cache.publish` | `true` | Publish the cards this knowledge base pays for (only when a backend is set) |
| `cache.near_hit` | `ask` | `ask`: a near hit becomes a `reuse-card` proposal and the paper waits. `verify`: a near hit that shares a work id with the paper and keeps at least `card.evidence_ratio` of its quotes is reused automatically, any other becomes a proposal. `off`: no near hits. A paper's own card when its text changes follows `card.on_text_change` instead |
| `cache.near_hit_jaccard` | `0.80` | Estimated text similarity at or above which a cached record is a near hit without a matching id or title |

## Upstreams

Other knowledge bases this one reads next to its own. See
[federation.md](federation.md) for pulling, layers, and your state on an
upstream's papers.

```toml
[[upstreams]]
name = "hall"
url = "https://kb.example.org/kb/hall"
token_env = "ACADUS_HALL_TOKEN"

[[upstreams]]
name = "lab"
path = "../lab-kb"
max_mb = 100

[federation]
upstreams_max_mb = 500
```

| Key | Default | Meaning |
|---|---|---|
| `upstreams[].name` | required | The layer's name: lower-case letters, digits, hyphens, and underscores, at most 40. `local` and `all` are reserved. It names the mirror folder and the SQL schema `up_<name>` |
| `upstreams[].url` | | A hosted knowledge base's URL. The snapshot is `<url>/api/snapshot`. No credentials, query, or fragment in the URL; plain `http` only for a loopback address |
| `upstreams[].path` | | A local folder that holds a knowledge base, relative to this one or absolute. Exactly one of `url` and `path` |
| `upstreams[].token_env` | none | The name of the environment variable that holds the access token (sent as `Authorization: Bearer`). The token is never stored |
| `upstreams[].max_mb` | `federation.upstreams_max_mb` | Size cap for this upstream's snapshot, as downloaded and as unpacked |
| `federation.upstreams_max_mb` | `500` | The default size cap, in megabytes |

## Mappings

Vocabulary mappings to the entries of upstreams; see
[vocabulary.md](vocabulary.md).

```toml
[mappings]
auto = true
auto_budget_usd = 0.25
min_confidence = 0.5
candidates = 8
batch = 30
prefix = ""
license = "https://w3id.org/sssom/license/unspecified"
```

| Key | Default | Meaning |
|---|---|---|
| `mappings.auto` | `true` | After `acadus-kb pull` fetched something new from an upstream, run `mappings suggest` for it: lexical matches are free, and the model calls are light ones. `false` leaves suggestions to the command. `pull --offline` never suggests |
| `mappings.auto_budget_usd` | `0.25` | The most that the run after a pull may spend, for each upstream the pull fetched |
| `mappings.min_confidence` | `0.5` | The model's matches below this confidence are dropped |
| `mappings.candidates` | `8` | Upstream entries shown to the model with each of yours |
| `mappings.batch` | `30` | Entries per model call, at most 30 |
| `mappings.prefix` | the knowledge base name | The CURIE prefix for your entries in an SSSOM export (a challenge adds `-challenge`) |
| `mappings.license` | `https://w3id.org/sssom/license/unspecified` | The `license` in the SSSOM header, which the format requires. The default is SSSOM's placeholder for an unspecified license |

The `map` stage that makes the suggestions uses `provider.model_light` at
`provider.effort_light`, like the other light calls. `resolve.fuzzy_accept` is
also the label similarity at which a lexical match becomes an `exactMatch`.

## Vocabulary

| Key | Default | Meaning |
|---|---|---|
| `promotion.min_papers` | `2` | Distinct supporting papers (by text) a candidate needs |
| `promotion.complete` | `true` | Draft missing definitions, parents, and scopes for candidates at the threshold, inside every sync |
| `promotion.challenge_stances` | `["raises", "evidences", "reframes"]` | Stances that state a challenge as a problem; a challenge with none of them waits for review |
| `resolve.fuzzy_cutoff`, `resolve.fuzzy_accept` | `0.85`, `0.92` | Near-miss floor and automatic alias threshold |
| `resolve.adjudicate` | `true` | The once-per-sync alias review call |
| `resolve.adjudicate_neighbors` | `10` | Registry entries shown per candidate in that call |
| `hygiene.fuzzy_review` | `0.80` | Label similarity that marks a pair for review |
| `hygiene.cooccurrence_review`, `hygiene.cooccurrence_min_shared` | `0.60`, `5` | Paper-overlap Jaccard and minimum shared papers |
| `hygiene.split_above` | `150` | Paper count that triggers a split proposal |
| `hygiene.pending_ttl_days` | `180` | Age after which a single-paper candidate may be retired |

## Synthesis and delta

| Key | Default | Meaning |
|---|---|---|
| `synthesis.auto` | `true` | Synthesis inside `sync` |
| `synthesis.concept_threshold_step` | `5` | Paper-count step that triggers concept synthesis |
| `delta.auto` | `true` | The delta stage for papers added later |
| `delta.min_existing` | `3` | Carded papers the knowledge base needs before deltas run |
| `delta.neighbours` | `8` | Neighbours a new paper is compared with |

## Reading queue

| Key | Default | Meaning |
|---|---|---|
| `queue.w_cited_by_read` | `3.0` | Weight per read paper citing it |
| `queue.w_typed_mention_by_read` | `2.0` | Weight per read paper with a typed edge to it |
| `queue.w_focus_overlap` | `1.5` | Weight per concept inside `focus.concepts` or below them |
| `queue.w_recency`, `queue.recency_years` | `1.0`, `5` | Linear recency over this horizon |
| `queue.include_external` | `true` | List cited papers the knowledge base lacks |
| `focus.concepts` | `[]` | Concept slugs the queue favours. In a shared knowledge base this key is empty and each person's focus concepts live in their overlay; manage either with `acadus-kb focus` |

## Sources and acquisition

| Key | Default | Meaning |
|---|---|---|
| `sources.email` | `""` | Contact sent to Crossref, OpenAlex, and Unpaywall (Unpaywall needs it) |
| `sources.bibtex.reading_status_field` | `readstatus` | BibTeX field read as the reading status |
| `sources.bibtex.default_status` | `unread` | The reading status of a `.bib` entry that has no such field |
| `sources.zotero.enabled` | `false` | Include Zotero in every sync |
| `sources.zotero.mode` | `local` | `local` (read-only SQLite) or `api` |
| `sources.zotero.library` | `user` | `user` or `group:<id>` |
| `sources.zotero.data_dir` | `~/Zotero` | Local mode only |
| `sources.zotero.user_id`, `sources.zotero.api_key_env` | `""`, `ZOTERO_API_KEY` | API mode |
| `sources.zotero.collections` | `[]` | Restrict to these collection names or keys; changing the list rescans from the start |
| `sources.semantic_scholar.api_key_env` | `SEMANTIC_SCHOLAR_API_KEY` | The environment variable that holds an optional Semantic Scholar API key. Keyless requests share one rate limit with everybody |
| `sources.openalex.api_key_env` | `OPENALEX_API_KEY` | The environment variable that holds an optional OpenAlex API key. Without one, the reference lists of new papers draw on a small daily budget that everyone on your network shares |
| `acquire.unpaywall` | `true` | Try Unpaywall for papers with a DOI |
| `acquire.publisher_proxy` | `""` | URL template with `{doi}` and `{url}`, for example `https://proxy.example.edu/login?url={url}` |
| `acquire.publisher_headers` | `{}` | Extra headers (cookies) for the proxy |
| `acquire.timeout_s` | `60` | Download timeout |
| `network.offline` | `false` | Same as `--offline` everywhere |
| `network.user_agent` | `acadus-kb/1.0 (+https://github.com/RebelOfDeath/acadus)` | The `User-Agent` of lookups and downloads, with ` mailto:<sources.email>` appended when that is set. Requests to upstreams and the paper cache server send it too |

## Extensions

| Key | Default | Meaning |
|---|---|---|
| `extensions.enabled` | `[]` | The extensions this knowledge base uses, by name, in the order their tools are offered. `acadus-kb extensions enable NAME` and `disable NAME` edit it. A name that is not installed, or whose version range excludes this acadus-kb, is skipped and reported by `doctor` |
| `<name>.*` | the extension's defaults | An enabled extension reads its own settings from a table named after it, for example `[ideation]`. Its defaults apply under any key the table leaves out. An extension's model stages take `model` and `effort` keys there and fall back to a `provider` key (for example `model_synth`) |

### Ideation

The `[ideation]` table, read when the [ideation extension](ideation.md) is enabled. Every key is optional. A budget key is a finite number of dollars, 0 or more, and a boolean key is a TOML `true` or `false`: a string such as `"false"`, a number, NaN, infinity, or a negative budget is an error that names the key. A caller's `--budget-usd` (or a route's or a tool's `budget_usd`) lowers the budget key and never raises it; the smallest of the caller's, the key's, and the server's ceiling applies.

| Key | Default | Meaning |
|---|---|---|
| `ideation.model` | the Ask model | The model that answers in a conversation (`ideation.converse`). Left out, it is what Ask uses on the same engine: `provider.model_ask` for the harness and `codex exec`, `provider.model_synth` for `claude -p` |
| `ideation.effort` | the Ask effort | The reasoning effort of the reply. Left out, `provider.effort_ask` (or `provider.effort` for `claude -p`) |
| `ideation.model_extract` | `provider.model_light` | The model that draws questions, ideas, hypotheses, assumptions, and decisions out of a turn (`ideation.extract`), and judges new claims in the re-check (`ideation.recheck`) |
| `ideation.effort_extract` | `provider.effort_light` | Its reasoning effort |
| `ideation.context_turns` | `20` | How many earlier turns of the session the reply sees, most recent last, and how many a recap reads (the last 20 when this is 0). The extraction always sees up to 4 |
| `ideation.turn_budget_usd` | `0.50` | The cap on one turn: the reply and the extraction together, as far as the engine can enforce it (the harness checks after each model turn, so the last turn can overshoot; `claude -p` gets `--max-budget-usd`; `codex exec` has no budget flag and is limited by `web.ask_max_turns` and `web.ask_timeout_s`). The extraction is skipped, with a note, when the reply used the cap or the rest cannot cover the call. On a hosted knowledge base it is held to the server's `limits.ask_budget_usd` |
| `ideation.recheck` | `false` | When `true`, a sync that brings new papers asks the light model whether their claims support, contest, or extend your active and draft ideas, and files `ideation-ground` proposals. Left `false`, the sync only lists the lexical candidates in its summary, which costs nothing |
| `ideation.transcript_max_mb` | `5` | The largest transcript file `transcript import` accepts, in megabytes |
| `ideation.transcript_max_turns` | `5000` | The most turns a transcript may have after cues of one speaker are merged |
| `ideation.transcript_max_turn_chars` | `20000` | The longest a turn may be at import: a run of cues by one speaker longer than this becomes several turns of that speaker, cut after a sentence end or at whitespace |
| `ideation.transcript_batch_turns` | `30` | Turns per batch in `transcript extract` and in the model redaction pass; each extraction batch repeats the last 3 turns of the one before |
| `ideation.transcript_budget_usd` | `2.00` | The default `--budget-usd` of `transcript extract` and of `transcript suggest-redactions --model`: a batch the rest of it cannot cover is not started. On a hosted knowledge base it is held to the server's `limits.ask_budget_usd` |
| `ideation.transcript_redact_model` | `false` | When `true`, `transcript suggest-redactions --model` may ask the light model (`ideation.redact`, which uses `model_extract` and `effort_extract`) for more spans to redact. It sends the transcript text to the model provider, with your accepted redactions applied and dropped turns left out, and only adds suggestions, so it is off unless you turn it on |
| `ideation.recheck_budget_usd` | `0.25` | The most one sync spends on the re-check, held to what is left of the sync's own `--budget-usd` and, on a hosted knowledge base, to `limits.ask_budget_usd` |
| `ideation.recap_budget_usd` | `0.10` | The most one session recap (`ideation.recap`, which uses `model_extract` and `effort_extract`) may cost. A call the budget cannot cover is not made. On a hosted knowledge base it is held to `limits.ask_budget_usd` |
| `ideation.extract_timeout_s` | `300` | How long each attempt of an extraction call (a turn's, a transcript batch's, the model redaction pass) may take (`provider.timeout_s` for that call). The session's turn lock counts it, with the Ask timeout and a minute's margin, as the whole turn's time limit |
| `ideation.recap_timeout_s` | `300` | The same for the recap call |
| `ideation.reply_lock_wait_s` | `120` | How long a turn waits for the writer lock to store the reply it paid for, before it keeps the reply in `.acadus-kb/ideation/pending/` for the next write to the session |
| `ideation.max_turn_chars` | `8000` | The longest turn accepted (the command line, MCP, and the web page) |
| `ideation.max_seed_chars` | `8000` | The longest seed (opening context) a session may be started with (the command line, MCP, and the web page) |
| `ideation.get_turns` | `40` | How many turns `get` on a session returns (the last ones); the whole record is the resource `kb://sessions/<id>.md` |

A knowledge base that enables nothing is unaffected by the extensions installed next to it.

## Index

| Key | Default | Meaning |
|---|---|---|
| `index.fulltext` | `true` | Index the cached full text of each paper in chunks, which `search` reads along with the records. Switching it rebuilds the index on the next read |
| `index.chunk_chars` | `2000` | The size a text chunk stays near: chunks start at headings and break at paragraph ends. Applies to papers indexed after the change; `acadus-kb reindex` rebuilds all |

## Git, validation, and the web UI

| Key | Default | Meaning |
|---|---|---|
| `team.mode` | `solo` | `solo` commits to the current branch; `pr` pushes a branch and opens a pull request |
| `team.auto_commit`, `team.remote`, `team.base_branch` | `true`, `origin`, `main` | Git behaviour after a sync |
| `validate.max_attempts` | `5` | Failed gates in a row before `sync` refuses to run |
| `web.ask_engine` | `auto` | What answers Ask, in the web page and in `acadus-kb ask`. `auto` uses `claude -p` with `provider.kind = "claude-cli"`, `codex exec` with `"codex-cli"`, and the harness otherwise. `claude-cli` and `codex-cli` always run that CLI (which needs its own login, whatever `provider.kind` says). `harness` always runs the agent harness, and is an error with either CLI provider because neither has a chat API |
| `web.ask_budget_usd` | `1.00` | Spend cap per question. With `claude -p` it is `--max-budget-usd`. The harness checks it after each model turn, so one turn can overshoot. Through `anthropic-sdk` and `openai-compatible` it needs `provider.model_ask` under `[pricing]`; without a price the question is refused with a message naming the key to add |
| `web.ask_max_turns` | `16` | Model turns per question. When the harness reaches the limit it returns whatever the model had written, with a note, instead of failing. `codex exec` has no turn limit of its own, so a Codex run is stopped after this many tool calls |
| `web.ask_timeout_s` | `600` | Wall-clock limit per question for the harness, also enforced while text streams. The partial answer is kept, with a note |

## Environment variables

| Variable | Meaning |
|---|---|
| `ACADUS_KB_ROOT` | The knowledge base, for commands run elsewhere |
| `ACADUS_WEB_TOKEN` | The web UI's access token |
| `ACADUS_MCP_TOKEN` | The access token for `serve mcp --http` (see [mcp.md](mcp.md#over-http)) |
| The variable named by an upstream's `token_env` | The access token for that upstream, for `pull` and the web UI's Pull button |
| `ACADUS_USER` | The email `--user` defaults to: whose reading state and notes `mark`, `get`, `queue`, `add`, `sync`, and `serve` use in a shared knowledge base. A personal knowledge base ignores it |
| `ACADUS_DISPLAY_ROOT` | The path the web UI shows (useful in a container) |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL` | Model credentials and an optional gateway; with `ANTHROPIC_API_KEY` set, `claude-cli` calls run with `--bare`. `anthropic-sdk` reads them unless `provider.api_key_env`, `provider.base_url`, or `provider.base_url_env` say otherwise |
| `OPENAI_API_KEY` | The key for `openai-compatible` (the name is `provider.api_key_env`) |
| `ZOTERO_API_KEY` | Zotero API mode (the name is `sources.zotero.api_key_env`) |
