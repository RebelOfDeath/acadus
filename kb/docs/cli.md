# Commands

Every command finds its knowledge base by walking up from the current
directory to the nearest `acadus-kb.toml`; `--kb PATH` or the
`ACADUS_KB_ROOT` environment variable overrides that. Every command prints
one machine-readable JSON line as the last line of its output, so scripts
and agents can drive it; `-q` prints only that line. `--version` prints the installed version. The
exit code is 0 on success and 1 otherwise.

## Setting up

| Command | What it does |
|---|---|
| `init [PATH] [--name NAME] [--no-git] [--kind personal\|shared]` | Writes `acadus-kb.toml`, the folders, the prompts and schemas, and a git repository with a first commit. `--kind shared` sets `kb.kind = "shared"` and adds `overlay/` to `.gitignore` |
| `doctor [--smoke]` | Reports the provider kind and checks what it needs: for `claude-cli`, the `claude` binary and version, authentication, and context isolation; for `openai-compatible`, that `provider.base_url` answers and the API key variable is set (the key is never printed); for `anthropic-sdk`, the package, the key variable (`ANTHROPIC_API_KEY`, or `provider.api_key_env`), and, when `provider.base_url` or `provider.base_url_env` is set, that the URL answers. A base URL is shown as scheme, host, and port only, because gateway URLs can hold a secret. It also reports which Ask engine will run, and checks Python dependencies, git, Zotero, the contact email, and warns about models missing from `[pricing]`. It does not report the Claude CLI as missing when the provider does not use it. `--smoke` makes real, cheap calls: for `claude-cli`, four that confirm structured output, isolation, large stdin, and cost reporting; for the other providers, one structured call, which runs the structured-output ladder from the top and records the mode that worked |
| `update-assets [--force]` | Copies the packaged prompts and schemas into the knowledge base. Without `--force` only missing files are written; with it, local edits are overwritten and every card whose prompt changed becomes stale |

## Adding and syncing

