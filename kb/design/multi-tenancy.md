# Multi-tenancy: design and milestones

Status: implemented in acadus-kb 2.0.0 (2026-10-16). Milestones 1 to 9 and 11
are in this repository; the plugin work of milestone 10 lives in the
acadus-plugin repository. The text below is the design record as it stood
before the work, and the next section lists where the code differs from it.
The user documentation (`docs/`) and the code describe what was built.

## What changed during implementation

- **Native OIDC.** The server does its own sign-in (the `oidc` mode) because
  ingress-nginx is retired and an `oauth2-proxy` annotation route would also
  block personal access tokens. `header` mode exists for installs that already
  run a proxy, and `token` mode for local use. Sign-in state is kept in an
  `oidc_states` table, not only in the signed cookie.
- **CLI as built.** `contribute` takes `paper`, `concept`, or `challenge`
  (there is no `contribute mapping`: a contributed concept the upstream
  accepts gives the contributor an `exactMatch` mapping on their next pull).
  Locally `ledger --by` is `kb`, `model`, or `day`, and `ledger --server` adds
  `user` and `producer` with `--hosted SLUG` and `--days N`. `kind set shared`
  takes `--owner` and `kind set personal` takes `--from-user`. `copy` takes
  `UPSTREAM:ID`. `mappings` has `suggest`, `list`, `export --sssom`, and
  `reconcile`. `serve mcp --http` carries the HTTP transport. The admin
  commands are `server init|user|group|kb|grant|token|cache|backup|restore`.
  Every command that shows personal state takes `--user`.
- **The overlay file format for personal KBs.** A personal KB's state on an
  upstream's records is `overlay/reading.json` (one object keyed by
  `<layer>/<paper id>`, sorted keys), `overlay/notes/<layer>/<id>.md`, and
  `overlay/focus.json`, committed with the KB. A shared KB keeps the SQLite
  file `overlay/personal.sqlite` (git-ignored), and the server keeps rows in
  its database. An `overlay/personal.sqlite` that a personal KB already had is
  migrated into the files on first use, except other people's rows, which stay
  in the SQLite file.
- **Layer defaults and names.** A read with no layer uses `all` when the KB has
  upstreams and `local` when it has none. `local` and `all` are reserved
  upstream names, a name is at most 40 characters, and an upstream may be
  another hosted KB on the same server, read in place with the acting person's
  role. `contradictions`, `sql`, and `mark` take a layer too.
- **Migrations 1 to 5.** The control-plane database applies versioned
  migrations at every start: 1 the base schema (users, groups, memberships,
  KBs, grants, tokens, sessions, OIDC state, overlays, audit, jobs), 2 `asks`,
  3 the paper cache and ledger (`cache_entries`, `cache_index`, `cache_daily`,
  `ledger`), 4 `contributions`, and 5 the ledger's `producer` column.
- **Proposal kinds.** The built kinds beyond the original set are `reuse-card`,
  `map-concept`, `remap`, `contribute-paper`, and `contribute-concept`; there
  is no `contribute-mapping`.
- **Providers.** Beyond the design: `provider.base_url_env` (a gateway URL can
  hold a secret), `provider.stream`, `provider.send_effort`, a 64000 default
  for `provider.max_output_tokens` with streaming above the SDK's threshold, a
  retry after an output-limit 400, and billing of failed calls. `--budget-usd`
  refuses an unpriced model for the SDK and OpenAI-compatible providers.
- **The server beyond the design.** The `[provider]` table of `server.toml`
  forces the endpoint, key variable, models, and headers for every job and Ask;
  `[limits]` caps Ask on hosted KBs; jobs get an allowlisted environment and can
  use a database role limited to the overlay tables; Ask runs in the server
  process; `server.trusted_proxies` makes the sign-in rate limit see the real
  client; git export is debounced; and the MCP server of each KB is cached. A
  hosted personal KB accepts one grant, its owner's, because its owner's state
  lives in its files.
- **The paper cache.** A hosted KB uses the server's cache in process with no
  setting. The `server` backend needs a personal access token that is not
  limited to one KB or read-only to publish; any token may look up.
  `cache.token_env` names the variable that holds it.
- **Snapshots.** The tarball leaves out `overlay/` as well as `.acadus-kb/` and
  `.env`, and is cached per commit.
- **Deployment.** The Kubernetes base has no Ingress and no Secret: the
  exposure (an `internal-nginx` Ingress or a Gateway API `HTTPRoute`) is a
  component the platform team chooses, and `overlays/secrets-template` holds
  placeholders. `acadus-kb server backup` also has a `--format json` form, and
  `server restore` loads it.
- **Documentation.** The cache, subscriptions, and vocabulary have pages of
  their own (`paper-cache.md`, `federation.md`, `vocabulary.md`) beside
  `server.md` and `teams.md`, where the design put them in `teams.md`.
  Tests guard the command, configuration, and server.toml documentation
  (`tests/test_docs_cli.py`, `tests/test_docs.py`).

## 1. Goal

acadus-kb today serves one person with one folder. This branch lets a
research organization (think JetBrains Research: divisions, teams,
projects, individual researchers) share knowledge bases while each person
keeps a private one:

