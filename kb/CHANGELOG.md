# Changelog

## 3.4.0 (2027-01-01)

- Building the index takes much less time in a large knowledge base: 0.6 seconds in place of 9 with 1,000 papers and 3,000 references.

### The Claude CLI on the org server

- The org server can run jobs and Ask through Claude Code with `provider.kind = "claude-cli"` in `server.toml`, signed in with a Claude subscription (a token from `claude setup-token`) or an API key. A subscription works in `auth.mode = "token"` and only for `auth.token_user`. `provider.claude_bin` names the binary.
- The server's Docker image takes `--build-arg WITH_CLAUDE_CLI=1` to include Claude Code.
- `docker/Dockerfile` builds again. It needs the agent skill as a second build context, `--build-context skills=../claude/acadus-kb/skills`.

### The web UI on a phone

- Up to 820 px wide, the web UI and the org server's own pages have a layout of their own: a top bar with Back and search, tabs at the bottom for Today, Papers, Concepts and Ask, and a menu for the other views, the knowledge bases, the account and the theme. The desktop layout is unchanged.
- Sections, filters and the concept tree fold, tables are shown as cards, Today starts with what waits for you, and Traverse shows one step at a time with the quote that led there. Going back returns to where a list was scrolled.
- The pages carry a web app manifest and icons, so a phone can add them to its home screen. The sign-in pages fit a phone.

## 3.3.0 (2026-12-27)

### Faster start of an import

- The metadata lookups before an import are made for all papers together. Crossref, arXiv and Semantic Scholar get one request for many papers, and OpenAlex gets four at a time. The answers are kept in `.acadus-kb/cache/lookups/`, so the import does not repeat the lookups of `--plan`.
- A service that keeps answering "too many requests" no longer holds up a run. The last retry is not followed by a wait, a request is given up when the service asks for a wait longer than the limit (10 seconds before an import, 60 elsewhere), and a service that refused through all retries is not retried again until it answers.
- Optional API keys for Semantic Scholar and OpenAlex, read from `SEMANTIC_SCHOLAR_API_KEY` and `OPENALEX_API_KEY`. The keys `sources.semantic_scholar.api_key_env` and `sources.openalex.api_key_env` change the names of the variables.
- When OpenAlex names a paper's references but refuses to list them, the references come from Semantic Scholar. Before, the paper was stored as having none.

### Titles, authors and years of imported PDFs

- A PDF with a DOI or arXiv id gets its title, authors and year from the online record when that title is on the PDF's first page. Before, the PDF's own document properties and the first year found in its text won.
- For other PDFs the first card, made from the full text, replaces what was read off the PDF, and the paper's id follows it. The arXiv stamp in the margin and `.dvi` or `.ps` file names are no longer taken as titles.

### Submission check

- `acadus-kb submit-check PAPER.tex --venue ID` checks a manuscript against the rules of NeurIPS 2026, ICML 2027, ICLR 2027 or ACL Rolling Review (long and short papers) before it is submitted. It measures the page limit, margins, page size and font size in the compiled PDF, compares the style file with the official one, and looks for author names, links to repositories, leftover text, hidden text, missing sections and doubtful references. Each finding names the rule with its link and is `wrong`, `looks_wrong` or `could_not_verify`. `--venues` lists the venues.
- The read-only MCP tool `submit_check` runs the same check for an agent.

## 3.2.0 (2026-12-23)

No changes. Released with the other Acadus packages, which share one version.

## 3.1.0 (2026-12-22)

No changes. Released with the other Acadus packages, which share one version.

## 3.0.0 (2026-12-21)

All Acadus packages now share one version and are released together, starting with 3.0.0. The previous versions were acadus-kb 2.1.0, acadus-exp 0.2.0, the PyCharm plugin 0.2.0 and the VS Code extension 0.1.0.

### Citation check

- `acadus-kb cite-check FILE.bib` checks each entry of a BibTeX file against Crossref, OpenAlex and arXiv, by DOI, arXiv id or a close title match, and reports `verified`, `mismatch`, `not_found` or `skipped` with the fields that differ. When the folder belongs to a knowledge base, it also says whether the paper is in it. Options: `--json`, `-q`, `--offline`, `--timeout`, `--only KEY`. The exit code is 1 when an entry is a `mismatch` or `not_found`.
- The read-only MCP tool `cite_check` runs the same check for an agent, on a path to a `.bib` file or on BibTeX text.
- Answers are cached on disk, requests are paced per host, and `ACADUS_KB_MAILTO` or `sources.email` sets the contact address that Crossref and OpenAlex ask for.
- It replaces the ARS check, which was under a license that does not allow commercial use.

### Changed

- The built-in ideation extension declares `requires=">=3.0,<4"`. An extension that declares a range ending at `<3` is reported incompatible with acadus-kb 3.0.0 until its `requires` is widened.
- The `sdk` extra works with Anthropic Python SDK 2.x as well as 1.x. Version 2 sends the API key as `Authorization: Bearer` where 1.x sends `x-api-key`, which matters for a gateway that accepts only one of them.
- `pymupdf4llm` 2.x is allowed (`>=0.0.17,<3`), and the dependencies are updated to their latest releases.
- The package is licensed under Apache-2.0. The copyright holder is Roham Koohestani and the Acadus contributors, and `NOTICE` at the repository root records that Acadus was first developed at JetBrains Research.
- The project moved into the Acadus monorepo (`github.com/RebelOfDeath/acadus`, folder `kb/`). Documentation links point to https://acadus.io.
- The Claude Code plugin and the `acadus-kb` skill moved from `kb/.claude-plugin` and `kb/skills` to `claude/acadus-kb`, and are published through the `acadus` Claude Code marketplace (`/plugin install acadus-kb@acadus`).
- The sample knowledge base in the Kubernetes overlay, tests and reference pages is called `hall`, and the overlay folder is `deploy/k8s/overlays/hall`.

### Clearer errors when `--kb` names no knowledge base

- The error names the path as it was given (for example a symlink in an MCP config) and, when it differs, the directory it resolves to.
- When the directory holds no `acadus-kb.toml` but some of its immediate subfolders do, the error lists them ("did you mean one of: ...") and suggests a `--kb` value, in place of the advice to run `acadus-kb init`.
- `serve mcp` on stdio writes its status line, a startup failure included, to stderr and exits non-zero, so stdout carries only the protocol and an MCP client's log shows the reason. Every other command still prints it on stdout.

## 2.1.0 (2026-10-31)

Version 2.1 adds extensions and the first one, ideation, which keeps the ideas, conversations, and results around a research project next to the papers behind them and links them to the runs of the Acadus plugin and acadus-exp. It also adds a Codex provider, a read-only MCP server, and a way to seed a session. A knowledge base that enables no extension gives the same output as in 2.0, apart from the command list, the extra org server routes, and the stricter `--budget-usd` check listed below, and existing knowledge bases open without a migration.

### Session seeding

- `acadus-kb ideation session new --seed TEXT|@FILE|@-` and the optional `seed` argument of the tool `session_new` (and `seed` on `POST /sessions`) start a session with opening context and call no model. The text is stored as `seed: {text, source?, by, at}` in the session's frontmatter, not as a turn, so turn numbers, replies, and the extraction work as before. `--seed-source REF` (`seed_source`) records where it came from, for example a result id.
- The limit is `[ideation] max_seed_chars` (default 8000); an empty seed, a line starting with `## `, or a source that is not one line of at most 200 characters is refused. The validator keeps the seed fixed after creation.
- The seed is shown at the top of the session (file, page, `get`, `session show`), begins every later reply prompt whatever `context_turns` says, and reaches the extraction as `session_context`. A trajectory `session` event names a seeded session's `seed_source`.
- `session.schema.json` gains an optional `seed` property (additive). A session without a seed has the same file, rendering, and prompts as before.

### Read-only MCP server

