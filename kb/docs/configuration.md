# Configuration

`acadus-kb.toml` sits at the root of the knowledge base. Every key has a
default, so a file needs only the keys it changes. `acadus-kb init` writes a
starter file with the common ones.

## Knowledge base

| Key | Default | Meaning |
|---|---|---|
| `kb.name` | folder name | Title for the web UI, briefs, and the Quartz home page |
| `kb.shard_papers_by_year` | `false` | Store papers as `papers/<year>/<id>.md` |

## Model provider

| Key | Default | Meaning |
|---|---|---|
| `provider.kind` | `claude-cli` | `claude-cli`, or `anthropic-sdk` (needs the `sdk` extra and `ANTHROPIC_API_KEY`) |
| `provider.claude_bin` | `claude` | Path or name of the Claude Code binary |
| `provider.model_card` | `claude-sonnet-5` | Model for cards |
| `provider.model_light` | `claude-sonnet-5` | Alias adjudication, completion, claim pairing, hygiene |
| `provider.model_synth` | `claude-sonnet-5` | Concept state, challenge narratives, deltas, briefs, Ask |
| `provider.effort`, `provider.effort_light` | `medium`, `low` | Passed as `--effort` |
| `provider.concurrency` | `4` | Card calls at once |
| `provider.retries` | `3` | Process-level retries per call |
| `provider.retry_backoff_s` | `2` | Base of the exponential backoff between retries |
| `provider.max_budget_usd_per_call` | `0.50` | Passed as `--max-budget-usd`; raise it for long papers |
| `provider.isolation` | `auto` | `bare` when `ANTHROPIC_API_KEY` is set, else `safe-mode`. Both keep your own Claude Code customizations out of the calls |
| `provider.max_turns` | `2` | Passed as `--max-turns`; raised by one per retry (up to 4) after `error_max_turns` |
| `provider.timeout_s` | `600` | Per-call subprocess timeout |
| `provider.batch`, `provider.batch_min` | `false`, `20` | Message Batches for cards, with the `anthropic-sdk` provider |
| `pricing.<model>` | list prices | `input` and `output` USD per million tokens, for estimates and SDK costs |

## Cards and the evidence check

| Key | Default | Meaning |
|---|---|---|
| `card.max_input_tokens` | `60000` | Text budget per card; longer papers keep whole sections up to it |
| `card.evidence_ratio` | `0.90` | Fuzzy threshold for finding a quote in the text |
| `card.max_rejected_fraction` | `0.40` | Above this share of rejected quotes, the card is retried once |
| `card.expected_output_tokens` | `3000` | Output size assumed by cost estimates |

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
| `focus.concepts` | `[]` | Concept slugs the queue favours |

## Sources and acquisition

| Key | Default | Meaning |
|---|---|---|
| `sources.email` | `""` | Contact sent to Crossref, OpenAlex, and Unpaywall (Unpaywall needs it) |
| `sources.bibtex.reading_status_field` | `readstatus` | BibTeX field read as the reading status |
| `sources.zotero.enabled` | `false` | Include Zotero in every sync |
| `sources.zotero.mode` | `local` | `local` (read-only SQLite) or `api` |
| `sources.zotero.library` | `user` | `user` or `group:<id>` |
| `sources.zotero.data_dir` | `~/Zotero` | Local mode only |
| `sources.zotero.user_id`, `sources.zotero.api_key_env` | `""`, `ZOTERO_API_KEY` | API mode |
| `sources.zotero.collections` | `[]` | Restrict to these collection names or keys; changing the list rescans from the start |
| `acquire.unpaywall` | `true` | Try Unpaywall for papers with a DOI |
| `acquire.publisher_proxy` | `""` | URL template with `{doi}` and `{url}`, for example `https://proxy.example.edu/login?url={url}` |
| `acquire.publisher_headers` | `{}` | Extra headers (cookies) for the proxy |
| `acquire.timeout_s` | `60` | Download timeout |
| `network.offline` | `false` | Same as `--offline` everywhere |

## Git, validation, and the web UI

| Key | Default | Meaning |
|---|---|---|
| `team.mode` | `solo` | `solo` commits to the current branch; `pr` pushes a branch and opens a pull request |
| `team.auto_commit`, `team.remote`, `team.base_branch` | `true`, `origin`, `main` | Git behaviour after a sync |
| `validate.max_attempts` | `5` | Failed gates in a row before `sync` refuses to run |
| `web.ask_budget_usd`, `web.ask_max_turns` | `1.00`, `16` | Per-question cap and turn limit for Ask |

## Environment variables

| Variable | Meaning |
|---|---|
| `ACADUS_KB_ROOT` | The knowledge base, for commands run elsewhere |
| `ACADUS_WEB_TOKEN` | The web UI's access token |
| `ACADUS_DISPLAY_ROOT` | The path the web UI shows (useful in a container) |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_BASE_URL` | Model credentials and an optional gateway; with a key set, calls run with `--bare` |
| `ZOTERO_API_KEY` | Zotero API mode (the name is `sources.zotero.api_key_env`) |