- shared KBs for an org, a team, or a project, hosted on a server;
- personal KBs, local (as today) or hosted, that subscribe to shared KBs;
- contributions from personal KBs to shared ones, reviewed by maintainers;
- a paper cache, so a paper carded once is never paid for again, with
  near hits (arXiv versions, preprint and journal versions) shown for a
  person to confirm;
- vocabulary mappings between KBs (hub and spoke, SKOS/SSSOM style);
- model access without the Claude CLI: an OpenAI-compatible provider and
  our own agent harness for Ask;
- private data stays private: personal notes and reading state are never
  visible to anyone else through any path.

## 2. Invariants (what must keep working)

1. A local KB with no upstream and no server behaves exactly as on main:
   same files, same CLI output shapes, same MCP tools and answers, same web
   UI, offline, no account. Every existing test keeps passing unmodified
   (a test may be changed only when this design changes the behaviour it
   checks, and the PR says so).
2. The file format stays the source of truth for KB content. Schema
   changes are additive (CONTRIBUTING.md). Existing KBs open without a
   migration; any migration is opt-in and reversible.
3. Every content write still goes through `Store`, the writers in
   `records.py`, and the validation gate.
4. Costs never rise silently. A config or default change must not re-card
   existing papers; `--plan` shows every paid call before it happens.
5. The `claude-cli` provider stays the local default. Nothing requires a
   server, Postgres, or an API key unless the user configures it.
6. The acadus-plugin keeps working against both the old (one KB per
   project) and the new (personal plus subscribed) setups.

## 3. Decisions already made (do not revisit)

| Topic | Decision |
|---|---|
| Server storage | Hybrid. Each hosted KB is a normal acadus-kb folder and git repo on the server volume; the pipeline, validator, renderer, and SQLite index run unchanged on it. A control-plane database holds accounts, groups, memberships, ACLs, tokens, personal overlays, the paper cache, the ledger, contributions, and the audit log. Git export is a push of each hosted KB to a configured remote. |
| Control-plane DB | SQLAlchemy Core (not the ORM), SQLite for local, tests, and small installs, Postgres (psycopg 3) in production. Both are tested. These are in a `server` optional extra; the core install does not gain dependencies. |
| Deployment | JetBrains Research k8s, namespace `hax`. One replica, `Recreate` strategy, a persistent volume for KB folders. JetBrains SRE docs (sre-support-pier `kb/k8s/app-deployment/google-oauth2.md`, 2026-10) mark the nginx `oauth2-proxy-jb` annotation route as deprecated because ingress-nginx was retired in March 2026, and recommend Istio auth or app-native Google OAuth for new services. A proxy over the whole host would also block PAT access from the CLI, MCP, and the plugin. So the server does its own login with OIDC. |
| Auth | Modes: `token` (today's local token, for local use and tests), `oidc` (authorization code flow with PKCE against any OIDC issuer; the hax deployment uses Google with an Internal consent screen, so only JetBrains Google accounts can sign in; JetBrains Hub also speaks OIDC and can be configured later without code changes), and `header` (trust an identity header such as `X-Auth-Request-Email` set by a proxy, plus a shared proxy secret header so a request that bypasses the proxy is rejected; for installs that already run oauth2-proxy or Istio claim-to-header). Personal access tokens (PATs) for the CLI, MCP, and the plugin work in every mode. |
| Personal KBs | Both local (default, as today) and hosted. A hosted personal KB is a hosted KB with a single owner and no other grants; no special code path. |
| Card payment | The first person to card a paper pays. Server-run syncs bill to the server's key. The ledger records who paid and what reuse saved. |
| Models | New KBs: cards `claude-sonnet-5-5` at effort `high`; Ask `claude-opus-5-5` at effort `high`; light and synthesis calls `claude-sonnet-5-5` (light at `low`, synthesis at `medium`). Any model id is allowed through the OpenAI-compatible provider. |
| Model changes | A model change alone no longer marks a stage result stale. Prompt, schema, or code-version changes still do. `acadus-kb recard` re-cards on purpose (with `--plan`, `--budget-usd`, `--only`, `--older-than-model`). The paper cache follows the same rule. Existing stage versions computed the old way (model inside the hash) must still count as current. |
| Vocabulary | Hub and spoke. The shared KB registry is the hub; each KB keeps its own registry and a mapping set per upstream, with SKOS predicates and SSSOM-style metadata. |
| OpenAI-compatible client | Built on `requests` (already a dependency). No `litellm` package. LiteLLM, JetBrains Central's OpenAI wire, vLLM, and OpenAI are all just base URLs. |
| Branching | `multi-tenancy` from main; one `mt/<n>-<name>` branch per milestone, PR into `multi-tenancy`, squash-merged by the orchestrator once CI is green and review passes. One final PR `multi-tenancy` into `main` for Roham to review. |

## 4. Concepts and vocabulary

- **Org**: one server deployment. Users are identified by email.
- **Group**: a named set of users with an optional parent group, so
  divisions, teams, and projects nest (`research` > `se-research` > `hax`
  > `hax-copilot-study`). A grant to a group applies to its members and to
  members of every descendant group. Membership is direct only; there is
  no transitive membership upward.
- **Hosted KB**: a KB folder on the server with a slug (`hax`,
  `research-commons`, `u-alice`), a kind (`shared` or `personal`), and an
  ACL.
- **Roles** on a hosted KB, ordered: `reader` < `contributor` <
  `maintainer` < `owner`. Server admins (configured list of emails) can do
  anything, and every admin action is audited.

  | Action | Minimum role |
  |---|---|
  | read records, search, Ask, MCP read tools, snapshot/pull | reader |
  | personal overlay on this KB (own reading state, own notes) | reader |
  | file proposals, contribute papers/concepts/mappings, add papers to the inbox | contributor |
  | approve/reject proposals, run sync/promote/heal, edit team notes and Discussion, start a re-card | maintainer |
  | change the ACL, configure the export remote, delete the KB | owner |

- **Grant principals**: a user, a group, or `org` (every authenticated
  user).
- **Layer**: where a record comes from when a KB reads its upstreams:
  `local` or the upstream's name.
- **Personal state**: the `reading` block (status, added_at, read_at,
  priority), personal notes, and `focus.concepts`. In a personal KB it
  lives in the files, exactly as today. In a shared KB it never touches
  the files: it lives in the per-user overlay in the control-plane DB.
  In a shared KB, a paper's `## Notes` section is **team notes**, visible
  to every reader and editable by maintainers, and concept/challenge
  `## Discussion` stays as is.

## 5. Architecture overview

```
laptop                                         server (k8s, hax namespace)
------                                         ---------------------------
acadus-plugin (PyCharm)                        oauth2-proxy-jb (Google SSO)
   |  CLI / local web / MCP                          |  identity header + proxy secret
   v                                                 v
personal KB folder  --pull/contribute (PAT)-->  acadus-kb server
  .acadus-kb/upstreams/<name>/  (mirror)          - control plane DB (Postgres)
  overlay for upstream records                    - hosted KB folders on a PVC
  paper cache client  --lookup/publish-->         - per-KB web UI + HTTP API + MCP over HTTP
                                                  - job worker (sync, promote, heal, recard)
                                                  - paper cache, ledger, audit
                                                  - git export (push to GitHub)
```

The server reuses the existing per-KB code: `web.py`'s routes and UI,
`mcp_server.py`'s tools, the pipeline run as a subprocess (as the web UI
already does with `start_job`). What is new is the layer around it:
authentication, authorization, per-user overlay, multi-KB routing, the
cache, and contribution handling.

