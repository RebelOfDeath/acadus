---
title: acadus-kb troubleshooting
order: 550
description: Symptoms, causes, and fixes for model calls, papers, vocabulary, the org server, and the knowledge base.
section: Literature
---

Start with `acadus-kb doctor`, and `doctor --smoke` when model calls fail.
Every run leaves a log in `.acadus-kb/runs/` with each call's outcome, cost,
and error, and every quote the evidence check rejected.

## Model calls

**`claude` not found, or "Not logged in".** Install Claude Code and run
`claude auth login`, or set `ANTHROPIC_API_KEY`. `provider.claude_bin`
takes a full path when `claude` is not on `PATH`.

**A sync ends with `status: partial` and "model provider unavailable".** The
first call failed in a way retrying cannot fix (authentication, a missing
binary), so the remaining model stages were skipped. Intake and acquire
still ran. Fix the cause and sync again; nothing is lost.

**"401" or "refused the credentials" with `openai-compatible`.** The
endpoint rejected the key. Check that the variable named by
`provider.api_key_env` (default `OPENAI_API_KEY`) is set in the environment
the command runs in, holds a key for this endpoint, and that `base_url` ends
where the endpoint expects (often `/v1`). A 401 or 403 stops the stage at
once, and the sync ends as `partial`. `acadus-kb doctor` shows whether the
variable is set without printing it, and no log or error contains the key.

**"web.ask_engine = harness needs provider.kind ...".** The harness is a
tool loop over a provider's chat API, and `claude-cli` and `codex-cli` have
none. Set `web.ask_engine = "auto"` (the default; it picks that provider's
CLI), or `"claude-cli"` or `"codex-cli"`, or choose `anthropic-sdk` or
`openai-compatible` as the provider.

**"The 'claude-...' model is not supported when using Codex with a ChatGPT
account".** The file still names Claude models after `provider.kind` changed
to `codex-cli`. Delete the `provider.model_*` keys to get the Codex defaults,
or set them to models your plan offers (`/model` in `codex` lists them).
`acadus-kb doctor` reports this before any call is made.

**Codex calls fail with "401 Unauthorized" or "usage limit".** The Codex
login has expired or the plan's limit is reached. Run `codex login` (with
`CODEX_HOME` set to `provider.codex_home` when you use one), or wait for the
limit to reset. Both stop the stage at once, and the sync ends as `partial`.

