# Changelog

## Unreleased

- A non-finite or negative `--budget-usd` (`nan`, `inf`, `-1`) is now refused at the command line; it previously meant no limit.
- A knowledge base that enables no extension behaves, renders, and indexes as before. Two things a plain knowledge base user still notices:
  `acadus-kb --help` lists the `id` and `extensions` commands and one command for each installed extension, and the org server's route table includes
  every installed extension's routes, which answer 404 for a knowledge base that does not enable that extension.
- Ideation review fixes. The web UI has a trajectory view of an idea
  (`#/x/ideation/idea/<id>/trajectory`) and a view of a result
  (`#/x/ideation/result/<id>`). A mirror keeps an extension's folders and a
  hosted snapshot leaves out an extension's private folders only for a
  knowledge base that enables the extension. A conversion checks that
  `acadus-kb.toml` can be edited before it writes anything, and `kind set` moves
  ideas' and results' notes like sessions'. Hosted MCP runs a paid ideation tool
  under the server's provider, ceilings, and run slots. The speakers of a
  published transcript decide nothing (its publisher and the maintainers do),
  only a chat's starter may speak in it, a transcript extraction holds the
  session's turn lock, a turn lock is stale only after the whole turn's time
  limit, and every budget is a finite number that a caller may lower and never
  raise. `-q` works after any nested ideation subcommand, `transcript list`
  and `show` give the transcript's `state`, and the boolean keys of `[ideation]`
  are read strictly. See `design/ideation.md`, "Decided in the integration review".
- Group sessions over time. `ideation session new --group` (also the web and
  `session_new` with `group`) starts a session of kind `group` on a shared
  knowledge base; a personal one refuses it. One turn runs at a time, and
  `GET /sessions/<id>` reports `in_progress: {by, since, what}`, which the page
  shows as "<name> is speaking". The session page looks again every 15 seconds
  while open and visible and draws new turns and suggestion states in place
  without touching what is being typed; live streaming is not built.
  `ideation session recap` (also the `session_recap` tool and a button) writes a
  short "where we are" through one structured call (`ideation.recap`, capped by
  the new `[ideation] recap_budget_usd`, default 0.10), citing turns as
  `[[turn:N]]` with citations of missing turns removed, stored as an assistant
  turn with `kind: "recap"`; it is never automatic and has a `--plan`.
  Each person's private notes on a session live in their own overlay
  (`PUT /sessions/<id>/my-notes`, returned as `my_notes`), never in the record,
  index, snapshot, git, or another person's view. `ideation session close` and
  `reopen` (a maintainer, or whoever started or first spoke in the session)
  set `status: closed`, which refuses new turns and recaps but not deciding
  suggestions. The session schema gains optional `status` and a turn `kind`.
  Review fixes: a shared turn's reply runs with no user, so no private notes or
  reading state reach a record; `kind set` moves session notes with the kind
  through a new extension hook, `Extension.on_convert`, and `notes_restored`
  counts papers only; the page polls a light `/sessions/<id>/state` route,
  slows to 15 s after two minutes of one turn, stops on 401, 403, 404 with a
  reason, backs off on other errors, never disables the text box, and keeps
  drafts across a redraw; a recap names no speaker; closing takes the turn
  lock; recap settings are parsed like the turn's, and its citations are kept
  only for the turns the model saw.

- Meeting transcripts for ideation. `ideation transcript import` reads WebVTT,
  SRT, `Name: text` text, or JSON into the new private folder `transcripts/`
  (git-ignored, never indexed, never in a snapshot, an export, an MCP
  resource, or a core route; `validate` fails when git tracks a file in it;
  `update-assets` adds the `.gitignore` line to a knowledge base that enabled
  ideation earlier, and `doctor` says when it is missing). A person maps each
  speaker label to a person, `external`, or `unknown`, accepts or ignores
  deterministic redaction suggestions (emails, phone numbers, URLs with
  credentials or tokens, names of external speakers), redacts spans, drops
  turns, and publishes with `--participants-agreed` as a session of kind
  `transcript` (consent and source recorded, `[redacted]` spans, external
  speakers as `external-1`, `external-2`, the raw folder deleted unless
  `--keep-raw`). `transcript extract` files `ideation-suggest` proposals from
  batches of turns with `--plan` and `--budget-usd`; external and unknown
  speakers never become authors. An optional light-model redaction pass
  (`transcript_redact_model`, off by default) only suggests. New tools
  `transcripts` (status only) and `transcript_extract`; none reads raw text.
  The web page gains a Transcripts view with an upload route, speaker mapping,
  selection redaction, and the publish form. Importing needs the contributor
  role, and only the importer and the maintainers review, publish, or discard a
  transcript. Publishing needs every suggested redaction decided (also for the
  title, which is reviewed like a turn), with `--accept-all-like` and
  `--ignore-all-like` for every occurrence of one text; suggestions cover
  emails, phones, IBANs, URLs with credentials or secret query parameters, and
  the words and organisation of external labels. New `[ideation]` keys: `transcript_max_mb`,
  `transcript_max_turns`, `transcript_max_turn_chars`, `transcript_batch_turns`, `transcript_budget_usd`,
  `transcript_redact_model`. See `docs/ideation.md#meeting-transcripts`.