## 6. Milestones

Each milestone is one branch and one PR. Each lists its scope, the
behaviour to build, edge cases that must have tests, and documentation.
"Done" always also means: full test suite green on Python 3.12 and 3.13,
`ruff check --select F,E9 src tests` clean, docs updated, CHANGELOG entry
under an "Unreleased" section.

### M1. Providers and models (`mt/1-providers`)

Scope: model access without the Claude CLI, the new model defaults, and
the staleness rule.

1. **`openai-compatible` provider** (`providers/openai_compat.py`),
   `provider.kind = "openai-compatible"`. Config keys under `[provider]`:
   `base_url`, `api_key_env` (default `OPENAI_API_KEY`), `extra_headers`
   (table), `timeout_s`, `structured` (`auto`, `json_schema`, `tool`,
   `text`). Implements `complete_structured` with a capability ladder:
   `response_format: {type: json_schema, strict}` → a single tool with
   `tool_choice: "auto"` and the prompt instructing its use (forced
   `tool_choice` is rejected by Sonnet 5.5 and Opus 5.5 on Anthropic, and
   may be passed through by proxies) → JSON in plain text, extracted,
   validated against the schema, with one repair turn. In `auto` mode the
   first rung that works for an (endpoint, model) pair is remembered in
   `.acadus-kb/cache/provider-capabilities.json`. Strict JSON schema mode
   requires `additionalProperties: false` and all properties required; if
   a schema does not satisfy that, transform a copy (optional properties
   become nullable and required) and strip the added nulls before
   validation, or skip to the next rung. The returned object is always
   validated against the original schema.
   - Effort: send `reasoning_effort` only when configured (some endpoints
     reject unknown fields); a 400 that names the field drops it and
     retries once, and the result is remembered like the ladder rung.
   - Usage and cost: tokens from `usage`; cost from the `[pricing]` table
     when the model is listed, else from a `x-litellm-response-cost`
     response header when present, else `None`. A run with
     `--budget-usd` and an unpriced model refuses to start with a clear
     message naming the model and the `[pricing]` key to add.
   - Retries: 429 and 5xx with backoff honouring `retry-after`; auth
     errors are `fatal`. Errors never include the API key or full
     request bodies.
2. **Fix `anthropic-sdk`**: it forces `tool_choice` to a tool, which
   Sonnet 5.5 and Opus 5.5 reject with a 400. Switch it to native
   structured outputs (`output_config: {format: {type: "json_schema", ...}}`
   via the SDK) and pass effort as `output_config.effort`. Keep the batch
   path working. Read the `anthropic` SDK version that `uv` resolves and
   check its docs; do not guess method names.
3. **Model defaults and pricing**: `config.DEFAULTS` and the `init`
   template get the new defaults (section 3). Add per-stage effort keys:
   `effort_card`, `effort_light`, `effort_synth`, `effort_ask` (existing
   `effort` stays as the fallback so old configs keep their meaning).
   Pricing table, per MTok: `claude-sonnet-5-5` 2.00/10.00,
   `claude-opus-5-5` 4.00/20.00, `claude-haiku-5-5` 0.10/0.50; keep the
   existing entries. Users may add any model under `[pricing]`.
   `THINKING_ALLOWANCE` must cover `high` for the card's output estimate.