**doctor warns that `~/.codex/AGENTS.md` is added to every call.** Codex reads
the global `AGENTS.md` of its home on every run. Point `provider.codex_home`
at a separate home and log in there; see
[configuration.md](configuration.md#the-codex-cli-provider).

**Ask through the harness says a model is not in `[pricing]`.** The harness
caps spending with `web.ask_budget_usd`, which needs prices. Add `[pricing."<model>"]`
with `input` and `output` for the `provider.model_ask` model.

**An Ask disappeared after the server restarted.** An Ask runs inside the
server process and its answer is saved to your history only when it finishes.
A restart or crash while it was running loses the stream and the answer, so
ask the question again. Finished answers are kept.

**Ask stops with a note about turns, budget, or time.** The model did not
finish inside `web.ask_max_turns`, `web.ask_budget_usd`, or `web.ask_timeout_s`.
The answer shown is what it had written. Raise the limit, or narrow the
question with "Ask about it" on a paper or concept.

**An `openai-compatible` endpoint does not accept a Claude model id.**
A gateway's OpenAI wire serves OpenAI models;
Claude models are on its Anthropic wire. Use `provider.kind = "anthropic-sdk"`
with `provider.base_url_env` (see [getting-started.md](getting-started.md#running-without-claude-code)).

**The endpoint rejects structured output.** With `provider.structured =
"auto"`, an endpoint that answers 400 to `response_format` is retried with a
tool, and one that rejects tools too is retried with the schema in the
prompt. The mode that worked is remembered per endpoint and model in
`.acadus-kb/cache/provider-capabilities.json`, and the run log records it
(`usage.model_usage.structured`). To probe from the top again, delete that
file or run `doctor --smoke`. If a mode keeps failing in a way the ladder
cannot see (the endpoint accepts `response_format` but returns text that does
not match), pin another one with `provider.structured = "tool"` or `"text"`.
A pinned mode never falls back.

**"does not match the schema after one repair turn".** The model answered
twice with JSON that fails the stage schema. The error carries the first
validation message. A weaker model in `text` mode is the usual cause; try
`tool` or `json_schema` if the endpoint supports them, or a larger model.

**"the reply was cut off".** The output hit `provider.max_output_tokens`
(default 64000; it was 16000, and a card at `effort_card = "high"`
could run out). Thinking tokens count against it; raise it, or lower the
effort. With `anthropic-sdk`, a limit above 21333 tokens streams the request
(the SDK refuses long non-streaming requests); an endpoint that cannot stream
needs a limit at or below that. The call was billed, and the run log records
its tokens and cost.

**A 400 about `max_tokens` or `max_completion_tokens`.** Some models allow
fewer output tokens than the 64000 default. When an endpoint rejects the
request with a 400 that names the parameter and says the value is over a
limit, the provider retries once: with the limit the error states, else with
half the value, never below 4096. The value that works is remembered per
endpoint and model in `.acadus-kb/cache/provider-capabilities.json` (key
`max_tokens`), and later calls start from it, held to the lower of that and
`provider.max_output_tokens`. This applies to `openai-compatible` (structured
calls and Ask) and to `anthropic-sdk`. A model whose real limit is below 4096
is still asked for 4096; set `provider.max_output_tokens` and delete the
remembered entry if the endpoint keeps refusing. If the retry is refused too,
the error is raised and nothing is remembered.

**A failed call shows a cost.** A call that reached the model and failed (cut
off, refused, invalid after the repair turn) is billed by the provider. The run
log entry has `ok: false`, the call's `usage` and `total_cost_usd`, the run's
`cost_usd` includes it, and `--budget-usd` counts it. A call that failed before
the model answered (an authentication error, a network error) costs nothing and
shows `0`. For `claude-cli`, a retry that succeeds carries the cost of the
attempts before it.

**A 400 that names `reasoning_effort`.** The call is retried once without
the field and the endpoint is remembered as not accepting it. To never send
it, set `provider.send_effort = false`.

**429 or 5xx.** The provider waits for `Retry-After` (at most 120 seconds)
or backs off exponentially, up to `provider.retries` attempts, then fails
that call without stopping the stage.

**`--budget-usd` refuses to start: "is not in [pricing]".** The provider
computes cost from the `[pricing]` table, and one of `model_card`,
`model_light`, or `model_synth` has no entry. Add it, as the message shows:

```toml
[pricing."vendor/custom-model"]
input = 1.0     # USD per million input tokens
output = 4.0
```

Without a budget the run proceeds with no cost figure for that model (the
run log shows `null`), unless the endpoint sends an `x-litellm-response-cost`
header. The Claude CLI reports its own costs, so this refusal does not apply
to `claude-cli`.

**Changing a model did not re-card anything.** That is intended: a model
change alone does not make cards stale, so costs never rise because of a
config edit. `sync --plan` shows `cards_older_model`; `acadus-kb recard
--older-than-model --plan` prices a redo, and `recard --older-than-model
--budget-usd N` runs it.

**Cards end with `error_max_turns`.** A card's structured answer is itself a
tool call, so it needs at least two turns. `provider.max_turns` defaults to
2 and rises by one on each retry; set it to 3 if a model keeps running out.

**Cards cost more than the plan said.** The first estimate uses list
prices. Later plans are calibrated against what runs actually reported. A
long paper is capped at `card.max_input_tokens`; lower it to cap the cost
per card, and raise `provider.max_budget_usd_per_call` if long cards are
cut off.

**Many quotes are rejected.** The run log lists each rejected quote with its
best match ratio. A PDF with a broken text layer (scans, two-column layouts
that interleave) produces text the model quotes faithfully but code cannot
find. Heal the paper with a better PDF or pasted text.

## Papers

**A paper is `abstract-only` or `failed`.** Open it in the web UI: the
Source panel shows what each source returned. Common causes are no DOI or
arXiv id (set one), no open-access copy (upload the PDF), no
`sources.email` (Unpaywall refuses requests without one), or a sync that ran
offline (retry). `acadus-kb heal --list` lists them all.

**Adding many papers takes long before the first card.** The metadata lookups
run then. Crossref, arXiv, and Semantic Scholar are asked for many papers per
request, OpenAlex for four papers at a time, and the answers are kept in
`.acadus-kb/cache/lookups/`, so the run after a plan does not ask again. A
service that still refuses after three tries, or that asks for a wait of more
than ten seconds, is skipped for the rest of the lookups. A paper then lacks
the fields only that service had, usually the abstract, and the next `add`
asks again. If Semantic Scholar or OpenAlex refuses often, put a free API key
in `SEMANTIC_SCHOLAR_API_KEY` or `OPENALEX_API_KEY`.

**A PDF I dropped in was ignored.** If it matched a paper that already has
full text, its ids were merged and its text was not used. If it matched a
`human_reviewed` paper, nothing was attached and the file stays in
`inbox/`. The intake summary in the run log says which.

**Two records for the same paper.** Run `acadus-kb dedupe` and approve the
`dedupe-papers` proposal it files. The kept record is the one with more
extracted work.

**A paper has the title or DOI of a different paper.** Enrichment services
sometimes answer for an id with another paper's record (OpenAlex work
`W3177813494`, the Codex paper, carried the DOI and title of an unrelated
paper). A new record is protected: the primary source's title and authors
(arXiv for an arXiv id, Crossref for a DOI, the PDF or Zotero record when
that is the input) are authoritative, and a record from OpenAlex, Semantic
Scholar, or a search joins only when its title is at least 90% similar after
normalization and its year is within one year. A record that does not match is
dropped with its ids, and the run summary (`metadata_warnings`), the run log
(`metadata-identity-mismatch` events), and the paper's source panel
(`.acadus-kb/cache/meta/<paper_id>.acquire.json`, `warnings`) name it. To
repair a record made before this check, edit its frontmatter: correct
`title`, `authors`, and `year`, remove the wrong `doi` (and `openalex`) from
`source_ids`, and set `human_reviewed: false`. Then run `acadus-kb heal
<paper_id> --arxiv <id>` (or `--doi`) to attach the right id and retry the
text ladder. The paper id stays as it is. `acadus-kb dedupe` and `validate`
read such records without error. When the paper that really owns the wrong DOI
is also in the library, `dedupe` proposes merging the two; reject that proposal
before you edit the record.

## Vocabulary

**A concept has enough papers but does not promote.** The Concepts view
lists what blocks each candidate. `acadus-kb promote` completes missing
definitions and parents; a candidate the model declined is offered again
once it gains papers, or at once with `promote --kind concept --key <key>`.

**A challenge does not promote.** It needs a statement, one scope concept in
the registry, and a paper that raises, evidences, or reframes it. One that
only addressing papers support waits as a `promote-challenge` proposal.

## Teams and the org server

Each of these pages has its own troubleshooting detail; this is where to start.

**`acadus-kb pull` reports `stale`, or a token error.** The upstream answered
401, 403, or 404, or the token variable is not set where the command runs. The
mirror stays readable until a pull succeeds. The table in
[federation.md](federation.md#troubleshooting) lists each message and its fix.

**A sync warns `cache warning: paper cache unavailable`.** The cache server
cannot be reached or refused the token. The run cards the papers without the
cache and publishes nothing; check the variable `cache.token_env` names
([paper-cache.md](paper-cache.md#when-the-server-cannot-be-used)).

**A paper waits and was not carded.** A near hit became a `reuse-card`
proposal under `cache.near_hit = "ask"`, so nothing is paid until you decide.
Approve it to reuse the cached card, or reject it to have the next sync card
the paper ([paper-cache.md](paper-cache.md#near-hits)).

**A contribution shows `queued`.** A job holds the shared knowledge base. It
is filed when the job ends or the server restarts
([teams.md](teams.md#following-up)).

**A knowledge base on the server answers 404.** The server answers 404 for a
knowledge base you hold no grant on, the same as for one that does not exist.
Ask an owner of the knowledge base, or an admin, for a grant
([server.md](server.md#roles)).

**A write on the server answers 409.** A job or another change holds the
knowledge base. Try again when it finishes; the answer names no path or
process.

**A hosted MCP tool call returns an error with a message.** The message is
the tool's own explanation (an unknown id, a bad argument); correct the call.
A reply that says only `Error executing tool <name>` is a failure inside the
server, whose log has the details ([mcp.md](mcp.md#on-the-org-server)).

## The knowledge base

**`sync` says the validation attempt budget is exhausted.** Five runs in a
row failed the gate. Run `acadus-kb validate` to see the errors, fix them
(usually a hand edit to a machine-owned field), and run `validate` again; a
pass resets the budget. A rejected run's staged files are kept under
`.acadus-kb/runs/rejected-staging-*` for inspection.

**"another acadus-kb writer holds .acadus-kb/lock".** A sync is running. If
the process named in the message is gone, the next writer removes the stale
lock itself; inside a container, check with `docker exec <name> ps`.

**"human_reviewed record differs from its committed version".** Only the
`reading` block of a reviewed record may change. Commit your own edits to it
first, or set `human_reviewed: false` to let the pipeline write it again.

**The web UI shows old data.** Every read brings the index up to date with
the files; if a sync holds the lock, reads use the index as it stood. Reload
when the sync finishes, or run `acadus-kb reindex`.
