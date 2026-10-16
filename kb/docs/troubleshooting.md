# Troubleshooting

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
tool loop over a provider's chat API, and `claude-cli` has none. Set
`web.ask_engine = "auto"` (the default; it picks `claude -p` for that
provider), or `"claude-cli"`, or choose `anthropic-sdk` or
`openai-compatible` as the provider.

**Ask through the harness says a model is not in `[pricing]`.** The harness
caps spending with `web.ask_budget_usd`, which needs prices. Add `[pricing."<model>"]`
with `input` and `output` for the `provider.model_ask` model.

**Ask stops with a note about turns, budget, or time.** The model did not
finish inside `web.ask_max_turns`, `web.ask_budget_usd`, or `web.ask_timeout_s`.
The answer shown is what it had written. Raise the limit, or narrow the
question with "Ask about it" on a paper or concept.

**An `openai-compatible` endpoint does not accept a Claude model id.**
JetBrains Central's OpenAI wire serves OpenAI models;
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
(default 16000). Thinking tokens count against it; raise it, or lower the
effort.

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

**A PDF I dropped in was ignored.** If it matched a paper that already has
full text, its ids were merged and its text was not used. If it matched a
`human_reviewed` paper, nothing was attached and the file stays in
`inbox/`. The intake summary in the run log says which.

**Two records for the same paper.** Run `acadus-kb dedupe` and approve the
`dedupe-papers` proposal it files. The kept record is the one with more
extracted work.

## Vocabulary

**A concept has enough papers but does not promote.** The Concepts view
lists what blocks each candidate. `acadus-kb promote` completes missing
definitions and parents; a candidate the model declined is offered again
once it gains papers, or at once with `promote --kind concept --key <key>`.

**A challenge does not promote.** It needs a statement, one scope concept in
the registry, and a paper that raises, evidences, or reframes it. One that
only addressing papers support waits as a `promote-challenge` proposal.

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