4. **Staleness rule**: `stage_version` no longer hashes the model id. Each
   stage record stores `model` alongside `version`. A stage result counts
   as current if its version equals the new hash, or equals the old-style
   hash (model included) for the model recorded on it or, when none is
   recorded, for any model in the pricing table or the configured stage
   model. Bump nothing in `CODE_VERSIONS` for this. `sync --plan` reports
   `cards_older_model` (count and models). New command
   `acadus-kb recard [--older-than-model] [--only ID...] [--plan]
   [--budget-usd N]`.
5. **`doctor`**: reports the provider kind; for `openai-compatible` it
   checks `base_url` reachability and key presence without printing the
   key; `--smoke` runs the ladder on a tiny schema and records the rung.
   It no longer reports the Claude CLI as missing when the provider does
   not need it.
6. **Docker image**: the Claude CLI install becomes a build argument
   (`WITH_CLAUDE_CLI=1` default for backward compatibility).

Edge cases with tests (use a fake HTTP server, never a real endpoint):
endpoint rejects `response_format` → falls back to tool; endpoint rejects
tools → text mode; text mode returns JSON in a fenced block, with prose
around it, or invalid once then valid; schema with optional fields in
strict mode; 429 with retry-after; 401 is fatal and stops the stage;
unpriced model with and without a budget; old-style stage version on a
card counts as current; changing `model_card` produces zero stale cards;
changing the card prompt produces stale cards; `recard --plan` cost
equals the estimate path; config with only the old `effort` key.

Docs: `docs/configuration.md` (provider section, every key), a new
"Running without Claude Code" section in `docs/getting-started.md` with
Central, LiteLLM, and OpenAI examples, `docs/cli.md` (`recard`),
`docs/troubleshooting.md` (ladder, unpriced models), README "How it works"
bullet on models.

### M2. Tool registry and agent harness (`mt/2-harness`)

1. One tool registry (`acadus_kb/tools.py`): name, description, JSON input
   schema, handler `(kb, ctx, **args)`, and flags (`writes`, `min_role`).
   `mcp_server.py` registers from it; the output of every MCP tool stays
   byte-identical for the same input (test this against main's
   behaviour). `ctx` carries the acting user and layer selection, unused
   until later milestones.
2. Agent harness (`acadus_kb/agent.py`): a loop over chat messages for
   `openai-compatible` and `anthropic-sdk` providers (add a
   `chat(messages, tools, model, effort)` method to those providers; the
   claude-cli provider does not need it). Tools run in-process through the
   registry; parallel tool calls in one turn are all answered in one
   message; a failing tool returns an error result, never crashes the
   loop. Caps: `web.ask_max_turns`, `web.ask_budget_usd`, and a wall-clock
   timeout. It emits the same event shapes that `start_ask` currently
   derives from Claude's stream-json, so the Ask page works unchanged.
   The system prompt is `prompts/ask.md`.
3. `web.ask_engine = "auto" | "claude-cli" | "harness"`; `auto` uses the
   harness when `provider.kind` is not `claude-cli`. Ask defaults to
   `model_ask` / `effort_ask`.
4. CLI: `acadus-kb ask "<question>" [--about ID] [--json]`, printing the
   answer and the tool calls it made; it uses the same engine selection.
5. `serve mcp --http --port N` (streamable HTTP transport from the `mcp`
   package) with the existing token check, so a remote client can reach
   a local KB; this is the building block the server uses in M4.

Edge cases with tests (scripted fake chat endpoint): a tool error mid-loop;
turn cap reached returns a partial answer with a clear note; budget cap;
the model calls an unknown tool; the model returns malformed tool
arguments; two parallel tool calls; the write tools (`mark`, `propose`)
work through the harness; Ask history list (`/api/asks`) still shows
harness runs.

Docs: `docs/web-ui.md` (Ask section: engines, models), `docs/cli.md`
(`ask`), `docs/mcp.md` (HTTP transport), `docs/agents.md`.

### M3. Personal state and KB kinds (`mt/3-personal-state`)

1. `kb.kind = "personal" | "shared"` in `acadus-kb.toml` (default
   `personal`; existing KBs are personal).
