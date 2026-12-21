---
title: Getting started with acadus-kb
order: 410
description: Installing acadus-kb, creating a knowledge base, adding papers, syncing, and connecting an agent.
section: Literature
---

This page takes you from nothing to a knowledge base you can query, in about
fifteen minutes plus the time the first cards take.

## 1. Install

You need Python 3.12 or later, git, and the
[Claude Code](https://code.claude.com) CLI (version 2.1.274 or later).

```sh
uv tool install acadus-kb
acadus-kb --version
```

`pipx install acadus-kb` and `pip install acadus-kb` work the same way.

Model calls go through `claude -p`. Either log in once with `claude auth
login`, or set `ANTHROPIC_API_KEY` (and `ANTHROPIC_BASE_URL` for a gateway).
With an API key set, calls run with `--bare`, which keeps your own Claude Code
settings, hooks, and `CLAUDE.md` out of the extraction context. Without the
Claude CLI, see [Running without Claude Code](#running-without-claude-code).

## 2. Create a knowledge base

```sh
acadus-kb init ~/research/code-translation --name "Code translation"
cd ~/research/code-translation
acadus-kb doctor
```

`init` writes `acadus-kb.toml`, the folders, the prompts and schemas the
stages use, and a git repository with a first commit. `doctor` checks the
provider (for `claude-cli`: the `claude` binary, its version and
authentication, and the context isolation mode; for `codex-cli`: the `codex`
binary, its version and login, and whether a global `AGENTS.md` reaches the
calls; for `openai-compatible`: the
endpoint and the key), the Python dependencies, and, when enabled, the Zotero
paths. `doctor --smoke` also makes a few small real calls (a few cents): four
for the Claude CLI contract the cards need, three for the Codex CLI, or one
structured call for the other providers, which also records the
structured-output mode that worked.

Set a contact email so Crossref, OpenAlex, and Unpaywall answer politely
(Unpaywall requires one):

```toml
# acadus-kb.toml
[sources]
email = "you@example.org"
```

## 3. Add papers

Any mix of these works:

```sh
cp ~/Downloads/*.pdf inbox/                       # PDFs and .bib files in inbox/
acadus-kb add 10.1145/3597503.3639226             # a DOI
acadus-kb add 2308.10620 https://example.org/a.pdf  # an arXiv id, a URL
acadus-kb add refs.bib reading-list.txt           # BibTeX, or a file with one id per line
```

`add` runs the pipeline for those items right away. Files in `inbox/` wait
for the next `sync`. Before `add` writes anything, it checks each item
against the library; if one likely duplicates a paper you have, it asks
whether to skip it, attach it to the existing paper, or add it anyway. Pass
`--on-duplicate skip|attach|add` to decide up front.

## 4. Sync

```sh
acadus-kb sync --plan     # papers to intake, texts to fetch, cards to compute, estimated cost
acadus-kb sync
```

A sync runs every stage over whatever is new or stale: intake, acquire,
card, resolve, link, delta, synthesize, and index. A card cost about $0.25
with Sonnet 5 at medium effort when this was measured for v1; the defaults
are now Sonnet 5.5 at high effort, so read the plan's estimate, which is
calibrated against the costs earlier runs recorded. `--budget-usd 5` stops starting model calls once five dollars
are spent. Every run writes a log under `.acadus-kb/runs/` with the cost of
each call and every quote the evidence check rejected.

With `team.auto_commit = true` (the default), each sync ends with a commit,
so `git log` is the history of your knowledge base.

## 5. Look at what you have

```sh
acadus-kb serve web --open           # the web UI
acadus-kb search "functional equivalence"
acadus-kb challenges --status open
acadus-kb contradictions
acadus-kb queue                      # what to read next, and why
acadus-kb get pan2024losttranslation-crf7kd --format md
```

Or open the folder as an Obsidian vault: every record is Markdown with
wikilinks between papers, concepts, and challenges.

## 6. Connect your agent

```sh
acadus-kb agent install claude      # or: codex
```

Then ask Claude Code or Codex about your papers. See [agents.md](agents.md).

## Running without Claude Code

The Claude CLI is the default, and nothing else needs to be installed for it.
To use another route to a model, set `provider.kind` in `acadus-kb.toml`.
`openai-compatible` works with any endpoint that speaks the OpenAI
chat-completions wire. `anthropic-sdk` calls the Anthropic Messages API, either
directly (`pip install acadus-kb[sdk]` and `ANTHROPIC_API_KEY`) or through a
gateway you name with `provider.base_url`.

The two kinds are not interchangeable on every gateway. A gateway's
OpenAI wire may serve OpenAI models (the `gpt-5` family and similar) while
Claude models, Opus 5.5 for Ask included, are reached through its Anthropic
wire, which is the `anthropic-sdk` kind. Pick the kind by the model family you
want, and use the other wire for the other family. Card calls, light calls,
synthesis, and the Ask harness all run on either kind.

Each example below sets the endpoint, the name of the environment variable
that holds the key, and the models. The key itself stays in the environment.
A gateway URL may contain a secret path segment (`.../wire/<secret>/<agent>/<route>`),
so keep it out of the file: `base_url_env` names an environment variable that
holds the URL. acadus-kb shows only the scheme, host, and port of a base URL,
in `doctor`, in errors, in run logs, and in the capability cache.

**A gateway with an Anthropic wire** (Claude models; ask the gateway's
administrators for the Anthropic URL and a key):

```toml
[provider]
kind = "anthropic-sdk"
base_url_env = "GATEWAY_ANTHROPIC_URL"     # the full URL, secret segment included
api_key_env = "GATEWAY_API_KEY"
model_card = "claude-sonnet-5-5"
model_light = "claude-sonnet-5-5"
model_synth = "claude-sonnet-5-5"
model_ask = "claude-opus-5-5"
```

Anthropic Python SDK 1.x sends the key in the `x-api-key` header and 2.x sends it as `Authorization: Bearer <key>`. A gateway must accept the form of the SDK version that is installed.

**A gateway with an OpenAI wire** (OpenAI models):

```toml
[provider]
kind = "openai-compatible"
base_url_env = "GATEWAY_OPENAI_URL"
api_key_env = "GATEWAY_API_KEY"
model_card = "gpt-5.5"
model_light = "gpt-5.5"
model_synth = "gpt-5.5"
model_ask = "gpt-5.5"

[pricing."gpt-5.5"]               # USD per million tokens; copy the current prices from the gateway
input = 1.25
output = 10.0
```

**A LiteLLM proxy** (the model names are the ones the proxy's config
defines; add a `[pricing]` entry for each, or the proxy's cost header is
used when no budget is set):

```toml
[provider]
kind = "openai-compatible"
base_url = "http://localhost:4000/v1"
api_key_env = "LITELLM_API_KEY"
model_card = "sonnet"
model_light = "sonnet"
model_synth = "sonnet"
model_ask = "sonnet"

[pricing."sonnet"]
input = 2.0
output = 10.0
```

**OpenAI:**

```toml
[provider]
kind = "openai-compatible"
base_url = "https://api.openai.com/v1"      # api_key_env defaults to OPENAI_API_KEY
model_card = "gpt-5"
model_light = "gpt-5-mini"
model_synth = "gpt-5"
model_ask = "gpt-5"
effort_card = "medium"

[pricing."gpt-5"]                 # USD per million tokens; copy the current prices from OpenAI
input = 1.25
output = 10.0

[pricing."gpt-5-mini"]
input = 0.25
output = 2.0
```

Check the setup before the first sync:

```sh
export GATEWAY_API_KEY=...        # whichever variable api_key_env names
acadus-kb doctor                  # the endpoint answers; the key is set (its value is never printed)
acadus-kb doctor --smoke          # one small call; reports and remembers the structured-output mode
acadus-kb sync --plan
```

Check the prices in the examples against your provider's list. A model that is not under `[pricing]` runs without a cost figure,
and `--budget-usd` refuses to start with it. How the structured-output modes
and the other `provider.*` keys work is in
[configuration.md](configuration.md#the-openai-compatible-provider), and
[troubleshooting.md](troubleshooting.md#model-calls) covers the errors.

### Codex with a ChatGPT plan

A ChatGPT plan that includes Codex can run every stage through the Codex CLI:

```sh
npm install -g @openai/codex
codex login
acadus-kb init ~/research/code-translation --provider codex-cli
acadus-kb doctor
```

`--provider codex-cli` writes `provider.kind = "codex-cli"` and the Codex
models: `gpt-6-sol` for cards and synthesis, `gpt-6-luna` for the light calls,
and `gpt-6-astra` for Ask. For an existing knowledge base, set
`kind = "codex-cli"` under `[provider]` and delete the `model_*` keys, or set
them to models your plan offers. Ask runs through `codex exec` with the
knowledge base's MCP server. The calls count against the plan's usage limits;
Codex reports no cost, so `--budget-usd` needs the models under `[pricing]`.
`doctor` warns when your `~/.codex/AGENTS.md` would reach the calls, and
[configuration.md](configuration.md#the-codex-cli-provider) shows how to give
them a separate Codex home.

### Ask without Claude Code

With `anthropic-sdk` or `openai-compatible`, Ask runs in acadus-kb's own agent
harness (with `codex-cli` it runs through `codex exec`, above): a loop that gives the model the same read tools the MCP server offers
(`search`, `get`, `neighbors`, `path`, `challenges`, `contradictions`,
`timeline`, `queue`, `sql`) and runs them in process. It uses `provider.model_ask`
at `provider.effort_ask`, and it needs that model under `[pricing]`, because
`web.ask_budget_usd` caps the spend. `acadus-kb ask "<question>"` and the web
page choose the engine the same way; see [web-ui.md](web-ui.md#ask) and
[cli.md](cli.md).

```sh
acadus-kb ask "Which papers disagree about review latency?"
```

## Zotero

acadus-kb reads Zotero, never writes to it. The local mode reads
`~/Zotero/zotero.sqlite` read-only, so Zotero may stay open:

```toml
[sources.zotero]
enabled = true
mode = "local"                     # or "api" with user_id and ZOTERO_API_KEY
collections = ["Thesis/Reading"]   # names or collection keys; empty means the whole library
```

Each sync then picks up items added or changed since the last one, with
their PDFs. A paper's `source_ids.zotero` is its Zotero item key, which
zotero-mcp uses too.

## The daily loop

1. Drop new PDFs on the web UI's Drop page, or let Zotero feed the sync.
2. Read Today: what to read next, which challenges moved, what waits for you.
3. Decide proposals on Review: merges, aliases, duplicates, challenge status.
4. Fix papers without full text from the Papers view's "needs attention"
   filter (see [web-ui.md](web-ui.md#healing-a-paper)).
5. Mark what you read (`acadus-kb mark <id> read`, or the paper page), and
   write your own notes under `## Notes` in the paper's file.

## Upgrading from 1.x

Version 2.0 adds the org server, subscriptions, the paper cache, vocabulary
mappings, and contributions (see [Teams](teams.md)). None of them is on until you
configure it, and a knowledge base that does not use them works as before.
The changes you may notice on a knowledge base that stays local:

- **Existing knowledge bases open unchanged.** There is no migration. Your
  records, registry, and `acadus-kb.toml` are read as they were, and
  `kb.kind` defaults to `personal`, which keeps reading status, notes, and
  focus concepts in the records as before.
- **Model pins in your `acadus-kb.toml` stay.** A file written by 1.x names
  `claude-sonnet-5` for cards, light calls, and synthesis, and
  `effort = "medium"`, and both keep applying. A key your file does not set
  takes the new default (below). Check the cost of that with `acadus-kb sync
  --plan` before the next sync.
- **New knowledge bases default to Sonnet 5.5 and Opus 5.5.** `init` writes
  `claude-sonnet-5-5` for cards, light calls, and synthesis, `claude-opus-5-5`
  for Ask, and the per-stage efforts `effort_card = "high"`, `effort_light =
  "low"`, `effort_synth = "medium"`, and `effort_ask = "high"`. Opus 5.5 is
  used only by the Ask harness (any provider but `claude-cli`); Ask through
  `claude -p` still uses `model_synth`. A card at high effort costs more than
  one at medium, and `sync --plan` shows the estimate.
- **A model change no longer re-cards.** Editing `provider.model_card` leaves
  every card current, so a config edit cannot raise your costs. `sync --plan`
  reports `cards_older_model`, and `acadus-kb recard --older-than-model
  --plan` prices a re-card with the new model before you run it. Cards made
  by 1.x, whose version hash included the model, still count as current.
  Editing a prompt or a schema marks cards stale as before.
- **A paper's card survives a text change.** `card.on_text_change` is
  `verify` by default: when a paper's text changes (a new arXiv version
  replaced the old one) and at least `card.evidence_ratio` (0.90) of the
  card's quotes are still in the new text, the card is kept. 1.x cards the
  paper again. Set `card.on_text_change = "recard"` for the earlier
  behaviour, or `"ask"` to file a `reuse-card` proposal and decide each case.
- **`mappings.auto` spends light calls after a pull.** It applies only once
  you list `[[upstreams]]`. After a `pull` that fetched something, `mappings
  suggest` runs for that upstream: label matches are free, and the rest go to
  the light model in batches, capped at `mappings.auto_budget_usd` (default
  $0.25) for each upstream fetched. Each result is a proposal you approve.
  Set `mappings.auto = false` to run `acadus-kb mappings suggest` yourself
  (`--plan` prices it), or pass `pull --offline`, which never suggests.
- **The `anthropic-sdk` provider sends a different request.** It now asks for
  structured output through `output_config.format`, passes the effort as
  `output_config.effort`, sends no `thinking` parameter, and no longer forces
  `tool_choice`, which Sonnet 5.5 and Opus 5.5 reject. It needs
  `anthropic>=1.15` (`pip install -U 'acadus-kb[sdk]'`). `provider.max_output_tokens`
  defaults to 64000 and larger requests stream. A model missing from
  `[pricing]` now has no cost (the run log records `null`) where it used to
  be priced as Sonnet, so add it under `[pricing]` before using
  `--budget-usd`, which refuses to start without a price.
- **Metadata from OpenAlex and Semantic Scholar is checked.** A record whose
  title is less than 0.90 similar to the paper's, or whose year is more than
  one year away, no longer contributes ids; the run says so under
  `metadata_warnings`. See
  [troubleshooting.md](troubleshooting.md) for repairing a record that
  already has a wrong id.

### Trying the org server

On one machine, with Postgres and placeholder credentials:

```sh
docker compose -f docker-compose.server.yml up -d --build --wait
```

Sign in at `http://127.0.0.1:8480/auth/login` with the bootstrap token, and
create users, groups, and knowledge bases with `acadus-kb server ...` (see
[Local org server with Docker
Compose](deployment.md#local-org-server-with-docker-compose)). Without
Docker, `pip install 'acadus-kb[server]'`, `acadus-kb server init`, and
`acadus-kb serve server` run it against SQLite ([The org server](server.md#install-and-start)).

For a cluster, `deploy/k8s/` holds kustomize manifests for the `hall` namespace:
`kubectl kustomize deploy/k8s/overlays/hall` renders them, and [Org server on
Kubernetes](deployment.md#org-server-on-kubernetes) covers the Google OAuth
client, the secrets, the exposure choice, upgrades, and backups.

To read a hosted knowledge base from your own, add an `[[upstreams]]` entry
with a personal access token and run `acadus-kb pull` ([Subscriptions](federation.md)).