- Sharing ideas on a shared knowledge base. One function, `ideation.sharing.may`,
  decides every ideation write for the CLI, the MCP tools, and the web routes:
  readers write nothing, maintainers and owners do everything, and a
  contributor creates ideas and sessions, speaks in sessions, and edits only
  the ideas they author. A contributor's change to someone else's idea files an
  `ideation-edit` proposal (new kind, also filed by the new `idea_edit` tool)
  that an author or a maintainer accepts; accepting makes the proposer an
  author, and a change to the statement is obsolete when the idea has moved on.
  A session's suggestion is decided by whoever spoke in it or a maintainer.
  Idea authors gain `since` and `how` (`created`, `accepted`, `edited`,
  `contributed`, `spoke`), unique by id, and accepting a suggestion makes the
  speakers of the cited turns authors. The idea page shows the authors and the
  open proposed changes and disables what a person may not do, with the reason;
  the core Approve and Reject stay maintainer-only. A personal knowledge base,
  the local app, and the CLI on a folder are unchanged. See
  `docs/ideation.md#sharing-and-roles`. Session suggestions are decided by
  those who were in the conversation up to the turns cited, only when the
  session lists them; `ideation-edit` records the base value of each field it
  changes and is obsolete when any moved; machine filers never become authors;
  a filer can withdraw their own proposal; `ideation authors map OLD NEW` maps
  declared ids to sign-in emails before a folder is hosted. `propose` kinds can
  carry an `on_file` hook.
- Contributing an idea to a group knowledge base, and reading a group's ideas.
  `acadus-kb ideation contribute IDEA --to UPSTREAM [--plan] [--user]` (also the
  MCP tool `idea_contribute`, the idea page's Contribute button, and
  `POST /kb/<own>/api/contribute` with `kind: "idea"`) sends the idea's type,
  title, current statement, earlier versions, authors, and accepted grounding on
  the upstream's own records; sessions, turn text, notes, suggested grounding,
  results, and grounding on other records never leave, and `--plan` lists what
  was left out and why. It arrives as an `ideation-contribute` proposal that
  only the contribution path files; approving creates a new draft idea with the
  versions kept, its grounding checked again, and `contributed_by`,
  `contributed_at`, and `contributed_from`, and the contributor's next pull
  links their idea to it (`contributed-as`; an idea's links may now name a
  layer). The core gains a seam for this, `Extension.contribution_kinds`: the
  core's privacy refusal and size caps run on every payload before the
  extension's own check, a knowledge base that does not enable the extension
  refuses the kind, and the server's table, the statuses, and `acadus-kb
  contributions` treat it like a core kind. Mirrors keep the public record
  folders of the extensions the pulling knowledge base enables (never a private one), and the `ideas`
  tool, `ideation list` and `show`, `get`, and the web list and page take a
  `layer` and show a layer badge. A mirror of a personal knowledge base drops
  its sessions and its ideas' notes and suggested grounding
  (`Extension.strip_personal`). The first pull after upgrading fetches again
  each mirror of a knowledge base that enables ideation, because what a mirror
  keeps changed; a knowledge base that enables nothing does not refetch. See
  `docs/ideation.md#contributing-an-idea`.