- `acadus-kb serve mcp --read-only` (stdio or `--http`) lists and accepts only the tools that do not write (`writes` false) and do not call a model (`paid`), extension tools included. `mark`, `propose`, and, with ideation, `idea_suggest`, `idea_ground`, `idea_edit`, `idea_contribute`, `session_new`, `session_say`, `session_recap`, `result_record`, and `transcript_extract` are not listed, and a call to one is refused as an unknown tool. The instructions say the server is read-only. Without the flag the tool list is unchanged.
- `acadus-kb agent install claude|codex --read-only` registers the server with the flag, so an engine that cannot deny a tool by name (Codex) can still be given the knowledge base for reading.

### Filing ideation proposals from the command line

- `acadus-kb ideation suggest`, `ideation propose-edit`, and `ideation propose-ground` file an `ideation-suggest`, `ideation-edit`, or `ideation-ground` proposal for a person to accept or drop. They run the code of the tools `idea_suggest`, `idea_edit`, and `idea_ground`, so the validation, the patch, and the JSON result are the same, and they apply nothing. A client that cannot speak MCP, such as the Acadus plugin, files its proposals this way.
- The acting person (`--user`, `ACADUS_USER`, or the repository's git `user.email`) is recorded as the filer, so the person can withdraw the proposal with `ideation drop`.

### The link from results to the implementation and the experiment

- A run entry may carry `implementation` (`id`, `plan`, `idea`, `base_commit`, `head_commit`), mapped from `run.implementation` of an `acadus-run/2` export, which acadus-exp adds when an implementation record stands behind the run's producer. The commit ids must be full, and the ids and the idea reference match patterns, or the export is refused with the field named. The body line of the run, `result show`, `get`, the web page, and the trajectory show it. `run-export-2.schema.json` is replaced by the current copy of acadus-exp's schema.
- `acadus-kb ideation result add --experiment FILE` and the optional `experiment` argument of the tool `result_record` read an `acadus-experiment-bundle/1` manifest (`experiment-bundle.schema.json`, a copy that names its source and acadus-exp commit, listed in the extension's `schemas`). The result stores an `experiment` block: the id, the producer, and the aggregate (metrics and, per configuration, its run ids and `n`, `mean`, `std`, `min`, `max` per metric). Every cited run must carry the manifest's experiment id, and the cited runs must be the ones the aggregate covers; either mismatch is refused. Limits: 200,000 bytes for the manifest, 50 configurations, 50 metrics. The body shows the aggregate as a table of at most 40 rows, and the validator checks the stored block.
- The trajectory gains `code` events (one per implementation, dated at the earliest run that names it, or at the result when no run has a time), and a `result` event names its experiment (`id`, `configurations`, `metrics`). Runs show their implementation. The web trajectory and result pages show the new fields.
- A result recorded without these inputs, and every `acadus-run/1` and `acadus-run/2` export without `run.implementation`, has the same file, body, and trajectory event as before (the golden files of the earlier release pass unchanged).

### Run export format 2

- `acadus-kb ideation result add` and the tool `result_record` accept `acadus-run/2` exports next to `acadus-run/1`. The schema is chosen by `format` (`run-export-2.schema.json` is a copy of acadus-exp's `acadus-run-2.schema.json`, copied into `schema/ideation/` like the first one), and any other value is refused. acadus-exp owns the format now.
- A run entry keeps every v1 field and gains, only when the export has them, `runner`, `state`, `experiment_id`, `environment_identity`, `target` (name and kinds only), `params`, `seed`, and in the fingerprint `fingerprint_version` and `patch_hash`. The result schema and the validator know them, with the same path and size rules. A result recorded from v1 exports has the same file, body, and reproducibility note as before.
- The reproducibility note of a v2 run names the environment identity and, for a dirty run, says the patch hash identifies the uncommitted changes. The body adds a line per v2 run, and `result show`, `get`, the web page, and the trajectory show the same fields. Nothing in acadus-kb recomputes an inputs hash, so a run with `fingerprint_version` 2 is never checked with the version 1 rules.
- An export whose `run.state` disagrees with the failed rule (`failed` or `cancelled` without a nonzero exit code, a timeout, or a cancellation, or the reverse) is refused with a message that names the fields, even with `--allow-failed-runs`.

### Knowledge bases that enable no extension

A knowledge base that enables no extension behaves, renders, and indexes as before: the same tool list, routes, pages, index rows, mirrors, snapshots, validator results, and `kind set` output. A pull of such a knowledge base stores and refetches what it did before extensions existed. Three things a plain knowledge base user still notices:

- `acadus-kb --help` lists the new `id` and `extensions` commands and one command for each installed extension. `serve mcp --no-user` is hidden from the help.
- The org server's route table includes every installed extension's routes, which answer 404 for a knowledge base that does not enable that extension.
- A non-finite or negative `--budget-usd` (`nan`, `inf`, `-1`) is refused at the command line in every command. It previously meant no limit.

### Extensions

- An extension is an optional part of a knowledge base that a separately installed package can provide through the entry point group `acadus_kb.extensions`. One `Extension` object can add record folders and schemas, validator checks, index tables and graph nodes, tools for MCP and Ask, proposal kinds, a CLI command, sync hooks, model stages with their own `model` and `effort` keys, evidence kinds, contribution kinds, and hooks for enabling a knowledge base and for converting its kind. A knowledge base enables one with `[extensions] enabled = [...]` and configures it in a table named after it.
- `acadus-kb extensions [list|enable NAME|disable NAME]` lists, enables, and disables extensions. Enabling copies the extension's schemas and prompts into the knowledge base and runs the extension's own setup. `doctor` checks each enabled extension and reports extensions that failed to load. A broken extension is skipped and never stops the core.
- An extension can add web views and org server parts. JSON routes live under `/api/x/<name>/` (on the org server each with a minimum role, and a 404 for a knowledge base that does not enable the extension), and a page script registers views, rail entries, and Review page renderers through `AcadusExt.register`. A route function gets `env.start_run` to stream a model run and `env.wrote` to commit a write. `serve web` mounts the routes of the extensions the knowledge base enables when it starts: an `extensions enable` made while it runs needs a restart, and a disable answers 404 on the next request.
- On the org server an extension can add control-plane tables with numbered migrations of its own (`ext_migrations`, included in backup and restore) and job kinds `<name>.<kind>`. `private_dirs` names record folders that are never MCP resources, never indexed, never committed, and never in a snapshot. A mirror keeps an extension's public record folders only when the pulling knowledge base enables the extension, and enabling one later makes the next pull fetch again.
- Hosted knowledge bases run extensions under the server's provider. The server marks a knowledge base it opens, and a job it runs, as forced: an extension's own model and effort keys are ignored there, and each of its budget keys is held to `limits.ask_budget_usd` (`extensions.server_forced`, `extensions.capped_budget`). A hosted MCP server forces the same provider and ceilings, and a tool marked paid takes a slot of `jobs.max_concurrent_asks` and needs the server's model key. See `docs/server.md`.
- Core changes that extensions use: `ask.prepare` and `ask.run` take an optional `system` prompt, `tools`, `model`, `effort`, and `budget_usd`, so an extension can run its own conversation through the three engines. `acadus_kb.apply.approve` takes `edits`, patch keys laid over a proposal's patch and recorded in the decision as `applied.edits`. A proposal kind can carry a `check` that `propose` runs and an `on_file` hook. `Extension.evidence_kinds` registers kinds of proposal evidence with a check: evidence without a `kind` (or `paper`) is looked up as a paper as before, and an unknown kind is an error. `Extension.contribution_kinds` lets an extension send and receive its own kind of contribution through the core's path, with the core's privacy refusal and size caps run first. `Extension.strip_personal` lets an extension clean its folders in a mirror of a personal knowledge base. `Extension.on_convert` moves an extension's notes when `kind set` changes the kind.
- `tomledit.set_value` keeps CRLF line endings and refuses a table declared as an inline table, with dotted keys, or with a spaced or quoted header (`UnsafeEdit`). `kind set` and `focus` check that `acadus-kb.toml` can be edited before they write anything.
- Boolean keys of an extension's table are read as TOML booleans (a string or a number is an error that names the key), and every budget is a finite number of 0 or more that a caller may lower and never raise. See `docs/architecture.md` and `docs/configuration.md`.

### Ideation

Ideation is the first extension (`acadus_kb.ideation`, enabled with `acadus-kb extensions enable ideation`). It registers fourteen tools (five readers, of which Ask may call four, and nine for contributors, three of them paid), five proposal kinds, five model stages, twenty `[ideation]` settings, and 35 web routes. See `docs/ideation.md` for all of it.

- **Ideas.** Questions, ideas, hypotheses, assumptions, and decisions are `ideas/<id>.md` records with stable ids, versions (a new statement or type makes one), statuses, typed links between ideas, and grounding on claims, papers, concepts, and challenges of the knowledge base or an upstream, each backed by a quote that is checked against the target. An idea with no accepted grounding says "No grounding yet."; grounding whose target has since changed is reported as stale and never fails validation. Ideas are index nodes (`search`, `neighbors`, and `path` reach them). Suggestions are `ideation-suggest` and `ideation-ground` proposals, and `acadus-kb ideation` has `new`, `list`, `show`, `edit`, `status`, `link`, `ground`, `unground`, `fork`, `contribute`, `suggestions`, `accept`, `drop`, `session`, `say`, `result`, `trajectory`, `check`, `authors`, and `transcript`. It works in a knowledge base with no papers.
- **Conversations.** A session is `sessions/<id>.md` with append-only numbered turns and an edge `from-session` from each idea that came from it. A turn stores what you said, answers through the Ask engines from the knowledge base's tools over every layer, and then a separate structured call draws questions, ideas, hypotheses, assumptions, and decisions out of it as `ideation-suggest` proposals. Code drops grounding whose target the call was not given or whose quote the target does not hold, and items that cite turns that are not yours. The lock is not held during a model call, both calls stay inside `[ideation] turn_budget_usd`, and `say --plan` prices a turn. With `[ideation] recheck = true`, a sync that brings new papers also asks the light model how their claims bear on active and draft ideas and files `ideation-ground` proposals; without it the sync summary lists the lexical candidates for free.
- **Group sessions.** `ideation session new --group` starts a session of kind `group` on a shared knowledge base. One turn runs at a time, and `GET /sessions/<id>` reports `in_progress`. `ideation session recap` (also the `session_recap` tool and a button) writes a short "where we are" through one structured call, capped by `[ideation] recap_budget_usd`, never automatic. Each person's private notes on a session live in their own overlay. `session close` and `reopen` set `status: closed`, which refuses new turns and recaps but not deciding suggestions. The session page looks again every 15 seconds while open; live streaming of other people's turns is not built.
- **Sharing.** One function, `ideation.sharing.may`, decides every ideation write for the CLI, the MCP tools, and the web routes. Readers write nothing, maintainers and owners do everything, and a contributor creates ideas and sessions, speaks in sessions, forks any idea, and edits only the ideas they author. A contributor's change to someone else's idea files an `ideation-edit` proposal (also filed by the `idea_edit` tool) that an author or a maintainer decides. A session's suggestion is decided by whoever spoke in it up to the cited turns, or a maintainer. Authors carry `since` and `how` (`created`, `accepted`, `edited`, `contributed`, `spoke`). `ideation authors map OLD NEW` maps declared ids to sign-in emails before a folder is hosted. A personal knowledge base, the local app, and the CLI on a folder are unchanged.
- **Contributing an idea.** `acadus-kb ideation contribute IDEA --to UPSTREAM [--plan]` (also the `idea_contribute` tool, the idea page, and `POST /kb/<own>/api/contribute` with `kind: "idea"`) sends the idea's type, title, current statement, earlier versions, authors, and accepted grounding on the upstream's own records. Sessions, turn text, notes, suggested grounding, results, and grounding on other records never leave. It arrives as an `ideation-contribute` proposal that only the contribution path files. Approving creates a new draft idea with the versions kept and its grounding checked again, and the contributor's next pull links their idea to it with a `contributed-as` link that may name a layer. The `ideas` tool, `ideation list` and `show`, `get`, and the web pages take a `layer` and show a layer badge. A mirror of a personal knowledge base drops its sessions, its ideas' and results' notes, suggested grounding, and the resolved proposals that quote conversations.
- **Meeting transcripts.** `ideation transcript import` reads WebVTT, SRT, `Name: text` text, or JSON into the private folder `transcripts/` (git-ignored; `validate` fails when git tracks a file in it; `update-assets` adds the `.gitignore` line to a knowledge base that enabled ideation earlier, and `doctor` says when it is missing). A person maps each speaker label to a person, `external`, or `unknown`, decides every suggested redaction (emails, phone numbers, IBANs, URLs with credentials or secret query parameters, the words and organisation of external labels), redacts spans, drops turns, and publishes with `--participants-agreed` as a session of kind `transcript`. `transcript extract` files `ideation-suggest` proposals from batches of turns with `--plan` and `--budget-usd`, and external and unknown speakers never become authors. An optional light-model redaction pass (`transcript_redact_model`, off by default) only suggests. The tools `transcripts` (status only) and `transcript_extract` never read raw text, and importing needs the contributor role. The publisher and the maintainers decide a transcript's suggestions, since its speakers are names the importer mapped.
- **Provenance.** `[kb] id` names a knowledge base (`kb-` and 26 Crockford base32 characters). `acadus-kb id` prints it, `id --create` writes one without touching another byte of `acadus-kb.toml`, and `id --reset` gives a copy its own. `init` writes none; `extensions enable ideation` does. The write is committed on its own when the file has no other uncommitted change. `acadus-kb upstreams` shows an upstream's id, read from the mirror's configuration, only to a knowledge base that enables an extension or has an id of its own, and `doctor` warns when this knowledge base and an upstream, or two upstreams, share an id.
- **Results and the trajectory.** `results/<id>.md` records what runs showed about one idea version (`tests` is `<idea id>@<n>`, with an outcome of `supports`, `contradicts`, `mixed`, or `inconclusive`, and a statement), copying each cited run's reference, artifacts, and fingerprint so a result stays checkable without the project. Runs come from `acadus-run/1` exports, which have a JSON Schema (`run-export.schema.json`). A failed run (nonzero exit, timeout, cancellation) is refused unless `--allow-failed-runs`, and commits must be full object ids. `acadus-kb ideation result add|list|show` and the tools `result_record` and `results` read and write them, and a result whose idea version has gone is orphaned on read, never invalid. Recording a result files an `ideation-status` proposal (draft or active to tested; `contradicts` on a tested idea to revised) and never sets a status. `acadus-kb ideation trajectory IDEA` and the tool `trajectory` list an idea's versions, grounding, sessions and turns, related ideas, results with their runs, and decided status proposals in time order.
- **Web UI.** **Ideas** and **Sessions** appear in the rail for a knowledge base that enables ideation. An idea page shows versions, a grounding table with stale and unverified marks, links, the sessions it came from, authors, open proposed changes, and editable notes. It links to a trajectory view (`#/x/ideation/idea/<id>/trajectory`) and to a view of each result (`#/x/ideation/result/<id>`). A session page is the conversation, with the reply streamed through the same stream route as Ask and each suggestion under the turn that produced it. A Transcripts view has an upload, speaker mapping, selection redaction, and the publish form. Ideation proposals have a readable summary on the Review page.
- **Command line.** `-q` works after any nested ideation subcommand. `transcript list` and `transcript show` give the transcript's own state as `state`, and `status` is always the command's result.

### Codex provider

- New `codex-cli` provider: cards, light calls, synthesis, and Ask run
  through the Codex CLI (`codex exec`), so a ChatGPT plan with Codex can build
  a knowledge base. Calls run from a temporary directory with a read-only
  sandbox, the stage prompt as Codex's instructions, `--output-schema` for the
  reply, and the user's Codex config, rules, hooks, and tools switched off.
  Without model keys in the file it uses `gpt-6-sol` (cards, synthesis),
  `gpt-6-luna` (light calls), and `gpt-6-astra` (Ask). New keys
  `provider.codex_bin` and `provider.codex_home`; see
  `docs/configuration.md`.
- `web.ask_engine = "codex-cli"`, the default with that provider, answers Ask
  through `codex exec` with the knowledge base's MCP server.
- `acadus-kb init --provider KIND` writes the provider kind, and the Codex
  models for `codex-cli`.
- `acadus-kb doctor` checks the Codex binary, version, and login, warns when
  `~/.codex/AGENTS.md` would reach the calls, and flags Claude model ids under
  `codex-cli`; `doctor --smoke` runs three Codex contract checks.

## 2.0.0 (2026-10-16)

Version 2.0 lets a research organization share knowledge bases while each
person keeps a private one. An org server hosts shared and personal
knowledge bases behind one sign-in, a personal knowledge base subscribes to
shared ones, contributes records back for review, and relates its vocabulary
to theirs, and a paper cache lets a card be paid for once. Models can be
reached without the Claude CLI. A knowledge base that uses none of the sharing
features gives the same output as in 1.1 on `get`, `queue`, `mark`, the papers
list, the overview, and the MCP tools, and existing knowledge bases open
without a migration. A few defaults changed; [Upgrading from
1.x](../docs/agents/kb/getting-started.md#upgrading-from-1x) lists them: the new model
defaults, the staleness rule, `card.on_text_change`, `mappings.auto`, and the
`anthropic-sdk` request shape.

### Teams and the org server

Hosted knowledge bases behind one sign-in, with groups, roles, tokens, jobs,
and git export. Each hosted KB's web UI, JSON API, and MCP sit behind the
server's sign-in and roles. See `docs/server.md`, `docs/teams.md`,
`docs/web-ui.md`, and `docs/mcp.md`.

- New `server` extra (`pip install 'acadus-kb[server]'`: SQLAlchemy and
  psycopg 3). The core install gains no dependency.
- `acadus-kb serve server --config server.toml` runs the server;
  `acadus-kb server init|user|group|kb|grant|token|cache|backup|restore`
  administers it without a running server. Configuration is `server.toml`;
  every secret is read from an environment variable named there.
- A control-plane database (SQLite or Postgres, migrated at startup) holds
  users, groups with parents, memberships, hosted KBs, grants, tokens,
  sessions, per-person overlays, jobs, Ask history, and the audit log (the
  paper cache, ledger, and contributions are listed under their headings).
  Each hosted KB is an ordinary folder and git repository under the data
  dir. `KB.backend_factory` lets a process that hosts KBs (the server's job
  runner) give every KB it opens a personal-state backend. Migrations 1 to 5: the base schema, `asks`, the cache and ledger
  tables, `contributions`, and the ledger's `producer` column.
- Sign-in modes: `oidc` (authorization code flow with PKCE against any OIDC
  issuer, ID token checks including `email_verified` and Google's `hd`),
  `header` (an identity header trusted only with a matching proxy secret),
  and `token` (one bootstrap admin token). Browser sessions are signed,
  HttpOnly, SameSite=Lax cookies backed by the database, with a CSRF token
  on every state-changing request. Users are created on first sign-in and
  limited to `server.allowed_domains`. Sign-in is rate limited per address
  (`auth.login_rate_per_minute`).
- Personal access tokens (`acadus_pat_...`) in every mode, stored as a
  salted hash, optionally limited to one KB and to reading, with an expiry
  and a last-used time, capped per person (`auth.pat_max_per_user`, 50).
- Roles `reader`, `contributor`, `maintainer`, `owner` from direct, group,
  and `org` grants; a grant to a group reaches the groups below it. Admins
  are owner everywhere. A KB a person cannot read answers 404 on every route.
- `/` is a knowledge base switcher, with "My tokens" (create with a name, a
  KB, read-only, and an expiry; shown once; revoke) and admin pages for
  users, groups, KBs, grants, and the audit log. `/kb/<slug>/` serves the web
  UI and `/kb/<slug>/api/...` its JSON API, with every route's minimum role in
  a table (`server/kbweb.py`); a route without one answers 403. The KB pages
  show who is signed in, their role, and a switcher, and hide controls the
  role cannot use. Reading state, personal notes, and Ask history come from
  the signed-in person's own rows on every route.
- `/kb/<slug>/mcp` is MCP over streamable HTTP for personal access tokens,
  offering the tools the caller's role allows (a read-only token gets no write
  tools), with the caller as the acting user. The MCP server for each KB,
  role, user, layer selection, tool set, and token scope is built once and
  reused until the KB's HEAD, index file, or config file changes;
  `server.mcp_cache_size` (default 64) bounds the cache.
- A tool that fails with a `KBError` (a message written for people: an
  unknown id, a bad argument) now returns that message from the hosted MCP
  endpoint, with the KB's folder replaced by `<knowledge base>`; a call
  refused because a job holds the KB says only that a job or another change
  is writing to it. Every other exception still answers `Error executing
  tool <name>`, with no path, stack trace, or secret. A local `serve mcp`
  keeps its generic replies.
- Jobs: pipeline commands per KB as subprocesses, one at a time per KB and up
  to `jobs.max_concurrent` across KBs, recorded in the database and marked
  `interrupted` after a restart. Jobs use the server's model key, which never
  reaches a log, and get an allowlisted environment (`PATH`, `HOME`, `LANG`,
  `TZ`, `jobs.pass_env`, the key, the job database URL);
  `server.job_database_url` can point them at a database role limited to the
  overlay tables. A job running past `jobs.timeout_s` (6 hours) is killed and
  marked `timed-out`. Jobs that a graceful stop (SIGTERM) interrupts get a
  `job.interrupted` audit row, as jobs found running after a crash do.
- From the hosted UI, add (contributor), heal, promote, and retry
  (maintainer) run as server jobs; the Drop page and task slots follow them.
  `POST /kb/<slug>/api/jobs` takes `add` from contributors (`{items,
  decisions}` from the Drop page, or `{kind: "add", args}`); other kinds
  still need a maintainer. `heal` takes `action` and `value`, `promote`
  takes `kind` and `key`.
- Ask runs in the server process through the agent harness, on the server's
  provider and key, and keeps each person's history in the database. An Ask
  in progress is lost when the server restarts (its stream ends and the
  answer is not saved); see `docs/server.md` Limits and
  `docs/troubleshooting.md`.
- Server-forced settings: the `[provider]` table of server.toml (`kind`,
  `base_url`, `base_url_env`, `api_key_env`, `model_card`, `model_light`,
  `model_synth`, `model_ask`, and `extra_headers`) replaces the KB's own for
  jobs and Ask, so a hosted KB cannot add headers to the server's endpoint. A
  new `[limits]` table with `ask_max_turns`, `ask_budget_usd`, and
  `ask_timeout_s` caps what a hosted KB's `web.ask_*` keys allow (the
  effective value is the smaller of the two).
- Git export: after a job that committed, a push to the KB's export remote; a
  failed push is recorded on the job and never fails it. Proposal decisions,
  team-notes edits, and proposals or contributions filed over MCP or the API
  also trigger the export, debounced: the first change after a quiet period
  pushes in the background, changes inside `export.debounce_s` (default 60)
  wait and go out together, and a final push is guaranteed after the last
  change and at shutdown. A failed push is written to the audit log as
  `export.failed` and never fails the request. Successful in-process pushes
  are logged at debug level only.
- `GET /kb/<slug>/api/snapshot`: the committed tree as a tarball without
  `overlay/`, `.acadus-kb/`, or `.env`, with the HEAD commit as its ETag;
  snapshots are cached per commit under `<data_dir>/snapshots/`.
- Importing a folder (`server kb create SLUG --from-folder PATH`) clones it,
  converts a personal KB to shared with `kind set shared --owner`, and moves
  the owner's rows into the database. `acadus-kb server kb purge
  [--older-than DAYS]` removes the folders of deleted KBs from
  `<data_dir>/deleted/`.
- Hosted-only routes: `PUT /kb/<slug>/api/notes/{id}` (a reader's own notes)
  and `PUT /kb/<slug>/api/team-notes/{id}` (maintainers edit a shared KB's
  `## Notes`). A paper page in a shared KB shows team notes and "my notes"
  apart. Proposal decisions, team notes, and proposals filed over MCP are
  committed to the KB's repository.
- A hosted KB's `[[upstreams]]` that name another KB on the same server are
  read in place (`kb.upstream_resolver`), with the acting person's role
  there; Pull reports `hosted`, and Copy into my KB is a `copy` job
  (contributor here, reader on the upstream). A hosted KB whose upstream the
  reader cannot read now works for that reader: views that read `all` layers
  (Papers, Queue, search, SQL, and the rest) answered 400 "upstream ... is not
  available to you", and the layer is now skipped with that warning (naming
  it is still an error).
- Every state change writes an audit row; personal state is never audited.
  Admin reads of a KB they hold no grant on are audited (`admin.read`).
- `GET /livez` answers without touching the database.
- `server.trusted_proxies` (CIDR list, default empty): when a request's
  immediate peer is in the list, the sign-in rate limit keys on the right-most
  `X-Forwarded-For` address that is not itself a trusted proxy; a request from
  any other peer is keyed on its own address, so a spoofed header buys
  nothing.
- Security measures from the review of the first part:
  - only a server admin sets an export remote, and it must start with one
    of `export.allowed_remote_prefixes`, checked again before every push;
    SSH remotes need `export.known_hosts_file` unless
    `export.ssh_accept_new = true`;
  - an import refuses a commit that holds a symbolic link, and starts the
    hosted KB's history fresh (one commit); `server kb create --keep-history`
    keeps it only when no commit touched `overlay/` or `.env` and, for a
    personal KB imported as shared, none held reading state, notes, or focus
    concepts;
  - emails longer than 320 characters, malformed identities, and a second
    identity, proxy secret, or `Authorization` header are refused with 400;
  - a KB's row is registered before its folder is made, so a concurrent
    creator of the same slug cannot remove the winner's folder;
  - header mode writes the database at most once a minute per person;
  - migrations check their version again inside their own transaction.
- New server.toml keys beyond the first version's: `server.job_database_url`,
  `server.job_database_url_env`, `server.mcp_cache_size`,
  `server.trusted_proxies`, `auth.pat_max_per_user`,
  `auth.login_rate_per_minute`, `jobs.timeout_s`, `jobs.pass_env`,
  `jobs.max_concurrent_asks`, `[provider]`, `[limits]`, `[cache]`
  (`max_record_kb`, `retention_days`), `export.allowed_remote_prefixes`,
  `export.ssh_accept_new`, and `export.debounce_s`.

### Personal state

The first step toward sharing a knowledge base between people.

- `kb.kind` in `acadus-kb.toml` is `personal` (the default; every existing
  knowledge base) or `shared`. A personal knowledge base behaves exactly as
  before on `get`, `queue`, `mark`, the papers list, the overview, and the MCP
  tools.
- Reading status, personal notes, and focus concepts sit behind one
  interface (`personal.py`) with a file backend (the records and the
  config) and an overlay backend (a per-user store; locally the SQLite file
  `overlay/personal.sqlite`, on the server a database backend). In a shared
  knowledge base the records carry no `reading` block, the index holds no
  reading status, `## Notes` is the team's, and each person sees and changes
  only their own state. The validator rejects a `reading` block in a shared
  record. In a shared hosted KB the state lives in the database per person.
- `--user EMAIL` (default `ACADUS_USER`) on `mark`, `get`, `queue`, `add`,
  `sync`, `serve mcp`, and `serve web` says whose state a shared knowledge
  base shows. `mark` without a user fails in a shared knowledge base.
- `acadus-kb kind show` and `kind set shared --owner EMAIL
  [--keep-notes-as-team-notes]` / `kind set personal --from-user EMAIL`
  convert a knowledge base in place and in git. A record that goes shared
  and comes back has exactly its original bytes, `human_reviewed` records
  included. Both directions refuse on a dirty git working tree.
- In a shared knowledge base `overlay/` stays out of git: a sync commit
  leaves it out, `kind set shared` and `init --kind shared` add it to
  `.gitignore` (and the conversion untracks it), and `validate` fails when
  git tracks a file under it. `kind set personal` removes the ignore line
  unless other users' rows remain.
- `acadus-kb focus show|set|clear [--user EMAIL]` manages focus concepts in
  either kind of knowledge base.
- `personal.strip_personal` returns a record's text without its personal
  state, for contributions to another knowledge base.
- Shared records keep the date they entered the knowledge base in a new
  optional frontmatter field, `added_at`, since they have no `reading`
  block to hold it. Dates in timelines, briefs, and the papers list use it.
  A brief of a shared knowledge base has no reading queue section.

### Subscriptions and layers

Subscriptions to shared knowledge bases. See `docs/federation.md`.

- `[[upstreams]]` in `acadus-kb.toml` (`name`, `url` or `path`, `token_env`,
  optional `max_mb`) and `federation.upstreams_max_mb` (default 500). A
  knowledge base without them behaves as before, byte for byte, and its MCP
  tool list does not change.
- `acadus-kb pull [NAME] [--force] [--offline]` fetches each upstream's
  snapshot (`<url>/api/snapshot`, or `git archive HEAD` of a local folder)
  into `.acadus-kb/upstreams/<name>/`, builds its index, and records the ETag,
  the time, and the upstream's HEAD in `.acadus-kb/upstreams/<name>.json`.
  `304` transfers nothing; a refused token or a `404` marks the mirror stale
  and keeps it readable; a failed or interrupted pull leaves the previous
  mirror in use. The tarball is untrusted: unsafe paths stop the pull, links
  are never written, only records and vocabulary are kept, sizes are capped,
  and a personal upstream's reading state and notes are removed. The token
  comes from the environment variable `token_env` names and is never written
  anywhere. `acadus-kb upstreams` lists them.
- Reads take a layer (`--layer`, or a `layer` argument on the MCP and Ask
  tools `search`, `get`, `neighbors`, `path`, `challenges`, `contradictions`,
  `timeline`, `queue`, `sql`, and `mark`): `local`, an upstream's name, a comma
  list, or `all`, the default when upstreams exist. Rows carry `layer`; the
  same paper in two layers (matched by DOI, arXiv id, OpenAlex id, or Semantic
  Scholar id) is shown once with `also_in`.
- `sql` attaches each mirror read-only as `up_<name>` under the existing
  read-only guard; `docs/queries.md` and the skill's `sql.md` have recipes.
- Your reading state and notes on an upstream's papers live in your own
  overlay: `overlay/reading.json` (sorted keys, small diffs) and
  `overlay/notes/<layer>/<id>.md`, committed with a personal knowledge base,
  or the SQLite overlay of a shared one. An `overlay/personal.sqlite` left in
  a personal knowledge base is migrated on first use; other people's rows are
  never moved into committed files.
- `acadus-kb copy UPSTREAM:ID [--pdf FILE] [--plan]` imports an upstream's
  paper using the card in the mirror, through the paper cache's reuse rules:
  no card call when the text matches or its quotes survive.
- Ask reads local and mirrored layers in one question (`ask --layer`, the Ask
  page's Layers choice).
- Web UI: subscriptions with last-pulled time and a Pull button, a layer
  filter, layer badges and "also in" on the Papers view and in search, an
  upstream's paper page with your own state and "Copy into my KB". New
  endpoints `/api/upstreams`, `/api/pull`, `/api/copy`, and a `layer`
  parameter on the read endpoints.

### Vocabulary mappings

Relations between your concepts and challenges and an upstream's. See
`docs/vocabulary.md`.

- `registry/mappings/<upstream>.json`: one JSON array per upstream, one object
  per mapping with SSSOM field names (`subject_id`, `predicate_id` among the
  five `skos:` match predicates, `object_id`, `object_label`, `confidence`,
  `mapping_justification` from `semapv:`, `author_id`, `mapping_date`) and
  `subject_type` (`concept` or `challenge`). New schema `mapping.schema.json`;
  the validator checks the subject, one row per pair, one `exactMatch` per
  subject, and that a row's target is in the upstream's registry.
- `acadus-kb mappings suggest [UPSTREAM] [--plan] [--budget-usd X] [--again]`:
  labels and aliases that match (at `resolve.fuzzy_accept`) become
  `exactMatch` with `semapv:LexicalMatching`; the rest go, in batches of up to
  30 with their nearest eight upstream entries and the works both knowledge
  bases link to, to the new `map` stage (light model and effort; prompt
  `map.md`, schema `map.schema.json`, copied by `init` and `update-assets`).
  Each match becomes a `map-concept` proposal; approving it writes the mapping
  as `semapv:ManualMappingCuration` with the approver as `author_id`. A
  rejected proposal is not filed again from the same evidence. `--plan` shows
  the cost.
- `mappings list`, `mappings export --sssom` (SSSOM TSV with a YAML header),
  and `mappings reconcile`.
- After a `pull` that fetched something, mappings into that upstream follow
  redirect stubs of merged targets and take renamed labels, and a deleted
  target becomes a `remap` proposal (approve with `--target SLUG` or
  `--drop`). With `mappings.auto` (default `true`) the pull also suggests new
  mappings: lexical matches are free and the model calls are capped by
  `mappings.auto_budget_usd` (default 0.25). `pull` itself still fetches
  without a model call.
- Reads: a search written in your vocabulary also searches an upstream with
  the terms of the entries mapped to it by `exactMatch` or `closeMatch` (rows
  carry `layer`, and `via_mapping` when a mapping found them); `get` on a
  concept or challenge lists its `mappings` both ways; `neighbors` and `path`
  can step between layers through a mapping. A knowledge base without
  upstreams or mapping files returns what it did before.
- A merge of two of your concepts moves the mappings of the merged one.
- Web UI: a Mappings section on concept and challenge pages with the
  upstream's badge and the predicate in words, and the Review view shows
  `map-concept` and `remap` proposals side by side. `proposals approve` takes
  `--user`, `--target`, and `--drop`; the web API's approve takes `choice`.
- New config keys `[mappings]`: `auto`, `auto_budget_usd`, `min_confidence`,
  `candidates`, `batch`, `prefix`, `license`.

### Contributions

Sending records to an upstream for review. See
`docs/teams.md#contributing-and-reviewing-in-detail`.

- `acadus-kb contribute paper ID --to UPSTREAM [--team-notes] [--pdf FILE]
  [--plan] [--user EMAIL]`, `contribute concept SLUG ...`, and `contribute
  challenge SLUG ...` send a record of this knowledge base to an upstream:
  over HTTP to a server (`POST <url>/api/contributions`, the upstream's
  token), or filed into a folder upstream under its lock. A paper carries its
  work ids and metadata and its card (published to the paper cache first when
  one is configured); never the reading block, `added_at`, notes, focus
  concepts, tags, the Zotero key, or the file hash. Notes go only with
  `--team-notes`, as team notes, and the PDF only with `--pdf`. `--plan`
  prints the payload exactly as it would be sent. `acadus-kb contributions
  [--to UPSTREAM] [--offline]` lists what you sent and its status;
  `.acadus-kb/contributions.json` keeps the last known one.
- New proposal kinds `contribute-paper` and `contribute-concept` (schema enum,
  additive). Approving a paper runs intake (a paper already here gains the ids
  it lacks and the team notes, never a second record), reuses the
  contributor's card when it was made with this knowledge base's card prompt
  (quotes checked against a contributed PDF's text, or taken as sent and
  marked `extraction.text_source: contributed` with `reused.trusted_quotes`),
  resolves its candidates against this registry, and passes the validation
  gate; a card from another prompt is left for the next sync, whose cost the
  proposal shows. Approving a concept or challenge adds it with the
  contributor's definition under the parents that exist here (`proposals
  approve --target SLUG` when none do); the contributor's next `pull` writes
  the `exactMatch` mapping (`semapv:ManualMappingCuration`). Approving makes
  no model call and no network request.
- Attribution: additive `contributed_by` and `contributed_at` on paper,
  concept, and challenge records that arrived by contribution, shown on their
  pages. New `text_source` value `contributed`.
- Every payload is checked where it arrives (`contributions.sanitize`):
  personal state at any depth, unknown fields, bad ids, and oversized content
  are refused. The MCP `propose` tool refuses the two contribution kinds, and
  approving checks the patch again.
- Server: `POST /kb/<slug>/api/contributions` (contributor; JSON, or multipart
  with a PDF), `GET /kb/<slug>/api/contributions` (your own; `?all=1` for
  maintainers), and `POST /kb/<own>/api/contribute` for a hosted KB sending to
  its upstream on the same server. Control-plane migration 4 adds
  `contributions`: a contribution that arrives while a job holds the KB waits
  as `queued` and is filed when the job ends or the server restarts. Audit
  actions `contribution.received`, `.filed`, `.approved`, `.rejected`,
  `.obsolete`, `.refused`, with ids and kinds only. A write to a hosted KB
  while a job holds its lock answers 409 with a fixed message (it used to
  answer 400 with the lock's message, which named the KB folder's path on the
  server, the job's pid, and its command line with the email of the person who
  started it; the CLI and `serve web` print the lock's message as before,
  `kb.LockBusy`, a `KBError`).
- Web UI: Review renders contributions (contributor, record, quotes, team
  notes, card reuse or cost, a parent picker) and, on the server, "My
  contributions".
- The validator checks a card's quotes against the text the card was made from
  when that differs from the paper's current text, and a re-acquire that only
  finds an abstract keeps a contributed full-text card.
- When a maintainer approves a contributed paper and its card is taken as sent
  or re-checked against a contributed PDF, the server ledger gets a `reused`
  row for the approver and the approving KB with the saving.

### The paper cache

A card paid for once is not paid for again (`docs/paper-cache.md`). Off until
`[cache] backend` is set; without it nothing changes.

- `[cache]` keys `backend` (`none`, `folder`, or `server`), `path`, `url`,
  `token_env`, `publish`, `near_hit` (`ask`, `verify`, `off`), and
  `near_hit_jaccard` (0.80). The `folder` backend is a directory of JSON files
  that several knowledge bases on one machine can share; files are written
  atomically and the first writer of a key wins.
- A cache record is keyed by the text hash and the model-free card version and
  holds the card (after the evidence check, before vocabulary resolution), the
  model, producer, cost, the paper's metadata, and a MinHash fingerprint of the
  text. It never holds the text.
- The card stage reuses an exact hit with no model call, through the usual
  vocabulary resolution and evidence check. The card stage record notes where
  the card came from (`reused`) and what it saved. `recard` never takes a card
  from the cache.
- Near hits (another arXiv version, a journal version of a preprint, a report
  that kept its title) are scored on the paper's own text: relation, arXiv
  versions, text similarity, and the share of the cached card's quotes found in
  the text. `verify` reuses a hit that shares a work id and keeps at least
  `card.evidence_ratio` of its quotes; every other near hit becomes a
  `reuse-card` proposal (a new proposal kind) and the paper waits, so nothing
  is paid before you decide. The run summary lists the deferred papers.
  Approving keeps the quotes that are in the text; rejecting cards the paper on
  the next sync.
- A paper with a card whose text changed (a new arXiv version replaced the old
  text) gets a quote check on its own card before it is called stale, with or
  without a cache backend. New key `card.on_text_change`: `verify` (default;
  keep the card at survival of at least `card.evidence_ratio`, else card
  again), `ask` (file a `reuse-card` proposal), or `recard` (the earlier
  behaviour).
- Cards a sync pays for are published after the commit that stores them. A
  damaged cache file is skipped with a warning, and a cache that cannot be
  written produces one warning; neither fails a sync.
- `sync --plan` and `add --plan` report `cards_reused`, `cards_deferred`,
  `near_hits`, `estimated_saving_usd`, and `deferred_cost_usd`.
- `cache.backend = "server"` (with `cache.url` and `cache.token_env`) reads and
  publishes through the org server's `/api/cache/...` with a personal access
  token. Any signed-in person may look records up, with a token limited to one
  KB too; publishing needs a token that is not limited to one KB or read-only,
  and records the token's user as the producer. A server that cannot be
  reached, or that refuses the token, is one warning per run and the cards are
  made as without a cache; approving a `reuse-card` proposal while it is away
  leaves the proposal open.
- The server stores records in the control-plane database (migration 3:
  `cache_entries`, `cache_index`, `cache_daily`, `ledger`). The first write of
  a key wins on SQLite and Postgres. Candidate search reads a bounded number of
  rows: work ids and the 32 MinHash LSH bands of each fingerprint (4 rows each)
  and of each title are indexed, and only the candidates found are compared.
  The chance of missing a text at Jaccard 0.8 is below one in ten million (0.6:
  about 1.2 percent). A lookup is counted per day and leaves nothing else.
  `[cache] max_record_kb` (256) caps a published record, and `acadus-kb server
  cache stats` and `prune` report and remove records.
- Hosted KBs use the server's cache with no setting, in process, and publish
  the cards a server-run job pays for with the person who started it as the
  producer. A hosted KB's own `cache.backend`, `cache.path`, and `cache.url`
  are ignored.
- The ledger sums what cards cost and what reuse saved. `acadus-kb ledger
  [--by kb|model|day]` reads this knowledge base's. On the server it records
  who paid for which cards and which reuses saved how much, per person and per
  KB: `GET /api/ledger` (your own rows; a KB's maintainers see that KB's rows;
  admins see all), a Ledger page in the server's UI, and `acadus-kb ledger
  --server [--by kb|user|day|producer] [--hosted SLUG] [--days N]`. A new
  nullable `producer` column (migration 5, an `ALTER TABLE ... ADD COLUMN`)
  names the contributor for a contributed card and the publisher for a cached
  card; `GET /api/ledger?by=producer`, `ledger --server --by producer`, and the
  Ledger page group by it.
- The web UI shows near hits in words ("arXiv v1, you are adding v3",
  "preprint of this journal paper", "same work, different text", "similar
  text") with the versions, the text similarity, the quote survival, the title
  and year differences, who carded it and when, and the saving. The choice is
  to reuse the card, card it fresh, or mark a different paper, on the Drop
  page's plan (as `near:<origin>` decisions of the add job), on a paper's
  Source panel (`GET` and `POST /api/near-hits/{id}`, which file and decide the
  `reuse-card` proposal), and in Review, where a `reuse-card` proposal renders
  with the same fields.

### Models and providers

Model access without the Claude CLI, new model defaults, and a staleness rule
that a model change cannot trigger.

- New `openai-compatible` provider (`provider.kind = "openai-compatible"`) for
  OpenAI, LiteLLM, vLLM, company gateways, and any other chat-completions
  endpoint, built on `requests`. Keys: `base_url`, `base_url_env`,
  `api_key_env`, `extra_headers`, `timeout_s`, `structured`, `send_effort`.
  Structured output tries `response_format` json_schema, then one tool with
  `tool_choice: "auto"`, then JSON in plain text with one repair turn, and
  remembers the first mode that works per endpoint and model in
  `.acadus-kb/cache/provider-capabilities.json`. Cost comes from `[pricing]` or
  an `x-litellm-response-cost` header. 429 and 5xx are retried with
  `Retry-After`; 401 and 403 stop the stage. The API key never appears in logs
  or errors.
- The `anthropic-sdk` provider uses native structured outputs
  (`output_config.format`) and sends the effort as `output_config.effort`. It
  no longer forces `tool_choice`, which Sonnet 5.5 and Opus 5.5 reject with a
  400, and sends no `thinking` parameter. Its cost is `null` for a model
  missing from `[pricing]`, where it used to assume Sonnet prices. The `sdk`
  extra now requires `anthropic>=1.15`. It takes `provider.base_url`,
  `provider.base_url_env`, and `provider.api_key_env`, for gateways such as
  a gateway's Anthropic wire (some gateways serve OpenAI models on the
  OpenAI wire and Claude models on the Anthropic wire).
- A base URL can hold a secret path segment, so `doctor`, errors, attempt
  records, run logs, and the capability cache show at most a URL's scheme, host,
  and port. The capability cache key now holds the host, the port, and a hash of
  the URL instead of the full URL, so remembered ladder rungs are probed once
  more after upgrading.
- `--budget-usd` refuses to start, naming the model and the `[pricing]` key to
  add, when `anthropic-sdk` or `openai-compatible` would run a model that has no
  price. The Claude CLI reports its own costs and is unaffected.
- New defaults for new knowledge bases and for keys a config omits: cards,
  light calls, and synthesis use `claude-sonnet-5-5`; Ask uses `claude-opus-5-5`
  (`provider.model_ask`, read by the Ask harness). Per-stage effort keys
  `effort_card` (high), `effort_light` (low), `effort_synth` (medium), and
  `effort_ask` (high); the older `effort` key still applies to cards and
  synthesis when the new keys are absent. Existing `acadus-kb.toml` files keep
  the models they pin.
- `[pricing]` gains `claude-sonnet-5-5` (2.00/10.00), `claude-haiku-5-5`
  (0.10/0.50), and a corrected `claude-opus-5-5` (4.00/20.00, was 5.00/25.00).
- A model change no longer makes results stale. A stage version is a hash of the
  prompt, the schema, and the code version; each stage record also stores the
  `model` that produced it. Versions written before this change, with the model
  id in the hash, still count as current, so no existing knowledge base
  re-cards. Claim-pair keys follow the same rule. `sync --plan` reports
  `cards_older_model` (a count and the models) and `unpriced_models`.
- New `acadus-kb recard (--older-than-model | --only ID... | --all) [--plan]
  [--budget-usd X]` re-cards current cards on purpose.
- `provider.max_output_tokens` defaults to 64000 for `anthropic-sdk` and
  `openai-compatible` (it was 16000, and thinking tokens count against it, so a
  card at `effort_card = "high"` could be cut off). `anthropic-sdk` streams
  (`client.messages.stream` and `get_final_message()`) whenever `max_tokens` is
  above the SDK's non-streaming threshold of 21333 tokens (or a model's lower
  limit). The cut-off error still names `provider.max_output_tokens`. Existing
  configs that set the key keep their value; configs that did not now allow
  longer, costlier replies up to that limit.
- Output-limit 400s are retried once. For `openai-compatible` and
  `anthropic-sdk` (structured calls and Ask), a 400 that names `max_tokens` or
  `max_completion_tokens` and says the value is over the model's limit is
  retried with the limit the error states, else half the value (never below
  4096). The working value is remembered per (endpoint, model) as `max_tokens`
  in `.acadus-kb/cache/provider-capabilities.json`, which `anthropic-sdk` now
  writes too.
- Failed calls that reached the model are billed in the run log. A reply that
  was cut off, refused, or invalid after repair now records its tokens and
  computed cost (`ProviderError.usage`), adds the cost to the run total, and
  counts against `--budget-usd`, for `anthropic-sdk`, `openai-compatible`, and,
  where it reports cost, `claude-cli`. A `claude-cli` call that succeeds on a
  retry includes the cost of the attempts before it. Failed batch entries carry
  their usage too.
- `doctor` reports the provider kind. For `openai-compatible` it checks that
  `base_url` answers and that the key variable is set, without printing it; for
  an `anthropic-sdk` gateway it checks the URL and key variable. It no longer
  reports the Claude CLI as missing when the provider does not use it. `doctor
  --smoke` makes one structured call for the non-CLI providers and records the
  mode that worked. It also reports the Ask engine and checks `model_ask`
  pricing when the harness will run.
- The Docker image takes the build argument `WITH_CLAUDE_CLI` (default `1`);
  `0` leaves out Node.js and the Claude Code CLI.

### Ask

A tool registry, an agent harness for Ask, and MCP over HTTP.

- The MCP tools are defined once in `tools.py`: name, description, input schema
  (derived from the handler's signature), handler, `writes`, and `min_role`. The
  MCP server registers from that registry, and every tool's output is
  byte-identical to before (a golden test compares the advertised tools and
  every tool's result). Handlers receive a context that carries the acting
  user, so `mark` and personal reads work in a shared knowledge base through
  MCP and Ask alike.
- Ask has a second engine, an agent harness (`agent.py`), for setups without
  the Claude CLI: `anthropic-sdk` and `openai-compatible` gain `chat()`, one
  turn of a tool-calling loop. Tools run in process through the registry. A
  failing tool, an unknown tool, and malformed arguments return error results
  to the model. A turn's parallel tool calls are all answered before the next
  call. Limits: `web.ask_max_turns`, `web.ask_budget_usd`, and the new
  `web.ask_timeout_s`; a run that hits one returns a partial answer with a
  note. Text streams to the Ask page as it is written, on both providers, and
  an endpoint that rejects streaming gets plain requests (`provider.stream`,
  default `true`, turns streaming off). The harness follows the Opus 5.5 and
  Sonnet 5.5 rules: no `thinking` parameter, effort in `output_config`,
  `tool_choice` auto, parallel tool results in one user message, and reply
  content blocks (thinking included) returned unchanged.
- New `web.ask_engine` (`auto`, `claude-cli`, `harness`). `auto` uses the
  harness when `provider.kind` is not `claude-cli`, so a setup with an
  OpenAI-compatible or Anthropic provider no longer needs Claude Code for Ask.
  The harness uses `provider.model_ask` and `provider.effort_ask`; `claude -p`
  keeps `model_synth` and `effort`, so local Ask costs the same as before. The
  harness needs `model_ask` under `[pricing]`. The Ask page's footer names the
  engine.
- New `acadus-kb ask "QUESTION" [--about ID] [--json] [--user EMAIL]` prints the
  tool calls it made and the answer, with the same engine selection.
- New `acadus-kb serve mcp --http [--host H] [--port P] [--token T]`: MCP over
  streamable HTTP at `/mcp` behind an access token (`Authorization: Bearer` or
  `X-Acadus-Token`; `ACADUS_MCP_TOKEN`), so a remote client can reach a local
  knowledge base.

### Deployment

The org server in containers and on Kubernetes. See `docs/deployment.md`.

- `deploy/k8s/`: kustomize manifests for the `hax` namespace. The base has a
  Deployment (one replica, `Recreate`, non-root, read-only root filesystem,
  startup and readiness probes on `/healthz`, liveness on `/livez`, a 60 second
  grace period), a Service, a PVC, a ConfigMap with `server.toml` (OIDC mode,
  Google issuer, `allowed_domains = ["example.org"]`, `anthropic-sdk` provider
  with the base URL and key from the environment, export prefixes for
  one GitHub organization), and a NetworkPolicy (ingress from the controller's
  namespace only; egress to DNS, Postgres, and HTTPS). Components add an Ingress
  (`internal-nginx`, TLS), a Gateway API `HTTPRoute`, or a Postgres StatefulSet;
  overlays render each alone, `overlays/hax` composes them with a placeholder
  host, and `overlays/secrets-template` holds placeholder Secrets.
  `deploy/k8s/check.py` renders every kustomization and checks it, and CI runs
  it in a separate `deploy` job.
- `docker/Dockerfile` has a `server` target (non-root, `server` and `sdk`
  extras, no Node.js or Claude CLI) next to the default `local` target, which
  also gains the `server` extra. The entrypoint runs `acadus-kb serve server`
  when `ACADUS_MODE=server`.
- `docker-compose.server.yml` (server in token mode, Postgres, volumes; a
  `header` profile with a fake proxy) and `deploy/smoke.sh`, which starts it,
  creates a user, a group, a KB, a grant, and a token with the admin CLI, checks
  `/healthz`, a KB page, and the snapshot with curl, and tears it down.
- `acadus-kb server backup [--out FILE] [--format native|json]` writes the
  control-plane database (SQLite online backup, `pg_dump`, or a logical JSON
  export) with a manifest of the KB folders and their HEADs. `server restore
  FILE` loads the JSON form into an empty SQLite or Postgres database.
- Docs: "Local org server with Docker Compose" and "Org server on Kubernetes" in
  `docs/deployment.md`, "Backup and restore" in `docs/server.md`, and
  "Upgrading from 1.x" in `docs/getting-started.md`.
- `tests/test_org_scenario.py` builds an organization shaped like a research
  group on a real `acadus-kb serve server` process in OIDC mode, on SQLite
  and on Postgres, and walks it through sign-in, carding, cache reuse across
  teams, arXiv and journal near hits, a laptop KB that pulls, maps, searches,
  asks, and contributes, review, personal state isolation, ACL and token
  changes, a restart in the middle of a job, a leak audit of every place the
  server keeps data, and a backup restored into a fresh database.
  `tests/orgscenario.py` holds its scaffolding: the server process, a scripted
  OpenAI-compatible model endpoint, and the papers. See
  `docs/teams.md#tested-scenario`.

### Changed behaviour

- A model change no longer marks cards stale (see Models and providers); use
  `acadus-kb recard`.
- A card whose paper's text changed is kept when its quotes survive
  (`card.on_text_change = "verify"`, the default), where 1.x cards the paper
  again.
- After a `pull` that fetched something, `mappings.auto` (default `true`)
  spends light calls on suggestions, capped by `mappings.auto_budget_usd`
  (default 0.25).
- The `anthropic-sdk` request shape changed (structured outputs, no forced
  `tool_choice`), and its cost is `null` for a model missing from `[pricing]`.
- `provider.max_output_tokens` defaults to 64000.
- The capability cache key changed, so remembered structured-output rungs are
  probed once more.
- `claude-opus-5-5` is priced at 4.00/20.00 (it was 5.00/25.00).
- Tests changed because the behaviour they check changed: `serve web` has two
  more routes (`/api/near-hits/{id}`), the test for an unknown cache backend
  names another backend since `server` exists now, `tests/test_tools.py`
  compares the MCP tool list with the registry minus `layer`, and
  `tests/test_query_mcp.py` runs the documented recipes before the new upstream
  section, which needs a mirror. `tests/helpers.py`: `FakeModel` answers the
  `map` stage (`mapper=`).

### Fixes

- Metadata identity guard (also a fix for main). A paper's title and authors
  come from its primary source: the PDF or Zotero record when that is the input,
  else Crossref for a DOI, else arXiv for an arXiv id. An OpenAlex, Semantic
  Scholar, or search record contributes ids and fields only when its normalized
  title is at least 0.90 similar (the dedupe scorer's normalization) and its
  year is within one year; otherwise its ids are dropped and a warning goes to
  the paper's acquire log (`warnings`), the run log, and the run summary
  (`metadata_warnings`). This stops a corrupted OpenAlex work (W3177813494
  answered for `arXiv:2107.03374` with another paper's DOI and title) from
  renaming a paper or changing its id. `docs/troubleshooting.md` explains how to
  repair a record that already has the mismatch.
- A hosted MCP tool error no longer hides the reason (see Teams and the org
  server).
- The web UI no longer shows the `<!-- BEGIN GENERATED -->` markers as text in a
  concept's or challenge's synthesized state.
- `kb://` resources could be read from any folder under the knowledge base
  through a path such as `papers/../overlay/personal.sqlite`; the resolved path
  must now sit in an allowed folder.

### Documentation

- README: the diagram shows the org server, the upstream mirrors, and the paper
  cache; a section on teams and organizations; and a pointer for running
  without Claude Code. `docs/architecture.md` explains how the pieces fit and
  lists every proposal kind and stage. `docs/getting-started.md` has the
  upgrade notes.
- `tests/test_docs_cli.py` and `tests/test_docs.py` fail when a command or long
  option is missing from `docs/cli.md`, an admin command from `docs/server.md`,
  a `config.DEFAULTS` key from `docs/configuration.md`, or a `server.toml` key
  from `docs/server.md`; when a relative link, anchor, or image does not
  resolve or the site does not build; when prose has an em or en dash; and when
  the versions in `pyproject.toml`, `__init__.py`, the plugin manifest, and
  `uv.lock` differ. Options of `heal`, `brief`, `synth`, `delta`, and
  `hygiene`, the `local` scope of `agent install`, and the `index.*`,
  `network.user_agent`, and `sources.bibtex.default_status` keys were
  undocumented and are now in the docs.

### Development

The test suite runs in parallel with `pytest -n auto` (pytest-xdist), scenario
fixtures are built once per run, CI runs the Postgres variants only in the
Python 3.13 job, and `pytest --testmon` selects the tests a local change touches
(see `CONTRIBUTING.md`).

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

The first release.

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