| Command | What it does |
|---|---|
| `add ITEM... [--status S] [--user EMAIL] [--on-duplicate ask\|skip\|attach\|add] [--plan] [--budget-usd X] [--offline]` | Intake for PDFs, DOIs, arXiv ids, URLs, `.bib` files, directories, or a `.txt` list of ids, then the pipeline for those items. In a shared knowledge base `--status` and a `.bib` reading status go to the overlay of `--user`. An item that likely duplicates a paper stops the command (in a terminal it asks) until `--on-duplicate` says what to do. `--plan` runs the duplicate check, then prints how many papers would be added, the estimated cost, and the paper cache's near hits for them (the same fields as `sync --plan`), and stops |
| `sync [--plan] [--budget-usd X] [--stale-limit N] [--retry-failed] [--offline] [--pr] [--user EMAIL]` | Every stage over whatever is new or stale. `--plan` prints what would run and its estimated cost, then stops, and lists cards made with another model than `provider.model_card` (`cards_older_model` in the JSON: a count and the models) and any models missing from `[pricing]` (`unpriced_models`). With a paper cache configured it also reports `cards_reused`, `cards_deferred`, `near_hits` (each with the relation, the arXiv versions, the text similarity, the quote survival, and the title and year differences), `estimated_saving_usd`, and `deferred_cost_usd`; survival and similarity need the paper's text and read `after acquire` for a paper whose text is not cached yet (see [paper-cache.md](paper-cache.md#plans)). A sync prints the papers it deferred to a `reuse-card` proposal and how much the cache saved `--retry-failed` runs the text ladder again for every paper without full text. `--pr` pushes a branch and opens a pull request. `--user` matters only in a shared knowledge base, where it receives the reading statuses that sources set on the papers the run creates (otherwise they are dropped and the summary says so) |
| `heal ID [--retry \| --pdf FILE \| --text FILE \| --doi D \| --arxiv A \| --url U] [--budget-usd X] [--offline]` | Gives a paper without full text a new source, then runs the pipeline for that paper alone. A source that already belongs to another paper stops the heal and files a dedupe proposal. `heal --list` shows the papers that need it; `--text -` reads stdin |
| `promote [--kind concept\|challenge --key KEY]... [--budget-usd X]` | Completes the candidates at the promotion threshold that lack a definition, a parent, or a scope, then promotes them. With `--key`, completes those candidates even if they were tried before |
| `dedupe [--dry-run] [--include-possible]` | Scans the library for duplicate papers and files `dedupe-papers` proposals for the same and likely ones |
| `ledger [--by kb\|model\|day] [--server [--by kb\|user\|day\|producer] [--hosted SLUG] [--days N]]` | What cards cost this knowledge base and what the paper cache saved: cards paid and their cost, other model cost, cards reused and kept after a text change, and the saving, summed from the run logs and the card stage records. With `--server`, the org server's ledger instead (needs `cache.url` and the token in `cache.token_env`): your own rows, the rows of the hosted KBs you maintain, or everything for an admin, grouped by KB, person, day, or card producer, for one hosted KB with `--hosted` and for the last N days with `--days`. See [paper-cache.md](paper-cache.md#the-ledger) |
| `recard (--older-than-model \| --only ID... \| --all) [--plan] [--budget-usd X] [--offline]` | Runs the card stage again for papers whose cards are current. A model change does not make cards stale, so this is how a knowledge base moves to a new model. `--older-than-model` selects cards whose recorded model differs from `provider.model_card` (a card from before models were recorded is matched by its old version hash; one whose model cannot be told is left out). `--only` takes paper ids. `--all` selects every card. Without one of the three the command refuses. `--only` combined with `--older-than-model` is their intersection. `human_reviewed` papers are skipped and listed. `--plan` prints the number of cards and the estimated cost (the same estimate as `sync --plan`, restricted to the selected papers) and stops. `--budget-usd` stops starting calls once that much is spent; `--offline` skips network lookups. The re-cards go through the same evidence check, resolve, link, and synthesis stages as a sync |
| `mark ID unread\|skimmed\|reading\|read [--priority N] [--layer UPSTREAM] [--user EMAIL]` | Sets a paper's reading status, the one field you write. In a shared knowledge base the status is kept per person in the overlay and `--user` (or `ACADUS_USER`) is required; without it the command fails and says why. With upstreams, the paper may be one of an upstream's: without `--layer` the command marks this knowledge base's paper of that id, else the first upstream that has it, and `--layer` names the upstream. The state goes to your overlay (`overlay/reading.json` in a personal knowledge base), never to the mirror |
| `focus show\|set SLUG...\|clear [--user EMAIL]` | The concepts the reading queue favours (their sub-concepts count too). In a personal knowledge base this edits `[focus] concepts` in `acadus-kb.toml`; in a shared one it changes `--user`'s own list in the overlay and needs a user. `set` accepts only concepts in the registry |
| `kind show` | Prints the knowledge base's kind, `personal` or `shared` |
| `kind set shared --owner EMAIL [--keep-notes-as-team-notes]` | Converts a personal knowledge base to a shared one: each paper's `reading` block and `## Notes`, and `[focus] concepts`, move into the overlay of the owner (`overlay/personal.sqlite`), each record keeps an `added_at` date, and the change is committed with `overlay/` added to `.gitignore` and untracked (`validate` compares `human_reviewed` records with git HEAD, so the commit is part of the conversion). `--keep-notes-as-team-notes` leaves the notes in the records. Refuses on a dirty git working tree |
| `kind set personal --from-user EMAIL` | The reverse: one user's overlay becomes the reading blocks and notes in the records, byte for byte as they were, and the `.gitignore` line is removed unless other users' rows remain. Refuses on a dirty git working tree and when the overlay has nothing for that user. Other users' rows stay in the overlay and are listed in the result |

## Reading