- Ideation in the web UI: **Ideas** and **Sessions** in the rail for a
  knowledge base that enables it. The ideas list filters by type, status,
  author, and stale grounding; an idea page shows its versions, a grounding
  table with links to the core record pages and stale and unverified marks,
  links, sources that open the session at the turn, and editable notes, and says
  before saving that a change of statement or type makes a new version. A
  session page is the conversation: the reply streams in through the same
  stream route as Ask, citations render as in Ask, and each suggestion sits under
  the turn that produced it with Accept, Edit and accept, and Drop, followed by
  the grounding and items the extraction dropped and why. Ideation proposals
  have a readable summary on the Review page. The JSON routes are under
  `/api/x/ideation` with reader and contributor roles, every write calls the
  function the command line calls, and on the org server a turn's stream can be
  read only by the person who started it. For extension authors:
  `AcadusExt.register` takes `proposals: {kind: render}` for the Review page,
  `AcadusExt.ui` gives the markdown, citation, and link helpers, `api.run` and
  `api.stream` read a stream an extension route started, and a route function
  gets `env.start_run` and `env.wrote`, and a proposal kind can carry a `check` that `propose` runs. See `docs/ideation.md#in-the-web-ui`.
- Provenance for ideation. `[kb] id` names a knowledge base (`kb-` and 26
  Crockford base32 characters from 128 random bits); `acadus-kb id` prints it,
  `id --create` writes one without touching another byte of
  `acadus-kb.toml`, and `id --reset` gives a copy its own. `init` writes none;
  `extensions enable ideation` does, through a new optional
  `Extension.on_enable(kb)` hook. A pulled mirror keeps its upstream's id,
  `acadus-kb upstreams` lists it only when there is one, and `doctor` warns
  when this knowledge base and an upstream, or two upstreams, share an id.
- Ideation results: `results/<id>.md` records what runs showed about one idea
  version (`tests` is `<idea id>@<n>`, an outcome of `supports`, `contradicts`,
  `mixed`, or `inconclusive`, and a statement), copying each cited run's
  reference, artifacts, and fingerprint (inputs and outputs hashes, commit,
  time, dirty flag) so a result stays checkable without the project. Runs come
  from `acadus-run/1` exports (documented in `docs/ideation.md`):
  `acadus-kb ideation result add|list|show` and the tools `result_record`
  (contributor) and `results` (reader, offered to Ask). A result whose idea
  version has gone is orphaned on read, never invalid. Recording a result files
  an `ideation-status` proposal (draft or active to tested; `contradicts` on a
  tested idea to revised) and never sets a status. Results are index nodes with
  an edge `tests` to their idea, and `get` on an idea lists its results and its
  `ref` (`acadus-kb:<kb id>/<idea id>@<n>`, or the short form without an id).
- `acadus-kb ideation trajectory IDEA` and the tool `trajectory` (reader,
  offered to Ask): an idea's versions, accepted grounding, sessions and turns,
  related ideas (`derived-from`, `refines`, `supersedes`, three steps each
  way), results with their runs, and decided status proposals, in time order.
- `Extension.evidence_kinds`: an extension registers kinds of proposal
  evidence with a check. Evidence without a `kind` (or `paper`) is looked up as
  a paper as before, a registered kind goes to its extension, and any other
  kind is an error. `Extension.on_enable` runs once when an extension is
  enabled. `tomledit.set_value` keeps CRLF line endings and refuses a table
  declared as an inline table, with dotted keys, or with a spaced or quoted
  header (`UnsafeEdit`). `id --create`, `id --reset`, and enabling ideation
  commit `acadus-kb.toml` alone when it has no other uncommitted change.
- The run export `acadus-run/1` has a JSON Schema (`run-export.schema.json`);
  failed runs (nonzero exit, timeout, cancellation) are refused unless
  `--allow-failed-runs`, commits must be full object ids, and each result's
  `ideation-status` proposal carries the result id in its patch.

- Ideation, the first extension (`acadus_kb.ideation`, enabled with
  `acadus-kb extensions enable ideation`): questions, ideas, hypotheses,
  assumptions, and decisions as `ideas/<id>.md` records with stable ids,
  versions (a new statement or type makes one), statuses, typed links between
  ideas, and grounding on claims, papers, concepts, and challenges of the
  knowledge base or an upstream, each backed by a quote that is checked against
  the target. An idea with no accepted grounding says "No grounding yet."; a
  grounding entry whose target has since changed is reported as stale and
  never fails validation. Ideas are index nodes (`search`, `neighbors`, `path`
  reach them), the tools `ideas`, `idea_suggest`, and `idea_ground` file or
  read them, suggestions are `ideation-suggest` and `ideation-ground`
  proposals, and `acadus-kb ideation` has `new`, `list`, `show`, `edit`,
  `status`, `link`, `ground`, `unground`, `fork`, `suggestions`, `accept`, and
  `drop`. It works in a knowledge base with no papers. See `docs/ideation.md`.