2. A personal-state interface (`acadus_kb/personal.py`) with two
   backends: `FilePersonalState` (today's behaviour: the `reading` block
   in paper frontmatter, `## Notes` in the paper body, `focus.concepts` in
   the config) and `OverlayPersonalState` (a per-user store; in this
   milestone a SQLite file implementation used for local upstream mirrors,
   with the same interface the server's DB backend implements in M4).
   Every reader of personal state goes through it: `mark`, the reading
   queue, the papers list filters, the Today view, the index's reading
   column (for a shared KB the index stores no reading status), `get`
   output, the MCP `mark` tool, and the web UI.
3. In a shared KB the validator rejects records whose `reading` block is
   anything other than absent, and `mark` without a user context is an
   error with a clear message. Team notes are the `## Notes` section.
4. `acadus-kb kind set shared` converts a personal KB into a shared one:
   it moves each paper's reading block and notes into the overlay for a
   named user (`--owner EMAIL`), leaves team notes empty unless
   `--keep-notes-as-team-notes`, and is reversible with
   `kind set personal --from-user EMAIL`. It refuses on a dirty git tree.
5. `strip_personal(record)` for contributions (M8): returns a copy with
   personal state removed and team notes kept only when asked.

Edge cases with tests: personal KB output unchanged everywhere (golden
comparisons against main for `get`, `queue`, `/api/papers`, MCP tools);
shared KB with two users marking the same paper differently, each sees
their own status in queue, papers list, Today, MCP `get`; the sql tool on
a shared KB exposes no reading status or notes of anyone; conversion
round trip preserves every byte of every record; conversion with
`human_reviewed` records; conversion refuses on a dirty tree.

Docs: `docs/architecture.md` (personal state, kinds), `docs/cli.md`.

### M4. Server core (`mt/4-server`)

The largest milestone. Package `acadus_kb/server/`, command
`acadus-kb serve server --config server.toml`.

1. **Control-plane schema** (SQLAlchemy Core, migrations as plain
   versioned functions run at startup, both SQLite and Postgres): users,
   groups (parent), memberships, kbs (slug, kind, name, folder,
   export remote, created_by), grants (kb, principal type, principal id,
   role), tokens (hashed with a per-token salt, owner, optional KB scope,
   read-only flag, expiry, last used), overlays (user, kb, node id,
   reading fields, notes text, updated_at), audit (actor, action, target,
   detail JSON, at), jobs (kb, kind, status, actor, started, finished,
   cost, run log path). Cache and ledger tables come in M5.
2. **Server config** (`server.toml`): data dir, database URL, auth mode,
   identity header name (default `X-Auth-Request-Email`), proxy secret
   header name and secret env var, admin emails, allowed email domains,
   model key env for server-run jobs, public base URL, export defaults.
3. **Auth**: `oidc` mode: discovery from `issuer` (`.well-known/openid-configuration`),
   authorization code flow with PKCE and a `state` and `nonce` bound to a
   short-lived signed cookie, the code exchanged at the token endpoint
   over TLS with the client secret from an env var; the ID token from the
   token endpoint is checked for `iss`, `aud`, `exp`, `nonce`,
   `email_verified`, and, when configured, the hosted-domain claim
   (`hd` for Google) against the allowed domains (OIDC Core 3.1.3.7 allows
   TLS validation of the issuer in place of a signature check for a token
   received directly from the token endpoint, so no JWT library is
   needed; if you add signature checking anyway, do it with JWKS and keep
   the dependency in the `server` extra). Config: `issuer`, `client_id`,
   `client_secret_env`, `scopes` (default `openid email profile`),
   `redirect_path` (default `/auth/callback`), `domain_claim`. Logout
   clears the session. `header` mode trusts the identity header only
   when the proxy secret header matches (constant-time compare);
   otherwise 401. `token` mode keeps a single admin bootstrap token for
   local use and tests. Tests for `oidc` use a local fake issuer
   (discovery, authorize redirect, token endpoint) and cover a wrong
   `state`, a replayed code, a wrong `aud`, an expired token, an
   unverified email, and a wrong hosted domain. PATs:
   `Authorization: Bearer acadus_pat_...`, minted and revoked in the web
   UI and with `acadus-kb server token create|list|revoke`. Users are
   created on first SSO login; emails outside allowed domains are
   rejected. A browser session after SSO is a signed, HttpOnly, SameSite
   cookie; state-changing requests from browsers need a CSRF token.
4. **Authorization**: one function `role_for(user, kb)` computing the max
   role over direct grants, group grants (including ancestor groups of
   the user's groups as defined in section 4), and `org` grants; admins
   are `owner`. Every route and every MCP tool checks it; reads of a KB
   the user cannot read return 404 (do not reveal existence).
5. **Multi-KB routing**: `/` lists the KBs the user can read (a KB
   switcher); `/kb/<slug>/` serves the existing web UI and
   `/kb/<slug>/api/...` the existing API, with the auth middleware in
   place of the token check and with personal state served from the
   overlay for the acting user; `/kb/<slug>/mcp` is MCP over HTTP with
   PAT auth, tools filtered by role. The web UI shows the user, their
   role, and hides controls they cannot use. Admin pages: users, groups,
   KBs, grants, tokens, audit log. Keep the existing UI style.
6. **Jobs**: a worker runs pipeline commands per KB as subprocesses
   (reuse `start_job`'s approach), one at a time per KB (the existing file
   lock), concurrently across KBs, with a global concurrency cap. Jobs are
   recorded and survive a server restart as `interrupted`. Server-run
   jobs use the server's model key.
7. **Git export**: after a job commits, push the KB folder to its export
   remote if configured (deploy key or token from a secret). Failures are
   recorded on the job and shown to maintainers; they never fail the job.
8. **Snapshot endpoint** for M6: `/kb/<slug>/api/snapshot` returns a
   tarball of the KB's committed content (no `.acadus-kb/`, no `.env`),
   with an ETag of the HEAD commit; 304 when unchanged.
9. **Admin CLI**: `acadus-kb server init|user|group|kb|grant|token`.
   `kb create --from-folder PATH` imports an existing KB (personal KBs
   are converted with M3's `kind set shared` when created as shared).

Edge cases with tests (this list is the minimum): header spoofing without
the proxy secret; wrong secret; missing header; disallowed domain; a user
removed from a group loses access on the next request; nested groups
grant access downward only; `org` grant; 404 for unreadable KBs on every
route, the snapshot, and MCP; a reader cannot call write routes or write
MCP tools; contributor cannot approve proposals; a revoked or expired PAT;
a KB-scoped PAT cannot reach another KB; a read-only PAT cannot write;
CSRF rejection; two users' overlays on the same KB never cross (every
route that returns personal state); the MCP `sql` tool and `/api/search`
on a shared KB never return overlay data; two jobs on one KB serialize,
jobs on two KBs run in parallel; server restart marks running jobs
interrupted; export push failure; path traversal in slugs and in
`kb://` resources; both SQLite and Postgres (Postgres via a
`ACADUS_TEST_PG_URL` env var; CI gets a Postgres service container).

Docs: new `docs/server.md` (concepts, roles, auth, admin CLI, API), new
`docs/teams.md` (the org model in plain terms with an example org), and
both added to `site/build.py`'s page list and the README.

### M5. Paper cache, near hits, ledger (`mt/5-paper-cache`)

1. **Cache record**: key `(text_hash, card_version)` where `card_version`
   is the model-free card stage version from M1. Payload: the raw card
   output before vocabulary resolution, the model, effort, producer
   (user), cost, created_at, the paper's metadata (`source_ids`, title,
   authors, year, venue, abstract), and a text fingerprint (MinHash, 128
   permutations over word 5-shingles of the normalized text; store only
   the signature, never the text).
2. **Backends**: `folder` (a directory shared by several local KBs on one
   machine, for example the plugin's per-project KBs) and `server`
   (`/api/cache/...` on the server, PAT auth, any authenticated user may
   look up; publishing requires a user). Config `[cache]`: `backend`,
   `path` or `url`, `publish` (default true when a backend is set),
   `near_hit` (`ask` default, `verify`, `off`), `near_hit_jaccard`
   (default 0.80). The server records lookup counts only, never who
   looked up what.
3. **Lookup at the card stage** (after acquire, so local text exists):
   - exact key hit: reuse; resolve against the local registry as if the
     card had just come back from the model; run the usual evidence check
     against local text (a no-op on identical text).
   - near hit: candidates sharing a normalized work identity (DOI,
     arXiv id without version, OpenAlex, S2), or a likely/possible match
     from `dedupe.py`'s scorer, or a fingerprint Jaccard at or above the
     threshold. For each, compute locally: the relation
     (`arxiv-version` with both version numbers, `preprint-published`,
     `same-work-different-text`, `similar-text`), the Jaccard, title and
     year differences, and the **quote survival**: the fraction of the
     cached card's quotes found verbatim in the local text by the existing
     evidence checker. Policy: `verify` reuses automatically when the work
     identity matches and survival is at least `card.evidence_ratio`;
     `ask` never reuses automatically. Undecided near hits file a
     `reuse-card` proposal (approve: reuse, dropping quotes not found
     locally; reject: card fresh on the next sync) and the paper is
     deferred, not carded, so no money is spent before a person decides.
   - interactive surfaces show near hits with all of the above and a
     choice: `sync --plan`, `add --plan`, the Drop page, and the paper's
     Source panel.
4. **Within one KB**: when a paper's text changes (a new arXiv version
   replaces the old text), apply the same quote-survival check to its
   existing card before marking it stale, and offer the same choice.
5. **Publish** after every successful card when `publish` is on.
6. **Ledger**: every card records whether it was paid or reused and the
   saving (the reused card's cost). `acadus-kb ledger [--by user|kb]`
   locally; on the server, per user and per KB, visible to admins and to
   KB maintainers for their KBs, and each user sees their own.
7. `sync --plan` and `add --plan` show `cards_reused`, `near_hits`, and
   the estimated saving.

Edge cases with tests: exact hit costs zero model calls; arXiv v1 cached,
v2 added: near hit with both versions shown; preprint cached by arXiv id,
journal version added by DOI: near hit through OpenAlex/S2 work id and
through title/author fallback; same title but different paper (a yearly
report): survival low, never auto-reused; a cached card made with an
older model is reused (model-change rule); a cached card from an older
card prompt is not an exact hit; quote survival below threshold under
`verify` files a proposal; approving and rejecting that proposal; server
down: the card stage cards normally and logs one warning; publish
disabled; folder backend shared by two KBs; concurrent publish of the
same key keeps one record; fingerprint never contains text.

Docs: `docs/teams.md` (cache section with the near-hit flow and a
screenshot of the near-hit choice), `docs/configuration.md`,
`docs/cli.md` (`ledger`, plan output), `docs/web-ui.md`.

### M6. Subscriptions and federation (`mt/6-federation`)

1. Config: `[[upstreams]]` with `name`, `url` (a hosted KB URL) or `path`
   (a local folder), `token_env`. Works for local and hosted personal KBs
   (on the server an upstream can be another hosted KB, resolved
   internally with the acting user's role).
2. `acadus-kb pull [NAME]` fetches each upstream's snapshot into
   `.acadus-kb/upstreams/<name>/` (derived, never committed), builds its
   index with the existing indexer, and records the ETag. Read commands
   never pull implicitly; the web UI shows when a mirror was last pulled
   and offers a pull button.
3. Federated reads: `search`, `get`, `neighbors`, `path`, `challenges`,
   `timeline`, `queue`, and the matching MCP tools and web views accept a
   layer selection (`local`, an upstream name, or `all`; default `local`
   for byte-identical behaviour when no upstream exists, `all` when one
   does). Every result carries `layer`. The `sql` tool ATTACHes each
   mirror's index as `up_<name>` and the docs give recipes.
4. Cross-layer identity: the same paper in two layers is recognized by
   normalized `source_ids` (not by paper id; preprint and journal ids
   differ). Results show "also in: hax".
5. Personal state on upstream records lives in the local overlay
   (`OverlayPersonalState`, file `overlay/` in the personal KB so it is
   committed with it). Marking an upstream paper read works from the CLI,
   MCP, and web UI.
6. "Copy into my KB": import an upstream paper into the local KB using its
   cached card (zero model calls when the cache has it).
7. Ask through the harness can use local and mirrored layers in one
   question.

Edge cases with tests: no upstreams: every output byte-identical to
before; an upstream removed from config leaves no stale results; a mirror
older than the upstream (304 path); an upstream the user lost access to
(403/404 → mirror marked stale, kept readable offline with a warning);
the same paper in local and upstream deduplicated in search results;
slug collisions between layers; an upstream paper marked read appears as
read in the queue; offline with mirrors present; an upstream that is a
local folder.

Docs: `docs/teams.md` (subscribing), `docs/queries.md` and
`skills/acadus-kb/references/sql.md` (kept identical; ATTACH recipes),
`docs/mcp.md` (layer argument), `docs/web-ui.md` (layer badges,
screenshot), the agent skill.

### M7. Vocabulary mappings (`mt/7-mappings`)

1. Files: `registry/mappings/<upstream>.json`, one object per mapping with
   SSSOM field names: `subject_id` (local slug), `predicate_id`
   (`skos:exactMatch`, `skos:closeMatch`, `skos:broadMatch`,
   `skos:narrowMatch`, `skos:relatedMatch`), `object_id` (upstream slug),
   `object_label`, `confidence`, `mapping_justification`
   (`semapv:LexicalMatching`, `semapv:ManualMappingCuration`,
   `semapv:SemanticSimilarityThresholdMatching` for the model's judgement),
   `author_id`, `mapping_date`, `subject_type` (`concept` or `challenge`).
   A JSON schema in `assets/schema/` and validator checks (targets exist
   in the mirror; one exactMatch per subject).
2. `acadus-kb mappings suggest [UPSTREAM]`: exact and normalized label or
   alias matches above `resolve.fuzzy_accept` become `exactMatch`
   automatically with `LexicalMatching`; the rest go to one light model
   call per batch (the adjudication prompt pattern: local entry, its
   definition, nearest upstream entries) that proposes a predicate or
   none; each becomes a `map-concept` proposal. `--plan` shows the cost.
   Runs automatically after a pull when `mappings.auto = true` (default
   true, light calls only).
3. `acadus-kb mappings export --sssom` writes standard SSSOM TSV.
4. Query use: search expands across `exactMatch` and `closeMatch` the way
   it expands aliases; `neighbors`/`path` can cross layers through
   mappings (`broadMatch` climbs into the upstream hierarchy); `get` on a
   concept shows its mappings.
5. Upstream changes after a pull: a mapping whose target was merged
   follows the redirect stub; a mapping whose target was deleted becomes a
   proposal to remap or drop.
6. Contributing a local concept with no mapping (M8) creates the mapping
   `exactMatch` when the upstream accepts it.

Edge cases with tests: two local concepts mapping to one upstream concept
(allowed for close/broad, not two exactMatch to different targets from one
subject); a local alias equal to an upstream label; upstream merge and
rename; rejected `map-concept` proposals are not re-filed from the same
evidence; challenges mapped the same way.

Docs: `docs/teams.md` (vocabulary section explaining SKOS predicates in
plain terms with an example), `docs/architecture.md`, `docs/cli.md`,
proposal kinds table.

### M8. Contributions and review (`mt/8-contributions`)

1. `acadus-kb contribute paper ID --to UPSTREAM [--team-notes]`,
   `contribute concept SLUG`, `contribute mapping ...`. A paper
   contribution sends the stripped record (`strip_personal`), its card
   payload (published to the cache if not yet), and metadata; the server
   files it as a `contribute-paper` proposal in the shared KB. Approving
   applies it through the normal writers (re-resolving against the shared
   registry, the validation gate, the evidence check against the server's
   text when available, else trusting the cache's quotes with
   `extraction.text_source = "contributed"`).
2. Review queue in the shared KB's web UI (the existing proposals view,
   filtered, with contributor, diff, and evidence). Maintainers
   approve/reject; contributors see the status of their contributions.
3. Attribution: additive frontmatter `contributed_by` and
   `contributed_at` on records that arrived by contribution; rendered in
   the web UI.
4. Every contribution, decision, and ACL change goes to the audit log.

Edge cases with tests: contributing a paper the shared KB already has
(dedupe → merge proposal, not a duplicate); contributing with personal
notes never leaks them (assert on the server-side record, proposal, git
export, and audit log); a reader cannot contribute; a contributor's
rejected contribution is not re-filed unchanged; contribution while the
shared KB is mid-sync (queued, not lost).

Docs: `docs/teams.md` (contributing and reviewing, screenshots of the
review queue), `docs/web-ui.md`.

### M9. Deployment (`mt/9-deploy`)

1. `deploy/k8s/` kustomize base for the `hax` namespace: Deployment (one
   replica, `Recreate`), Service, an Ingress without proxy auth (the
   server does OIDC itself; class `internal-nginx` so the host is
   internal-only, matching the SRE examples), PVC for KB folders, Secret
   templates (OIDC client secret, session signing key, model key, export
   deploy key, DB URL), an optional Postgres StatefulSet overlay, a
   NetworkPolicy so only the ingress controller reaches the pod, and
   liveness/readiness on `/healthz`. Document the one manual step: a GCP
   project with an Internal OAuth consent screen and a client whose
   redirect URI is `https://<host>/auth/callback`.
2. `docker/Dockerfile` gains the server extra; `docker-compose.server.yml`
   for local testing with Postgres and a fake proxy that sets the
   identity and secret headers.
3. Backups: document the PVC snapshot plus git export, and a
   `acadus-kb server backup` command that dumps the control-plane DB.

Docs: `docs/deployment.md` (new "Org server on Kubernetes" section),
`docs/server.md`.

### M10. acadus-plugin (`mt/10-plugin`, in the acadus-plugin repo)

Work in a git worktree of acadus-plugin (its main working tree has
uncommitted changes that are not ours; never touch them). Same branch
pattern there: `multi-tenancy` from `main`, milestone branch, PR.

1. Connection abstraction: a KB is reached by `folder` (today),
   `command` (a prefix such as `docker exec -i NAME` or `ssh HOST`), or
   `server` (URL plus PAT stored in the IDE's password safe like the
   Overleaf token).
2. Replace "one KB per project" with "one personal KB plus N subscribed
   shared KBs": settings UI to sign in to a server, list readable KBs,
   subscribe; the project's existing KB setting keeps working unchanged.
3. The KB editor (JCEF) can open a hosted KB's web UI with the PAT
   header injected for that origin only.
4. MCP toolset: `acadus_kb_status` reports upstreams and the server;
   new `acadus_kb_pull` and `acadus_kb_contribute`.
5. Minimum acadus-kb version bumps to the version this branch releases.

Edge cases with tests: no server configured: behaviour unchanged; expired
PAT; server unreachable; two projects subscribed to the same shared KB.

Docs: the plugin's `docs/knowledge-base.md`, README, and its CHANGELOG;
the decision in `docs/knowledge-base-integration-plan.md` updated.

### M11. Org scenario, polish, release (`mt/11-release`)

1. An end-to-end scenario test (`tests/test_org_scenario.py`) that builds
   a JetBrains-Research-like org on a real server process (SQLite and
   Postgres): groups `research` > `se-research` > `hax` >
   `hax-copilot-study`, `research` > `ml-research` > `ml4se`; users
   alice (HAX maintainer), bob (HAX member and in the project), carol
   (ML4SE), dave (research only), erin (outside the allowed domain), an
   admin; KBs `research-commons` (org reader, maintainers from each
   team), `hax`, `ml4se`, `hax-copilot-study`, hosted `u-alice`, and a
   local personal KB for bob. It walks through: carding, cache reuse
   across teams, arXiv and journal near hits, subscribing, overlays,
   mappings, contributions and review, ACL changes taking effect, PAT
   revocation, and a full leak audit (every route, MCP tool, snapshot,
   git export, and audit entry checked for another user's notes and
   reading state).
2. Screenshots for every new UI surface (Playwright, the same viewport
   and theme as the existing images in `docs/images/`).
3. Version 2.0.0: `pyproject.toml`, `__init__.py`, `.claude-plugin/plugin.json`,
   CHANGELOG section.
4. The final PR into main with a summary, the decisions, and how to try
   it.

## 7. Rules for every implementer

- Read this file, `CONTRIBUTING.md`, and the code you change before
  writing anything. Match the surrounding style: small modules, plain
  functions, docstrings that say why, no new frameworks.
- Test real behaviour, not mocks of our own code. Never reach a real
  model or a real external service in tests; use the scripted provider,
  `tests/helpers.py`, and local fake HTTP servers.
- Think through edge cases beyond the listed ones and test them. A
  security or privacy check gets a test that fails without the check.
- Documentation is part of the change. Docs describe each feature briefly
  but completely: what it does, how to use it, every config key and
  command flag, and what it costs. New UI gets a screenshot in
  `docs/images/`. New docs pages go into `site/build.py`'s page list.
- Prose rules for docs, prompts, UI text, commit messages, and PR text:
  no em dashes or en dashes (use commas, colons, parentheses); no "not X
  but Y" constructions; no "X rather than Y"; no openers like
  "Notably," or "Importantly,"; no unsupported evaluative claims.
- Commits: descriptive messages in the repo's existing style (imperative,
  a body that explains why). Never add `Co-Authored-By` or any AI
  attribution to commits or PRs.
- Do not push, open PRs, or merge; the orchestrator does that. Do not
  modify anything outside the worktree you were given.
- When this design is ambiguous or wrong for a case you hit, stop and
  report it with a proposed resolution, do not improvise silently.