| Command | What it does |
|---|---|
| `search QUERY [--kind K] [--limit N] [--raw] [--layer LAYER]` | FTS5 over records and full text, with registry aliases expanded. `--raw` passes the query to FTS5 unchanged. With upstreams, `--layer` is `local`, an upstream's name, a comma list, or `all` (the default), each row has a `layer`, and a paper in several layers appears once with `also_in` |
| `get ID [--format json\|md] [--layer LAYER] [--user EMAIL]` | A paper, concept, challenge, or claim. In a shared knowledge base `--user` adds that person's `reading` block to a paper's frontmatter and their notes as `personal_notes`; `sections.Notes` is the team's |
| `graph ID [--relation R] [--direction in\|out\|both] [--depth N] [--format table\|json\|graphml] [--out FILE] [--layer LAYER]` | Typed traversal with the evidence on each hop. `graph export` writes the whole graph |
| `challenges [--status S] [--about SLUG] [--layer LAYER]` | Challenges with their counts and the paper that last moved each |
| `contradictions [--about SLUG] [--layer LAYER]` | Claim pairs joined by a contradicts edge, with both quotes |
| `queue [--n N] [--layer LAYER] [--user EMAIL]` | The reading queue, with each paper's score and the reason for it. With upstreams it ranks the unread papers of every selected layer, leaves out a paper you have started in any layer, and lists a paper that is in two layers once. In a shared knowledge base it ranks for `--user`: that person's read papers, priorities, and focus concepts |
| `sql "SELECT ..." [--limit N] [--layer LAYER]` | Read-only, row-capped SQL against the index; see [queries.md](queries.md). With upstreams, each pulled mirror is attached read-only as `up_<name>` (`--layer` chooses which) and the result lists `attached` |
| `ask "QUESTION" [--about ID] [--json] [--layer LAYER] [--user EMAIL]` | Answers a question from the knowledge base with the engine the web page uses (`web.ask_engine`; see [web-ui.md](web-ui.md#ask)). The tool calls print to stderr as they run (`tool: search(query="...")`, then the result summary and its time), followed by the answer and a line with the engine, model, turns, tool calls, and cost. `--about` focuses the question on a paper, concept, or challenge id. `--json` prints only the JSON result: `answer`, `tools` (name, input, summary, and milliseconds of each call), `engine`, `model`, `turns`, `cost_usd`, and `duration_ms`. A run that stops at a cap (`web.ask_max_turns`, `web.ask_budget_usd`, `web.ask_timeout_s`) prints the partial answer, has status `partial` with the reason, and exits 1. A configuration the engine cannot run (the harness with the `claude-cli` provider, a model missing from `[pricing]`, a missing key) exits 1 with the reason. In a shared knowledge base `--user` selects whose reading state the tools show. It costs what the model calls cost, capped by `web.ask_budget_usd` |

## Upstreams

Subscriptions to other knowledge bases; see [federation.md](federation.md).

| Command | What it does |
|---|---|
| `pull [NAME] [--force] [--offline]` | Fetches the snapshot of each upstream, or of `NAME`, into `.acadus-kb/upstreams/<name>/`, builds its index, and records the ETag, the time, and the upstream's HEAD. An unchanged upstream (`304`) transfers nothing; a refused token or an unreadable knowledge base marks the mirror stale and leaves it readable; a failed or interrupted pull leaves the previous mirror in use. With no name it also removes the mirrors of upstreams no longer configured. `--force` downloads again. The pull itself makes no model call; for an upstream it fetched, the command then updates your [vocabulary mappings](vocabulary.md#when-the-upstream-changes) (free) and, with `mappings.auto`, suggests new ones within `mappings.auto_budget_usd`, and the result's `mappings` key says what happened. Before that, for each concept or challenge you [contributed](teams.md#contributing-and-reviewing-in-detail) that the upstream accepted, it writes the `exactMatch` to the new entry (`contributions` key). The result lists each upstream's `status`: `pulled`, `unchanged`, `stale`, `failed`, `offline`, or `hosted`, and the command exits 1 unless every one is `pulled`, `unchanged`, or `hosted` |
| `upstreams` | Lists the configured upstreams with whether each is pulled, when, and its HEAD, and marks a stale one |
| `copy UPSTREAM:ID [--pdf FILE] [--plan] [--budget-usd X] [--offline] [--user EMAIL]` | Imports an upstream's paper into this knowledge base, taking its card from the mirror. The text is fetched here the usual way, or read from `--pdf`. With a matching text, or another version whose quotes survive, the card costs no model call; otherwise a `reuse-card` proposal waits, and a paper whose upstream card was made with another prompt is carded here. `--plan` says which of these applies and what a fresh card would cost, and writes nothing. A paper you already hold, by DOI or arXiv id, is reported and left alone. `UPSTREAM:` may be left out when only one upstream has the id |
| `contribute paper ID --to UPSTREAM [--team-notes] [--pdf FILE] [--plan] [--user EMAIL]` | Sends one of your papers to an upstream, where it waits as a `contribute-paper` proposal for a maintainer ([teams.md](teams.md#contributing-and-reviewing-in-detail)). It carries the paper's ids and metadata and its card, never your reading state, notes, tags, Zotero key, or file hash; with `--team-notes` your notes go as team notes, and with `--pdf` your copy of the PDF. When a paper cache is configured the card is published to it first. To a `url` upstream it goes over HTTP with the upstream's token, and the server files it as the token's account; to a `path` upstream it is filed into that folder under its lock as `--user`, `ACADUS_USER`, or the git email. `--plan` prints the payload exactly as it would be sent (`plan.payload`), the team notes, the PDF, whether the upstream already has the paper (from the folder, or from the mirror of a `url` upstream), and what stays home, and sends nothing. The result has `state` (`open`, `queued` while a job holds the server's knowledge base, `rejected` for a rejected contribution sent again unchanged, `present` when the upstream has the paper with every id and nothing to add) and `proposal`; a second send of a paper still open is a no-op that names it. No model call |
| `contribute concept SLUG --to UPSTREAM [--plan] [--user EMAIL]`, `contribute challenge SLUG ...` | Sends a concept or challenge (label, aliases, definition, and its parents or scope concepts by label and by the upstream slug your `exactMatch` mappings give them) as a `contribute-concept` proposal. Refused when it is already mapped to the upstream. When the upstream accepts it, your next `pull` writes an `exactMatch` mapping to the new entry |
| `contributions [--to UPSTREAM] [--offline] [--user EMAIL]` | What you sent to each upstream and its status (`queued`, `open`, `approved`, `rejected`, `obsolete`, with the decision's note and what it became), asked of the server or read from the folder. An upstream that cannot be reached, or `--offline`, shows the last known status from `.acadus-kb/contributions.json` |

## Vocabulary mappings

How your concepts and challenges relate to an upstream's; see
[vocabulary.md](vocabulary.md).

| Command | What it does |
|---|---|
| `mappings suggest [UPSTREAM] [--plan] [--budget-usd X] [--again] [--user EMAIL]` | Writes an `exactMatch` for each of your entries whose label or alias equals, or is at least `resolve.fuzzy_accept` similar to, an upstream's (no model call), and sends the rest, in batches of up to 30 with their nearest eight upstream entries and the papers they share, to the `map` stage (a light call). Each match it returns becomes a `map-concept` proposal. `--plan` prints the counts and the estimated cost and writes nothing. `--budget-usd` stops before a call the rest of the budget cannot cover. `--again` asks about entries that were already asked with the same input. Runs after `pull` when `mappings.auto` is on |
| `mappings list [UPSTREAM] [--subject SLUG]` | Every mapping, with its predicate in plain words and a note when its target is gone from the mirror |
| `mappings export [UPSTREAM] [--sssom] [--out FILE]` | Writes the mappings as SSSOM TSV, one file per upstream (default `.acadus-kb/exports/<kb>-to-<upstream>.sssom.tsv`; `--out` takes one upstream). SSSOM is the only format |
| `mappings reconcile [UPSTREAM]` | After a pull: follows a mapping whose target was merged upstream, updates a renamed target's label, and files a `remap` proposal for a deleted one. No model call. `pull` runs it for every upstream it fetched |

## Synthesis and upkeep

| Command | What it does |
|---|---|
| `brief [--since DATE] [--out FILE] [--budget-usd X] [--offline]` | Writes `briefs/<date>.md` on what moved since a date; never overwrites an earlier brief. `--offline` writes the computed skeleton without the model's prose |
| `synth concept\|challenge SLUG [--budget-usd X]` or `synth --stale` | Regenerates a concept's state or a challenge's narrative |
| `delta ID... [--budget-usd X]` or `delta --missing` | Writes or rewrites the "What's new here" breakdown |
| `hygiene [--no-model] [--budget-usd X] [--offline]` | Vocabulary checks: near-duplicate labels, concepts that always co-occur, oversized concepts, stale candidates. Files merge, reparent, split, and retire proposals |
| `proposals [list\|show\|approve\|reject] [ID] [--note TEXT] [--user EMAIL] [--target SLUG \| --drop]` | The review loop. `--user` (default `ACADUS_USER`, else the repository's git email) is recorded as the author of a mapping that an approval writes. `--target` and `--drop` answer a `remap` proposal: the upstream entry the mapping should point to, or removing the mapping. `--target SLUG` also places a contributed concept or challenge whose parents (or scope concepts) are not in this knowledge base |
| `validate` | The full validation gate; a pass resets the attempt budget |
| `reindex` | Rebuilds the index from the files |

## Serving and integrating

| Command | What it does |
|---|---|
| `serve mcp [--http] [--host H] [--port P] [--token T] [--layer LAYER] [--user EMAIL]` | The MCP server, on stdio or, with `--http`, as streamable HTTP at `/mcp` (default port 8422) behind an access token; see [mcp.md](mcp.md). `--user` names whose reading state `get`, `queue`, and `mark` use in a shared knowledge base. `--layer` is the layer selection a tool call uses when it names none (default: all, with upstreams) |
| `serve web [--host H] [--port P] [--token T] [--open] [--user EMAIL]` | The web UI and its JSON API; see [web-ui.md](web-ui.md). `--user` names whose reading state the UI shows and changes in a shared knowledge base |
| `serve server [--config FILE] [--host H] [--port P]` | The org server (needs the `server` extra), on 127.0.0.1:8480 by default; see [server.md](server.md) |
| `server init\|user\|group\|kb\|grant\|token ... [--config FILE]` | The org server's admin commands; see [server.md](server.md#the-admin-cli) |
| `agent install\|uninstall claude\|codex [--scope user\|project\|local] [--docker CONTAINER] [--name NAME] [--dry-run]` | The skill and the MCP registration for Claude Code or Codex; see [agents.md](agents.md) |
| `quartz export DIR` | Copies the records into a Quartz checkout, with a home page and a starter config |

## Budgets

`--budget-usd` on any model-backed command stops starting calls once the
run has spent that much. A call is started only when 1.5 times its estimate
is still left, since a call cut off by `--max-budget-usd` is still billed
for its input. Each call is also capped by `provider.max_budget_usd_per_call`.