- Ideation conversations: `acadus-kb ideation session new|list|show` and
  `ideation say SESSION TEXT`. A session is `sessions/<id>.md` with append-only
  numbered turns (the validator compares a write with the file on disk), a
  node of kind `session` in the index, and an edge `from-session` from each
  idea that came from it. A turn stores what you said, answers through the Ask
  engines (`claude -p`, `codex exec`, or the harness) from the knowledge base's
  tools over every layer, citing claim ids, and then a separate structured call
  draws questions, ideas, hypotheses, assumptions, and decisions out of your
  turn as `ideation-suggest` proposals. Code drops grounding whose target the
  call was not given or whose quote the target does not hold, and items that
  cite turns that are not yours; a dropped suggestion is not filed again.
  The lock is not held during a model call, both calls stay inside
  `[ideation] turn_budget_usd`, and `say --plan` prices a turn without calling a
  model. New MCP tools `sessions` (reader), `session_new` and `session_say`
  (contributor, not offered to Ask); `get` on a session id returns its turns and
  the status of each suggestion. With `[ideation] recheck = true` a sync that
  brings new papers also asks the light model how their claims bear on active
  and draft ideas and files `ideation-ground` proposals; without it the sync
  summary lists the lexical candidates for free. New keys `[ideation] model`,
  `effort`, `model_extract`, `effort_extract`, `context_turns`,
  `turn_budget_usd`, `recheck`, and `recheck_budget_usd`. See
  `docs/ideation.md`.
- Hosted knowledge bases run extensions under the server's provider: the server marks a KB it opens or a job it runs as
  forced, an extension's own model and effort keys are ignored there, and its budget keys are held to
  `limits.ask_budget_usd` (`extensions.server_forced`, `extensions.capped_budget`). See `docs/server.md`.
- `ask.prepare` and `ask.run` take an optional `system` prompt, `tools`,
  `model`, `effort`, and `budget_usd` (and `run` an optional `report` that Ask does not use), so an extension can run its own
  conversation through the same three engines; without them Ask is unchanged.
- `acadus_kb.apply.approve` takes `edits`, patch keys laid over a proposal's
  patch before its applier runs and recorded in the decision as
  `applied.edits`.
- Extensions: an optional part of a knowledge base that a separately
  installed package can provide through the entry point group
  `acadus_kb.extensions`. An extension can add record folders and schemas,
  validator checks, index tables and graph nodes, tools for MCP and Ask,
  proposal kinds, a CLI command, sync hooks, and model stages with their own
  `model` and `effort` keys. A knowledge base enables one with
  `[extensions] enabled = [...]`; one that enables none behaves exactly as
  before.
- Extensions can add web views and org server parts: JSON routes under
  `/api/x/<name>/` (on the org server each with a minimum role, and a 404 for a
  KB that does not enable the extension), a page script that registers views
  and rail entries through `AcadusExt.register`, control-plane tables and
  numbered migrations of their own (`ext_migrations`, included in backup and
  restore), job kinds `<name>.<kind>`, and `private_dirs`, record folders
  that are never MCP resources and never in a snapshot. A KB that enables no
  extension has the same routes, page, overview, and responses as before.
- New command `acadus-kb extensions [list|enable NAME|disable NAME]`.
  `doctor` checks each enabled extension and reports extensions that failed to
  load. See `docs/architecture.md` and `docs/configuration.md`.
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
1.x](docs/getting-started.md#upgrading-from-1x) lists them: the new model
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
  OpenAI, LiteLLM, vLLM, JetBrains Central, and any other chat-completions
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
  JetBrains Central's Anthropic wire (Central's OpenAI wire serves OpenAI
  models; Claude models are on the Anthropic wire).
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
  Google issuer, `allowed_domains = ["jetbrains.com"]`, `anthropic-sdk` provider
  with the base URL and key from the environment, export prefixes for
  JetBrains-Research), and a NetworkPolicy (ingress from the controller's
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
- `tests/test_org_scenario.py` builds an organization shaped like JetBrains
  Research on a real `acadus-kb serve server` process in OIDC mode, on SQLite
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
