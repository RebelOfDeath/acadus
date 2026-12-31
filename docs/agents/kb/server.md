---
title: The org server
order: 500
description: Hosting knowledge bases for an organization covering server.toml, roles, sign-in, tokens, admin CLI, JSON API, jobs, export, backup, and limits.
section: Literature
---

`acadus-kb serve server` hosts knowledge bases for a research organization.
Each hosted KB is an ordinary acadus-kb folder and git repository on the
server's disk, so the pipeline, the validator, and the index run on it
unchanged. A control-plane database holds what spans KBs: people, groups,
grants, tokens, sessions, each person's private reading state, jobs,
contributions while they wait to be filed, and the audit log. It is SQLite for a small install and Postgres in production.

This page covers the server itself. [Teams](teams.md) explains the
organization model in plain terms, with a worked example.

People open `/`, pick a knowledge base, and use the same web UI as on their
own machine, at `/kb/<slug>/`. Agents reach each KB over MCP at
`/kb/<slug>/mcp` with a personal access token.

## Install and start

```sh
pip install 'acadus-kb[server]'          # adds SQLAlchemy and psycopg; the core install has neither
acadus-kb server init --config server.toml --data-dir /data --auth token
export ACADUS_SERVER_TOKEN=$(python -c 'import secrets; print(secrets.token_urlsafe(32))')
acadus-kb serve server --config server.toml --host 0.0.0.0 --port 8480
```

`server init` writes a commented `server.toml` when the file is missing,
creates the data dir, and applies the database migrations. Migrations also
run at every start, so an upgrade needs no separate step. `serve server`
listens on 127.0.0.1:8480 by default. `ACADUS_SERVER_CONFIG` can stand in
for `--config` on every command.

To run it on one machine with Postgres and a fake proxy, see [Local org server
with Docker Compose](deployment.md#local-org-server-with-docker-compose). For
the hall namespace, see [Org server on
Kubernetes](deployment.md#org-server-on-kubernetes), which covers the manifests,
the Google OAuth client, secrets, upgrades, and backups.

The data dir holds:

| Path | What it is |
|---|---|
| `kbs/<slug>/` | One hosted KB, a git repository |
| `jobs/<id>.log` | The output of each job |
| `deleted/` | Folders of deleted KBs, kept until `server kb purge` removes them ([Deleted KBs](#deleted-kbs)) |
| `backups/` | The default folder for `server backup` archives ([Backup and restore](#backup-and-restore)) |
| `snapshots/<slug>/` | The snapshot tarball of each KB's current commit, built once per commit |
| `control.sqlite` | The database, when `database_url` is empty |

## Concepts

- **User**: a person, identified by email. Accounts are created on first
  sign-in, or by an admin.
- **Group**: a named set of users with an optional parent, so divisions,
  teams, and projects nest. A grant to a group reaches its members and the
  members of every group below it; it never reaches up.
- **Hosted KB**: a KB folder with a slug (`hall`, `research-commons`,
  `u-alice`), a kind (`shared` or `personal`), and grants.
- **Grant**: a role on one KB for a user, a group, or `org` (every
  signed-in person).
- **Admin**: an email in `server.admins`, or a user with the admin flag. An
  admin is `owner` of every KB.
- **Personal state**: a person's reading status, personal notes, and focus
  concepts. In a shared KB it lives in the database, per person and per KB,
  and is never written to the KB's files, its git history, a snapshot, a
  job log, or the audit log.

## Roles

Roles are ordered; each includes the ones before it. A person's role on a
KB is the highest one any of their grants gives.

| Role | Can |
|---|---|
| `reader` | Read records, search, Ask, MCP read tools, download the snapshot, list jobs; keep their own reading state and notes on the KB |
| `contributor` | File proposals, add papers (upload to the inbox and start `add` jobs) |
| `maintainer` | Approve or reject proposals, start the other jobs (sync, promote, heal, re-card, and the rest), read job logs and export errors, edit team notes |
| `owner` | Change the KB's grants, delete it |

Setting a KB's export remote is for server admins only, since the server's
export token goes to that remote ([Git export](#git-export)).

A KB a person cannot read answers 404 on every route, the same answer as a
KB that does not exist. A role too low for a route answers 403.

A hosted personal KB keeps its owner's reading state and notes in its files,
so it accepts one grant: its owner. To share a KB, host it as shared.

## server.toml

Secrets never go into this file: each one is named by an `*_env` key and
read from that environment variable. A mode whose secret is missing refuses
to start.

```toml
[server]
data_dir = "/data"
database_url = ""                      # empty: SQLite at <data_dir>/control.sqlite
database_url_env = "ACADUS_DATABASE_URL"   # or read postgresql+psycopg://... from this variable
public_base_url = "https://kb.example.org"
admins = ["roham@example.org"]
allowed_domains = ["example.org"]
session_secret_env = "ACADUS_SESSION_SECRET"
session_hours = 168
import_dirs = []
trusted_proxies = []
mcp_cache_size = 64
job_database_url = ""
job_database_url_env = ""

[auth]
mode = "oidc"
identity_header = "X-Auth-Request-Email"
proxy_secret_header = "X-Acadus-Proxy-Secret"
proxy_secret_env = "ACADUS_PROXY_SECRET"
token_env = "ACADUS_SERVER_TOKEN"
token_user = "admin@localhost"
pat_default_days = 90
pat_max_days = 365
pat_max_per_user = 50
login_rate_per_minute = 30

[auth.oidc]
issuer = "https://accounts.google.com"
client_id = "1234.apps.googleusercontent.com"
client_secret_env = "ACADUS_OIDC_CLIENT_SECRET"
scopes = "openid email profile"
redirect_path = "/auth/callback"
domain_claim = "hd"

[jobs]
max_concurrent = 2
model_key_env = "ACADUS_MODEL_KEY"
timeout_s = 21600
pass_env = []
max_concurrent_asks = 4

[cache]
max_record_kb = 256
retention_days = 0

[provider]
kind = "anthropic-sdk"
base_url = ""
base_url_env = ""
api_key_env = "ANTHROPIC_API_KEY"
claude_bin = "claude"
model_card = "claude-sonnet-5-5"
model_light = "claude-sonnet-5-5"
model_synth = "claude-sonnet-5-5"
model_ask = "claude-opus-5-5"
# extra_headers = { "x-team" = "research" }

# [limits]                       # ceilings for Ask on hosted KBs; leave a key out for no ceiling
# ask_max_turns = 16
# ask_budget_usd = 1.0
# ask_timeout_s = 600

[export]
branch = "main"
debounce_s = 60
token_env = "ACADUS_EXPORT_TOKEN"
token_user = "x-access-token"
ssh_key_file = ""
known_hosts_file = ""
ssh_accept_new = false
allow_local = false
allowed_remote_prefixes = ["https://github.com/your-org/"]
```

| Key | Default | Meaning |
|---|---|---|
| `server.data_dir` | `data` | Hosted KBs, job logs, and the SQLite database. Relative paths are relative to `server.toml` |
| `server.database_url` | empty | A SQLAlchemy URL. `postgresql://` URLs use psycopg 3. Empty means SQLite in the data dir |
| `server.database_url_env` | empty | Read the URL from this variable instead (it usually carries a password) |
| `server.public_base_url` | `http://127.0.0.1:8480` | The address people open. The OIDC redirect URI is built from it, never from a request's Host header. With `https://`, cookies are `Secure` and the session cookie is named `__Host-acadus_session` |
| `server.admins` | `[]` | Emails that are admins whatever the database says |
| `server.allowed_domains` | `[]` | Email domains that may sign in; `["*"]` allows any. Required in `oidc` and `header` modes. Checked on every request, so narrowing it locks out existing sessions and tokens too |
| `server.session_secret_env` | `ACADUS_SESSION_SECRET` | The key that signs browser cookies (at least 16 characters). Required in `oidc` mode; elsewhere a missing key means a random one per process, and sessions end at restart |
| `server.session_hours` | `168` | How long a browser session lasts |
| `server.import_dirs` | `[]` | Folders the HTTP API may import KBs from. The CLI can import from anywhere |
| `server.trusted_proxies` | `[]` | CIDRs (or single addresses) of reverse proxies in front of the server. Only when a request's immediate peer is inside one of them is `X-Forwarded-For` read: the right-most address in it that is not itself a trusted proxy becomes the client address the sign-in rate limit keys on. A request from any other peer is keyed on its own address, whatever the header says, so a client cannot pick its own key. An unparseable header, or one with only trusted addresses, falls back to the peer |
| `server.mcp_cache_size` | `64` | Built MCP servers kept in memory for `/kb/<slug>/mcp`, one per KB, role, user, and token scope; at least 1 |
| `server.job_database_url` | empty | The database URL job processes use, for a role limited to the overlay tables ([Jobs](#a-database-role-for-jobs)). Empty: the server's own |
| `server.job_database_url_env` | empty | Read that URL from this variable instead |
| `auth.mode` | `token` | `oidc`, `header`, or `token` (below) |
| `auth.identity_header` | `X-Auth-Request-Email` | Header mode: the header that carries the email |
| `auth.proxy_secret_header` | `X-Acadus-Proxy-Secret` | Header mode: the header that carries the shared proxy secret |
| `auth.proxy_secret_env` | `ACADUS_PROXY_SECRET` | Header mode: the variable that holds the proxy secret |
| `auth.token_env` | `ACADUS_SERVER_TOKEN` | Token mode: the variable that holds the bootstrap admin token |
| `auth.token_user` | `admin@localhost` | Token mode: the account the bootstrap token signs in as (always an admin) |
| `auth.pat_default_days`, `auth.pat_max_days` | `90`, `365` | Personal access token lifetime when none is given, and the longest allowed |
| `auth.pat_max_per_user` | `50` | Live (not revoked, not expired) tokens one person may hold |
| `auth.login_rate_per_minute` | `30` | Requests to `/auth/login` and the OIDC callback per client address per minute; more get 429. Behind a reverse proxy the address is the proxy's unless `server.trusted_proxies` names it; without that, set this for the whole organization |
| `auth.oidc.issuer` | empty | The OIDC issuer; its discovery document is read from `<issuer>/.well-known/openid-configuration`. Must be `https://` (plain `http://` only on a loopback address) |
| `auth.oidc.client_id` | empty | The OAuth client id |
| `auth.oidc.client_secret_env` | `ACADUS_OIDC_CLIENT_SECRET` | The variable that holds the client secret |
| `auth.oidc.scopes` | `openid email profile` | Must include `openid` |
| `auth.oidc.redirect_path` | `/auth/callback` | The callback path; register `<public_base_url><redirect_path>` with the provider |
| `auth.oidc.domain_claim` | empty | A claim that must hold one of `allowed_domains`; `hd` for Google Workspace |
| `jobs.max_concurrent` | `2` | Jobs running at once across all KBs |
| `jobs.model_key_env` | `ACADUS_MODEL_KEY` | The server's model API key, for jobs and Ask (below) |
| `jobs.timeout_s` | `21600` (6 hours) | A job still running after this is killed with everything it started and marked `timed-out` |
| `jobs.pass_env` | `[]` | More variables jobs may see, for example `["HTTPS_PROXY", "SSL_CERT_FILE"]`; server secrets are never passed |
| `jobs.max_concurrent_asks` | `4` | Ask questions answered at once across the server; more get 429 |
| `cache.max_record_kb` | `256` | The largest record `POST /api/cache/records` accepts, from 1 to 4096; a larger one is a 400. Server-run jobs apply the same limit when they publish |
| `cache.retention_days` | `0` | The age `acadus-kb server cache prune` uses when no `--older-than` is given. `0` keeps every record; nothing prunes by itself |
| `provider.kind` | `anthropic-sdk` | The provider for every job and every Ask: `anthropic-sdk`, `openai-compatible`, or `claude-cli` ([below](#the-claude-cli-on-the-server)) |
| `provider.base_url`, `provider.base_url_env` | empty | The endpoint, or a variable that holds it (when the URL carries a secret). `openai-compatible` needs one of them, and `claude-cli` takes neither |
| `provider.api_key_env` | `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` for `openai-compatible`, or `CLAUDE_CODE_OAUTH_TOKEN` for `claude-cli` | The name a job reads the key under. With `claude-cli` it is `CLAUDE_CODE_OAUTH_TOKEN` (a subscription) or `ANTHROPIC_API_KEY` |
| `provider.claude_bin` | `claude` | `claude-cli`: the path or name of the Claude Code binary on the server. It replaces the KB's own |
| `provider.model_card`, `model_light`, `model_synth`, `model_ask` | `claude-sonnet-5-5` (three), `claude-opus-5-5` | The models jobs and Ask use |
| `provider.extra_headers` | `{}` | Headers sent with every model request. The table replaces the KB's own `provider.extra_headers`, empty or not, so a KB cannot add a header to the server's endpoint. The values sit in this file and are removed from job output; put a secret in `provider.base_url_env` instead |
| `limits.ask_max_turns`, `limits.ask_budget_usd`, `limits.ask_timeout_s` | unset | Ceilings for Ask on hosted KBs. The effective value is the smaller of the ceiling and the KB's `web.ask_max_turns`, `web.ask_budget_usd`, or `web.ask_timeout_s` (the KB's default when it sets none). Unset means no ceiling. Each must be positive |
| `export.branch` | `main` | The branch pushed to when a KB names none |
| `export.debounce_s` | `60` | At most one push per KB per this many seconds for commits made in the server process; the last change is always pushed. `0` pushes after every change |
| `export.token_env` | `ACADUS_EXPORT_TOKEN` | HTTPS remotes: a token sent as basic auth with `export.token_user` |
| `export.token_user` | `x-access-token` | The user name that goes with the token (GitHub's convention) |
| `export.ssh_key_file` | empty | SSH remotes: a deploy key file, for example a mounted secret |
| `export.known_hosts_file` | empty | SSH remotes: pinned host keys. Without it, SSH remotes are refused unless `export.ssh_accept_new` is set |
| `export.ssh_accept_new` | `false` | SSH remotes without `known_hosts_file`: accept a host key on first use |
| `export.allow_local` | `false` | Allow `file://` export remotes (tests and single-machine setups) |
| `export.allowed_remote_prefixes` | `[]` | Export remotes must start with one of these. Each is a scheme, a host, and a path ending in `/` (`https://github.com/your-org/`, `git@github.com:your-org/`). Empty: no KB can have an export remote |

## Signing in

### `oidc`

The server runs the OpenID Connect authorization code flow with PKCE
itself, so no proxy needs to sit in front of it, and personal access tokens
keep working for the CLI, MCP clients, and the plugin.

1. `GET /auth/login?next=/kb/hall/` redirects to the provider with a random
   `state`, a `nonce`, and a PKCE S256 challenge. Those values, and where to
   go afterwards, travel in a signed cookie that lasts ten minutes and is
   sent only to the callback path.
2. The provider sends the browser back to `/auth/callback`. The server
   checks `state` against the cookie, records it as used (a second use of
   the same response is refused), and exchanges the code at the token
   endpoint with the client secret and the PKCE verifier.
3. The ID token from the token endpoint is checked for `iss`, `aud` (and
   `azp` when there are several audiences), `exp`, `iat`, `nonce`,
   `email_verified`, the `domain_claim` when set, and the email's domain.
   OIDC Core 3.1.3.7 lets a client that receives the token directly from the
   token endpoint over TLS rely on TLS in place of checking the token's
   signature, so no JWT library is involved.
4. The account is created on first sign-in, a fresh session starts, and the
   browser goes to `next`, which may only be a path on this server.

For Google with an Internal consent screen, create an OAuth client of type
"Web application" with the redirect URI `https://<host>/auth/callback`, then:

```toml
[server]
public_base_url = "https://kb.example.org"
allowed_domains = ["example.org"]

[auth]
mode = "oidc"

[auth.oidc]
issuer = "https://accounts.google.com"
client_id = "1234.apps.googleusercontent.com"
domain_claim = "hd"
```

and set `ACADUS_OIDC_CLIENT_SECRET` and `ACADUS_SESSION_SECRET`. Any other
OIDC provider (Keycloak, Entra ID, Okta) works with its issuer URL.

### `header`

For an install that already runs an authenticating proxy (oauth2-proxy,
Istio with claim-to-header). The server trusts the identity header only when
the proxy secret header matches `$ACADUS_PROXY_SECRET`, compared in constant
time; a request without it, or with a wrong one, gets 401, so a request that
reaches the server around the proxy cannot claim an identity. Configure the
proxy to set both headers and to strip any copies a client sends.

```toml
[server]
allowed_domains = ["example.org"]

[auth]
mode = "header"
identity_header = "X-Auth-Request-Email"
proxy_secret_header = "X-Acadus-Proxy-Secret"
```

### `token`

For local use and tests: one bootstrap token, `$ACADUS_SERVER_TOKEN`, signs
in as `auth.token_user`, an admin. Send it as `Authorization: Bearer ...`,
or paste it on the `/auth/login` page to get a browser session. Everyone
else uses personal access tokens.

### Browser sessions and CSRF

A browser session is a random id kept in the database as its SHA-256, and
sent to the browser signed with HMAC-SHA256 in an `HttpOnly` cookie with
`SameSite=Lax`. Lax, because the provider returns the browser to the
callback with a cross-site top-level redirect, which a `Strict` cookie would
not accompany; Lax still keeps the cookie off cross-site POST, PUT, PATCH,
and DELETE requests. A new session id is minted at every sign-in and any
session the browser brought along is ended, so a session planted before
sign-in is never promoted. Signing out (`POST /auth/logout`) deletes the
session row, so the cookie stops working everywhere at once; deleting a user
ends their sessions too.

Cookies and the proxy's identity header are attached by the browser or the
proxy to any request, including one another site triggers. Every
state-changing request authenticated that way must therefore carry the CSRF
token from `GET /api/me` (`csrf_token`) in an `X-CSRF-Token` header (or a
`csrf` form field); without it the answer is 403. Requests with a bearer
token need none.

## Personal access tokens

The CLI, MCP clients, and the plugin authenticate with
`Authorization: Bearer acadus_pat_...` in every mode. A token belongs to one
person and acts with their roles. It can be limited to one KB (it then sees
only that KB and none of the admin or token routes) and made read-only (GET
requests only). Every token expires (`auth.pat_default_days` when no
lifetime is given, at most `auth.pat_max_days`) and records when it was last
used.

The token is `acadus_pat_<12 hex characters>_<secret>`. The server stores
the 12-character id and a salted SHA-256 of the secret, never the token, and
shows it once, when it is created. A wrong secret, an unknown id, a revoked
or an expired token all get the same 401 with the same message, and an
unknown id still costs a hash and a constant-time compare.

Each person creates and revokes their own tokens on the "My tokens" page
(`POST /api/tokens` from a signed-in browser), or an admin does with the
CLI. A token cannot create tokens. Admins can list and revoke anyone's. A
person holds at most `auth.pat_max_per_user` live tokens.

## The hosted web UI

![The knowledge base switcher](../../images/kb/server-switcher.png)

`/` lists the knowledge bases you can read, with your role on each, and
links to "My tokens" and, for admins, the admin pages. `/kb/<slug>/` is the
web UI described in [web-ui.md](web-ui.md), with these differences:

- The rail shows who is signed in, their role on this KB, and a switcher to
  the other KBs they can read. Controls the role cannot use are hidden (the
  Drop page for readers; healing, promotion, retries, and proposal
  decisions for readers and contributors), and the server refuses them
  anyway.
- Reading status, "my notes", the Today page's counts, the reading queue,
  and the Ask history are the signed-in person's own.
- On a shared KB's paper page, **team notes** (the record's `## Notes`) and
  **my notes** (private, in the database) are two sections. Every reader
  edits their own notes; maintainers edit team notes. In a hosted personal
  KB the page has one Notes section, its owner's.
- Add (contributors), heal, promote, and retry (maintainers) run as server
  jobs ([Jobs](#jobs)): one at a time per KB, on the server's key, each with
  an audit row. A second run on the same KB waits as `queued`, and the page
  says so.
- Ask runs in the server process through the agent harness
  ([agents.md](agents.md)) on `[provider]` and the server's key, with the
  tools the asker's role allows. Its history is kept per person in the
  database, never in the KB folder: an answer can quote the asker's own
  notes and reading state. The audit log records who asked and what it
  cost, never the question.
- An extension a KB enables adds its own views and routes ([Roles per
  route](#roles-per-route)); the page of a KB that enables none is unchanged.
- Proposal decisions, team notes, and proposals filed over MCP are
  committed to the KB's git repository, so the snapshot carries them, and
  exported to the KB's remote after a short debounce ([Git export](#git-export)).

![A paper with team notes and my notes](../../images/kb/paper-notes.png)

### My tokens

![My tokens](../../images/kb/tokens.png)

Create a token with a name, optionally one KB, a read-only flag, and an
expiry in days (at most `auth.pat_max_days`). The token appears once, with a
copy button; the list shows each token's prefix, scope, expiry, last use,
and state, with a revoke button. The page also shows how to connect Claude
Code and Codex to a KB ([MCP](#mcp)).

### Ledger

The Ledger page shows who paid for cards and what the paper cache saved, for
you, for the knowledge bases you maintain, or (for admins) for the whole
server ([The ledger](#the-ledger)). Each hosted knowledge base's rail links
to it with that knowledge base selected.

![The Ledger page](../../images/kb/ledger.png)

### Admin pages

Admins see Users (add, admin flag, delete), Groups (create inside a parent,
move, add and remove members, delete), Hosted KBs (create, export remote,
delete; imports run from the CLI), Grants (by KB; grant a role to a group, a
person, or `org`; remove), and the Audit log (filter by actor, action, and
target; page back with "Older"). Each page calls the admin API below, with
the CSRF token.

![Groups](../../images/kb/admin-groups.png)

![Grants](../../images/kb/admin-grants.png)

### Roles per route

Every route under `/kb/<slug>/` has a minimum role, set in one table
(`ROLES` in `server/kbweb.py`). A route that is missing from it answers 403,
and a test checks that every registered route has one.

| Route | Minimum role |
|---|---|
| `GET /kb/<slug>/` (the page), every `GET .../api/...` read route (overview, nodes, papers, source, search, get, neighbors, concepts, challenges, contradictions, timeline, queue, proposals) | reader |
| `POST .../api/mark`, `PUT .../api/notes/{id}`, `GET .../api/asks`, `POST .../api/ask` | reader (the person's own state only) |
| `GET .../api/stream/{id}` | reader; a job's stream only for the person who started it and maintainers, an Ask stream only for the asker |
| `GET .../api/near-hits/{id}` (the cached cards that may stand in for a paper's card) | reader |
| `POST .../api/inbox`, `.../api/unstage`, `.../api/plan`, `POST .../api/jobs` with `add` | contributor |
| `POST .../api/contributions`, `GET .../api/contributions` (your own), `POST .../api/contribute` | contributor ([Contributions](#contributions)) |
| `GET .../api/contributions?all=1` (everyone's) | maintainer |
| `POST .../api/near-hits/{id}` (reuse a cached card, card fresh, or mark a different paper), `POST .../api/proposals/{id}/approve` and `/reject`, `.../api/heal`, `.../api/heal-upload`, `.../api/retry-failed`, `.../api/promote`, `PUT .../api/team-notes/{id}`, `POST .../api/jobs` with any other kind, `GET .../api/jobs/{id}/log` | maintainer |
| `.../api/grants`, `DELETE .../api/kb` | owner |
| `PUT .../api/export` | owner and server admin |
| `.../api/x/<extension>/...` | the role the extension declares next to each route (`WebRoute(..., role="contributor")`); a route declared without one answers 403 |
| `GET .../{asset}` (the UI's scripts, styles, fonts), `GET .../x/<extension>/<file>` (an installed extension's script), `GET /assets/{name}` | none |

A KB the caller cannot read is 404 on all of them, the page included.

Every installed extension's routes are mounted under `/kb/<slug>/api/x/<extension>/`
for every KB, with their roles added to the table when the server starts. The
role and the KB lookup come first; then a request for an extension the KB does
not enable answers `404 Not Found`, the body of any unknown route. The
extension's files are public, like the core's, and are not tied to a KB: the
page names a script only for a KB that enables its extension, and a lookup on
the file would tell anyone which KBs exist and what they enable. The page
loads those scripts from its own origin, so the content security policy
(`script-src 'self'`) is unchanged. Extension routes outside a KB
(`server_routes` of the declaration) are declared by the mechanism and not
served.

An extension route that writes commits the extension's record folders to the
KB's repository (so the snapshot and the export carry them) and adds an
`ext.write` audit row with a message made of ids, never text. An extension route that calls
a model (ideation's `POST .../api/x/ideation/sessions/{id}/say`, `.../recap`,
and `.../transcripts/{id}/suggest`) needs the server's model key, takes a slot
of `jobs.max_concurrent_asks` for the length of the run, and answers through
`GET .../api/stream/{id}`, which only the person who started it can read, a
maintainer included. Its budgets are held to the server's ceilings, as
[Limits](#limits) says.

### Upstreams on the server

A hosted KB can subscribe to another KB on the same server
([federation.md](federation.md)) with an `[[upstreams]]` entry whose `url`
is `<public_base_url>/kb/<slug>`. The server reads that KB in place: there
is no mirror, Pull reports `hosted` and does nothing, and every read of the
upstream's layer checks the acting person's role there. Someone who cannot
read the upstream (or whose token is scoped to another KB) gets "upstream
... is not available to you" for that layer, and its papers never appear in
their results. Reading state and notes on upstream papers are kept per
person in the database. Copy into my KB needs the contributor role on this
KB and the reader role on the upstream, and runs as a `copy` job that opens
only the upstream the server checked. An upstream on another server is not
resolved; hosted KBs do not pull external mirrors.

| Route | Minimum role |
|---|---|
| `GET .../api/upstreams`, `POST .../api/pull` | reader |
| `POST .../api/copy` (plan or run) | contributor here, reader on the upstream |

### Contributions

A contributor sends a paper, a concept, or a challenge from their own
knowledge base with `acadus-kb contribute ... --to <upstream>`
([teams.md](teams.md#contributing-and-reviewing-in-detail)), which posts it to
`/kb/<slug>/api/contributions` with their PAT (a PAT needs no CSRF token; a
browser session does). A hosted personal KB sends one of its records with
`POST /kb/<own>/api/contribute`, which also needs the contributor role on the
target KB; a token scoped to the personal KB does not reach the target.
A kind an enabled extension adds (an `idea`, with `kind: "idea"`) takes the
same routes, the same `contributions` table, statuses, and audit rows, and is
accepted only by a KB that enables the extension (otherwise 400); its snapshot
carries the extension's public record folders (`ideas/`) and never a private
one.

The server checks the payload with the same code a shared folder uses
(`contributions.sanitize`): it is refused with 400 when it holds personal
state (a `reading` block or one of its fields, a key naming notes, a YAML
`reading:` block or a `## Notes` heading in any text), a field the format does
not name, or an id that is not one (a paper id is `name-xxxxxx`, a slug is
lowercase letters, digits, and dashes), and with 413 above the caps (1 MB of
JSON, 20 000 characters a text, 100 000 for team notes, 500 items a list, an
80 MB PDF that must start with `%PDF-` and match the size and SHA-256 in the
payload). A refusal is audited as `contribution.refused` with the kind and
status only.

A checked contribution becomes a row in the `contributions` table as
`queued`, with the checked payload, and the server files it at once as a
`contribute-paper` or `contribute-concept` proposal: under the KB's lock,
through the Store and the validation gate, then a commit to the KB's
repository. A PDF goes to the KB's `.acadus-kb/cache/pdf/`, outside git and
the snapshot. While a job runs on the KB (or another writer holds its lock),
the row stays `queued`; the worker files it when the job ends, the next
listing of contributions files it, and a server that restarts files what it
finds queued. Once filed, the row keeps ids, kind, title, and status only; the
proposal file is the one copy of the content. Jobs never read this table, so
the job database role needs no grant on it.

The same person sending the same item while it is `queued` or `open` gets a
no-op that names it; a contribution identical to a rejected one is a no-op
too. A decision on the Review page updates the row; the status is also
read back from the proposal file whenever contributions are listed, so a
decision made on the server's folder directly is seen too.

## MCP

`/kb/<slug>/mcp` serves the KB's MCP tools and `kb://` resources
([mcp.md](mcp.md)) over streamable HTTP. It takes a bearer token only (a
personal access token, or the bootstrap token in token mode): browser
cookies and the proxy's identity header are attached by the browser or the
proxy to any request, so they do not count here. The caller is the acting
user, so `get`, `queue`, and `mark` use their own reading state and notes,
and a proposal filed with `propose` names them. The tools offered follow the
caller's role: readers get the read tools and `mark`, contributors also
`propose`; a read-only token gets no write tools. A malformed `web.ask_*` key in the KB's own `acadus-kb.toml` makes the call fail with an error that names the key and the KB (as it does for Ask and the page routes), so the maintainer can fix it. Every tool runs under the server's provider and ceilings (the KB's own provider, endpoint, headers, key variable, and budgets are ignored, as on every hosted path), and an extension's tool that calls a model (ideation's `session_say`, `session_recap`, and `transcript_extract`) takes a slot of `jobs.max_concurrent_asks` for the length of the call and needs the server's model key, like Ask. A KB the caller cannot
read, or one outside a KB-scoped token, is 404. The transport is stateless
(each request stands alone), so there is no server-side session to take
over. The server builds the MCP server (the tools and the list of the KB's
`kb://` files) once per KB, role, user, and token scope, and reuses it until
the KB's HEAD, its index file, or its `acadus-kb.toml` changes; a commit by a
sync, a decision, or a `propose` call makes the next request rebuild it.
A KB that enables an extension also offers the extension's tools to the
roles they allow (a reader does not get its write tool), and the extension's
`private_dirs` are never `kb://` resources. Enabling or disabling an extension
edits `acadus-kb.toml`, which rebuilds the entry.
`server.mcp_cache_size` (default 64) bounds how many are kept, least recently
used first out. A tool that fails with a message written for people (an
unknown id, a bad argument) returns it; any other failure answers `Error
executing tool <name>` ([mcp.md](mcp.md#on-the-org-server)).

```sh
export ACADUS_PAT=acadus_pat_...      # from My tokens; limit it to the KB, read-only for reading
claude mcp add --transport http acadus-hall https://kb.example.org/kb/hall/mcp \
  --header "Authorization: Bearer $ACADUS_PAT"
```

For Codex, in `~/.codex/config.toml`:

```toml
[mcp_servers.acadus-hall]
url = "https://kb.example.org/kb/hall/mcp"
bearer_token_env_var = "ACADUS_PAT"
```

## The admin CLI

`acadus-kb server ...` works on the database and the data dir directly, with
no server running, and writes the same audit rows as the API with the actor
`cli:<login>`. Every command takes `--config` and prints a JSON line.

| Command | What it does |
|---|---|
| `server init [--data-dir DIR] [--auth oidc\|header\|token]` | Writes `server.toml` if missing, creates the data dir, migrates the database |
| `server user list` | Users with their admin status, groups, and last sign-in |
| `server user add EMAIL [--name N] [--admin]` | Adds a user; the email's domain must be allowed |
| `server user admin EMAIL on\|off` | Sets the database admin flag. An admin listed in `server.admins` stays one |
| `server user remove EMAIL` | Deletes a user with their tokens, sessions, memberships, grants, and personal state. Refused while they are the only owner of a KB |
| `server group list` | Groups with their parent and members |
| `server group add NAME [--parent P] [--description D]` | A new group, optionally inside another |
| `server group parent NAME [PARENT]` | Moves a group under another, or to the top without PARENT. A move that would make a group its own ancestor is refused |
| `server group remove NAME` | Deletes a group and its grants. Refused while it has child groups |
| `server group add-member NAME EMAIL`, `remove-member NAME EMAIL` | Direct membership; adding creates the user if needed |
| `server kb list` | Hosted KBs |
| `server kb create SLUG [--name N] [--kind shared\|personal] [--owner EMAIL] [--from-folder PATH [--keep-history]]` | Creates a KB (`acadus-kb init --kind ...` under `kbs/<slug>`) and grants `--owner` the owner role, or imports a folder (below) |
| `server kb export SLUG --remote URL [--branch B]`, `--clear` | Sets or clears the export remote; it must start with one of `export.allowed_remote_prefixes` |
| `server kb delete SLUG` | Deletes the KB's grants, personal state, Ask history, jobs, and KB-scoped tokens, and moves the folder to `deleted/`. Refused while a job is queued or running |
| `server kb purge [--older-than DAYS]` | Removes folders in `deleted/`: all of them, or those deleted at least DAYS days ago |
| `server grant list [SLUG]` | Grants, for one KB or all |
| `server grant add SLUG ROLE (--user EMAIL \| --group NAME \| --org)` | Sets a principal's role (replacing an earlier one) |
| `server grant remove SLUG (--user EMAIL \| --group NAME \| --org)` | Removes a grant |
| `server token create EMAIL [--name N] [--kb SLUG] [--read-only] [--expires-days N]` | Creates a token and prints it once |
| `server token list [EMAIL]` | Tokens with their prefix, scope, expiry, and state |
| `server token revoke ID` | Revokes a token |
| `server backup [--out FILE] [--format native\|json]` | Writes a `.tar.gz` with a dump of the control-plane database and a manifest of the KB folders ([Backup and restore](#backup-and-restore)) |
| `server restore FILE` | Loads a JSON backup into an empty database |
| `server cache stats` | Records in the paper cache, their size, and the lookup counts of the last seven days |
| `server cache prune [--older-than DAYS]` | Removes records published more than DAYS days ago (default `cache.retention_days`, which must then be above 0), with their index rows |

```sh
acadus-kb server group add research
acadus-kb server group add se-research --parent research
acadus-kb server group add-member se-research alice@example.org
acadus-kb server kb create research-commons --name "Research commons" --owner roham@example.org
acadus-kb server grant add research-commons reader --org
acadus-kb server grant add research-commons maintainer --group se-research
acadus-kb server token create alice@example.org --name laptop --kb research-commons --expires-days 30
```

Slugs and group names are 1 to 64 lowercase letters, digits, and dashes,
starting and ending with a letter or digit. A KB's folder is built only from
a slug that passed that check.

### Importing a folder

`kb create SLUG --from-folder PATH` brings an existing knowledge base in. A
git repository is cloned, so only committed content arrives (uncommitted
changes are listed in the result), and the source's hooks and git config do
not run on the server. A folder without git is copied (never its `.env`) and
committed. Folders with symbolic links are refused, and so is a repository
whose last commit stores one (mode 120000), even when the working tree no
longer has it. The derived caches under `.acadus-kb/cache/` are copied, so
texts and PDFs need no new download. The source folder is never changed.

The hosted KB starts with a **fresh history**: one commit holding the
imported tree after the conversion below. An export pushes the hosted KB's
whole history ([Git export](#git-export)), and the commits of a personal KB
hold its owner's reading blocks and notes from before the conversion moved
them out. `--keep-history` (CLI only) keeps the history, and is refused,
naming the reason, when any commit touched `overlay/` or a `.env` file, or,
for a personal KB imported as shared, any version of a paper held a
`reading` block or non-empty `## Notes`, or `acadus-kb.toml` listed focus
concepts.

- A personal KB imported as shared (`--kind shared`, the default, with
  `--owner EMAIL`) goes through `acadus-kb kind set shared --owner EMAIL`:
  each paper's reading block and notes, and the focus concepts, move to the
  owner's rows in the database, and `overlay/personal.sqlite` is deleted
  from the hosted copy. Rows the overlay held for other people are not
  imported; the result lists them.
- A shared KB brings the overlay rows of every person who has a server
  account; others are listed as not imported.
- A personal KB imported as personal stays as it is.

## The JSON API

Every route answers JSON (`{"error": "..."}` with 400, 401, 403, 404, 409,
or 413 on failure). Bodies are JSON objects of at most 1 MB.

| Method and path | Who | What |
|---|---|---|
| `GET /healthz` | anyone | `ok`, or 503 when the database is down (the readiness probe) |
| `GET /livez` | anyone | `ok` whenever the process answers, without touching the database (the liveness probe) |
| `GET /auth/login`, `POST /auth/login` | anyone | Starts sign-in (OIDC redirect, or the token form) |
| `GET /auth/callback` | anyone | The OIDC callback |
| `POST /auth/logout` | signed in | Ends the session |
| `GET /` | signed in | A page listing the KBs you can read |
| `GET /api/me` | signed in | Email, name, admin, how you signed in, the CSRF token, and your KBs with your role |
| `GET /api/kbs` | signed in | The KBs you can read, with your role |
| `GET /api/tokens` | signed in | Your tokens (admins: `?all=1` for everyone's) |
| `POST /api/tokens` | signed in, not with a token | `{name, kb?, read_only?, expires_days?}`; the answer holds the token once |
| `DELETE /api/tokens/{id}` | owner of the token, or admin | Revokes it |
| `GET, POST /api/admin/users` | admin | List; create `{email, name?, admin?}` |
| `PATCH /api/admin/users/{email}` | admin | `{admin: true\|false}` |
| `DELETE /api/admin/users/{email}` | admin | Delete |
| `GET, POST /api/admin/groups` | admin | List; create `{name, parent?, description?}` |
| `PATCH /api/admin/groups/{name}` | admin | `{parent: NAME\|null}` |
| `DELETE /api/admin/groups/{name}` | admin | Delete |
| `POST /api/admin/groups/{name}/members` | admin | `{email}` |
| `DELETE /api/admin/groups/{name}/members/{email}` | admin | Remove a member |
| `GET, POST /api/admin/kbs` | admin | List; create or import `{slug, name?, kind?, owner?, from_folder?}` (`from_folder` within `server.import_dirs`) |
| `PATCH /api/admin/kbs/{slug}` | admin | `{name?, export_remote?, export_branch?}` |
| `DELETE /api/admin/kbs/{slug}` | admin | Delete |
| `GET, POST /api/admin/grants` | admin | List (`?kb=SLUG`); set `{kb, principal_type: user\|group\|org, principal?, role}` |
| `DELETE /api/admin/grants/{id}` | admin | Remove |
| `GET /api/admin/tokens` | admin | Every token |
| `GET /api/cache/records/{card_version}/{text_hash}` | signed in, any token | One cache record with its card, or 404 |
| `GET /api/cache/candidates` | signed in, any token | Cache entries (no cards) that may be the same work: `card_version`, and any of `doi`, `arxiv`, `openalex`, `s2`, `title`, `author` (repeated), `year`, `fp` and `fp_kind` (a MinHash signature), `jaccard_min`, `limit` (at most 50) |
| `POST /api/cache/records` | signed in, a token not limited to one KB or read-only | Publish a record; `producer` is the caller. 201 when stored, 200 when the key already had a record (the first write is kept), 400 when malformed or over `cache.max_record_kb` |
| `GET /api/cache/stats` | signed in, any token | Records, bytes, and lookup counts per day |
| `GET /api/ledger` | signed in, a token not limited to one KB | The ledger: `?by=user\|kb\|day`, `?kb=SLUG`, `?days=N`. Your own rows, plus every row of the KBs you maintain; admins see all. `scope` says which |
| `GET /api/admin/audit` | admin | The audit log, newest first; `?limit`, `?before` (an id), `?actor`, `?action`, `?target` |
| `GET /api/admin/jobs` | admin | The latest jobs on every KB |
| `GET /kb/{slug}/api/info` | reader | The KB, your role, and its HEAD commit |
| `GET /kb/{slug}/api/snapshot` | reader | The committed tree as a tarball (below) |
| `GET /kb/{slug}/api/jobs` | reader | The KB's jobs (export errors only for maintainers) |
| `POST /kb/{slug}/api/jobs` | contributor for `add`, else maintainer | `{kind, args?}` starts a job; `{items, decisions?}` (the Drop page) starts an `add` |
| `GET /kb/{slug}/api/jobs/{id}` | reader | One job |
| `GET /kb/{slug}/api/jobs/{id}/log` | maintainer | Its output, as text |
| `GET, POST /kb/{slug}/api/grants` | owner | List; set `{principal_type, principal?, role}` |
| `DELETE /kb/{slug}/api/grants/{id}` | owner | Remove; the KB's last owner grant can only be removed by an admin |
| `PUT /kb/{slug}/api/export` | owner who is a server admin | `{remote, branch?}`; `remote: null` clears it |
| `DELETE /kb/{slug}/api/kb` | owner | Delete the KB |
| `PUT /kb/{slug}/api/notes/{id}` | reader | `{text}`: your own notes on a paper (an empty text clears them) |
| `PUT /kb/{slug}/api/team-notes/{id}` | maintainer | `{text}`: a shared KB's team notes on a paper |
| `POST /kb/{slug}/api/contributions` | contributor | A contribution ([Contributions](#contributions)): the JSON payload, or multipart with a `payload` part and a `pdf` part. 201 when filed, 202 when queued, 200 for a no-op |
| `GET /kb/{slug}/api/contributions` | contributor | Your contributions to this KB with their status; `?all=1` for everyone's (maintainer) |
| `POST /kb/{slug}/api/contribute` | contributor here, contributor on the upstream | `{kind: paper\|concept\|challenge, id, to, team_notes?, plan?}`: this hosted KB sends one of its records to its upstream `to` on this server |
| `/kb/{slug}/api/...` | see [Roles per route](#roles-per-route) | The web UI's API, as in [web-ui.md](web-ui.md) |
| `/kb/{slug}/mcp` | reader, bearer token | MCP ([MCP](#mcp)) |

```sh
curl -H "Authorization: Bearer $PAT" https://kb.example.org/api/me
curl -H "Authorization: Bearer $PAT" -X POST -H 'Content-Type: application/json' \
     -d '{"kind": "sync", "args": {"budget_usd": 5}}' https://kb.example.org/kb/hall/api/jobs
```

## The paper cache

The server keeps one paper cache for everyone who can sign in, in the
control-plane database. A card is stored once, under the hash of the paper's
text and the card stage's version; the card, the model, the cost, who paid, and
the paper's ids, title, and a MinHash fingerprint go with it. The text does
not. [paper-cache.md](paper-cache.md) describes the records, near hits, and
the choice in the web UI; this section is the server's side.

Who uses it:

- **Hosted knowledge bases** use it with no setting. A server-run job looks
  records up and publishes the cards it pays for in process, with the person
  who started the job as the producer.
- **A knowledge base on a laptop** sets `cache.backend = "server"`, `cache.url`,
  and `cache.token_env`, and reaches `/api/cache/...` with a personal access
  token. Any signed-in person may look records up, with a token limited to
  one KB too. Publishing needs a token that is neither limited to one KB nor
  read-only.

Storage and limits:

| Table | Holds |
|---|---|
| `cache_entries` | One row per card: key, text hash, card version, model, effort, producer (email text), cost, time, fingerprint, metadata, card |
| `cache_index` | Work ids, the 32 LSH bands of the fingerprint, and the bands of the title, under one index on kind and value |
| `cache_daily` | Lookups, hits, candidate searches, and publishes per day |
| `ledger` | One row per card paid, reused, or kept: time, person, knowledge base, event, cost or saving, model, paper id, and the producer of a reused card |

- The first write of a key wins, on SQLite and on Postgres. Two jobs that card
  the same text at once leave one record; the second publish returns `stored: false`.
- A record is refused with 400 when it is malformed or larger than
  `cache.max_record_kb`. The server cannot see the text, so it does not check
  that a fingerprint or card belongs to it.
- A candidate search reads a bounded number of rows (at most 450 candidate records
  and a few hundred index rows, however large the cache is). The probability
  of missing a similar text is in [paper-cache.md](paper-cache.md#candidate-search-at-scale).
- **What a lookup leaves.** One increment of that day's counter. No user, address, token,
  or key is stored, and the server writes no log line for a request. A reverse
  proxy in front may log request lines, which contain a text hash. A token's
  last-used time moves at most once a minute for any request.
- **Retention.** Records are kept until you remove them. `acadus-kb server cache prune
  --older-than DAYS` (or `cache.retention_days`) removes records by age; run it from
  a scheduled job if you want a limit. Ledger rows and daily counts are kept. Deleting a
  user keeps the producer name on their cards and their ledger rows as text.
- Publishing is not an audit event: the record carries its producer and time.

The cache is for cards of papers that may be shared across the organization. A team
whose knowledge base holds papers it must not list sets `cache.publish = false` in
that knowledge base's `acadus-kb.toml`; its jobs then still look records up and
still appear in the ledger, and publish nothing.

## The ledger

`GET /api/ledger`, the Ledger page (`/#/ledger`, with a link in each hosted
knowledge base's rail), and `acadus-kb ledger --server` show who paid for
cards and what reuse saved. A person sees their own rows, a knowledge base's
maintainers see every row of that knowledge base, and admins see everything.
The page groups by knowledge base, person, day, or card producer, over all time or the last 7
or 30 days, and shows the totals and your own. Details of what is recorded are in
[paper-cache.md](paper-cache.md#the-servers-ledger).

## Extension migrations

An installed extension can number its own migrations (`Extension.migrations`,
`(version, fn(connection))` pairs) and define its tables (`Extension.server_tables`,
a function of a SQLAlchemy `MetaData` that already holds the core tables, so a
foreign key to `kbs` or `users` resolves). Table names start with
`x_<extension with underscores>_`; a declaration with another name is a problem
and the extension is skipped. At start the server applies each installed
extension's pending migrations after the core's, each in its own transaction
under the same lock as the core's (an advisory lock on Postgres, `BEGIN
IMMEDIATE` on SQLite), re-checking that no other process applied it first, and
records it in `ext_migrations(extension, version, applied_at)`. That table is
created when the first installed extension declares migrations; the core
`schema_migrations` table and numbering never change for an extension. A
migration may create only the tables `server_tables` declares (a backup dumps
those and nothing else) and may not drop or change a table outside the
extension's prefix; one that does fails and is rolled back.

A failing core migration stops the server. A failing extension migration does
not: it is rolled back and reported (`doctor` and the process-wide problems),
and that extension is unavailable on this server until it is restarted with the
migration fixed. KBs that enable it list it as missing with the reason, its
routes answer 404 like a disabled extension's, its job kinds are refused, and
its page script is not loaded. Other extensions go on. Two installed extensions
whose names make one table prefix a prefix of the other's (`notes` and
`notes-extra`) are not both installed: the later one is skipped.

## Jobs

A job is one pipeline command on one hosted KB, run as a subprocess
(`python -m acadus_kb.server.jobrun`, the CLI with the KB's personal state
wired to the database). These can run:

| `kind` | Command | `args` |
|---|---|---|
| `add` | `add ITEMS --on-duplicate add` | `items` (staged `inbox/` files, DOIs, arXiv ids, or URLs), `decisions` (item to `skip`, `add`, or `attach:<paper id>`), `budget_usd` |
| `sync` | `sync` | `budget_usd`, `retry_failed`, `stale_limit` |
| `recard` | `recard` | `older_than_model`, `all`, `only` (paper ids), `budget_usd` |
| `promote` | `promote [--kind K --key KEY]` | `kind`, `key`, `budget_usd` |
| `heal` | `heal ID --retry`, or `--doi`, `--arxiv`, `--url`, `--text`, `--pdf` | `paper_id`, `action` (`retry`, `doi`, `arxiv`, `url`, `text`, `pdf`), `value`, `budget_usd` |
| `hygiene` | `hygiene` | `no_model`, `budget_usd` |
| `synth` | `synth --stale` | `budget_usd` |
| `dedupe`, `reindex`, `validate` | the command | none |

An extension adds kinds named `<extension>.<kind>` (`JobKind` in its
declaration: a function that checks `args` and returns the command line, the
argument names it accepts, and the minimum role). The command line must start
with the extension's own name, so a job runs `acadus-kb <extension> ...` and
nothing else. A KB that does not enable the extension refuses the kind with the
error any unknown kind gets. The `jobs.kind` column holds 32 characters, so
`<extension>.<kind>` is at most that long.

Arguments are typed and checked; nothing else reaches the command line. An
`add` item is a staged file in the KB's `inbox/` or an identifier, never
another path on the server. A `text` or `pdf` heal names a file the server
itself wrote under `.acadus-kb/uploads/`. `add` needs the contributor role,
every other kind a maintainer. In a shared KB, `sync` and `add` run with
`--user` set to the person who started them, so reading statuses that
sources set on new papers become theirs.

One job runs at a time per KB; a second one waits as `queued`. Jobs on
different KBs run in parallel, up to `jobs.max_concurrent`. A job's status is
`queued`, `running`, `success`, `failure`, `interrupted`, or `timed-out`: a
job that was queued or running when the server stopped is marked
`interrupted` at the next start and is not rerun, and a job still running
after `jobs.timeout_s` is killed with every process it started.

Server-run jobs and Ask bill the server's model key and use the `[provider]`
table of server.toml: its `kind`, `base_url`, `base_url_env`, `api_key_env`,
models, and `extra_headers` replace the KB's own, so a KB's `acadus-kb.toml`
cannot send the key to another endpoint, read it under another name, or add
headers to the server's endpoint. Everything else in the KB's config (efforts,
budgets, pricing) still applies, except that `[limits]` caps the KB's Ask
limits.

A job's environment is built from an allowlist: `PATH`, `HOME`, `LANG`,
`TZ`, the variables in `jobs.pass_env`, `$ACADUS_MODEL_KEY` under the name
`provider.api_key_env` gives, the variable `provider.base_url_env` names,
and the database URL. No other variable of the server's reaches it. The key
and every server secret are removed from the output before it is written to
the log. The cost each job reports is stored on its row; `budget_usd` caps
it as on the CLI.

### The Claude CLI on the server

With `provider.kind = "claude-cli"`, jobs and Ask run `claude -p` on the
server. It signs in with the value of `$ACADUS_MODEL_KEY`, which is one of two
things:

- **A Claude subscription** (the default, `provider.api_key_env =
  "CLAUDE_CODE_OAUTH_TOKEN"`). Run `claude setup-token` on a machine with a
  browser and store the token it prints as `ACADUS_MODEL_KEY`. The calls count
  against the plan's usage limits, and the costs Acadus shows are what the API
  would have charged.
- **An API key** (`provider.api_key_env = "ANTHROPIC_API_KEY"`), billed per
  token.

```toml
[auth]
mode = "token"
token_user = "you@example.org"

[provider]
kind = "claude-cli"
model_card = "claude-sonnet-5-5"
model_ask = "claude-haiku-5-5"
```

A subscription is for its owner's own use, so the server accepts one only with
`auth.mode = "token"` and uses it only for `auth.token_user`. Anyone else gets
an error for Ask and for every job that can call a model. `dedupe`, `reindex`,
`validate`, and `hygiene` with `no_model` still run for them. An API key serves
everyone and works in every mode.

`claude` gets the same small environment as a job (`PATH`, `HOME`, `LANG`,
`TZ`, `jobs.pass_env`, and the login) and a settings folder of its own,
`<data_dir>/claude`, so the settings and login of the account the server runs
as are not used. With a subscription, `jobs.pass_env` may not name a variable
that starts with `ANTHROPIC_` or `CLAUDE_CODE_`.

Ask attaches an MCP server (`python -m acadus_kb.server.mcprun`) that opens the
hosted KB with the asker's role, reading state, and notes, the upstreams they
may read, and only Ask's own read tools. Ask uses `provider.model_ask` at the
KB's `provider.effort_ask`, and a run longer than `web.ask_timeout_s` is stopped.

The server's image has no Claude Code unless it is built with
`--build-arg WITH_CLAUDE_CLI=1` ([deployment.md](deployment.md#in-a-container)).
The server warns at startup when it cannot find the binary.

### A database role for jobs

A job reaches the database to read and write personal state (a merge
or a rename moves people's rows) and to use the paper cache and the ledger. On Postgres it can use a role limited to
those tables, given as `server.job_database_url` (or
`server.job_database_url_env`):

```sql
CREATE ROLE acadus_job LOGIN PASSWORD '...';
GRANT CONNECT ON DATABASE acadus TO acadus_job;
GRANT USAGE ON SCHEMA public TO acadus_job;
GRANT SELECT, INSERT, UPDATE, DELETE ON overlays, overlay_focus TO acadus_job;
GRANT SELECT (id, email) ON users TO acadus_job;
-- the paper cache and the ledger (a job publishes cards and records what it paid and saved)
GRANT SELECT, INSERT ON cache_entries, cache_index, ledger TO acadus_job;
GRANT SELECT, INSERT, UPDATE ON cache_daily TO acadus_job;
GRANT USAGE ON SEQUENCE ledger_id_seq TO acadus_job;
```

An installed extension's tables (`x_<extension>_...`) are not in that list.
A job of the extension that reads or writes one needs its own grant, which the
extension's documentation names; without it the job fails on that table and
nothing else.

```toml
[server]
job_database_url_env = "ACADUS_JOB_DATABASE_URL"   # postgresql://acadus_job:...@db/acadus
```

## Git export

When a KB has an export remote and a job moves its HEAD (a sync that
committed, for example), the worker pushes `HEAD` to the remote's branch
(`export_branch`, else `export.branch`). The outcome is stored on the job as
`export_status` (`pushed`, `failed`, or `none` when no remote is set) and
`export_error`, which maintainers see; a failed push never fails the job.

Commits the server makes itself (a proposal decision, a team-notes edit, a
proposal or contribution filed over MCP or the API) are exported too, but not
one push each. The first change after a quiet period pushes at once, in the
background; further changes inside `export.debounce_s` (default 60 seconds)
of that push wait and go out together when the window ends, so a KB is pushed
at most once per `export.debounce_s` and the last change always reaches the
remote. A change still waiting when the server stops is pushed during
shutdown. A push that fails has no job row to hold its error, so it is written
to the audit log as `export.failed` (target the KB's slug, with the error and
`source: web-commit`); the request that made the change is not affected. A successful push is logged at debug level only (logger `acadus_kb.server.export`), with no audit row.

Only a server admin sets a KB's export remote (`PUT /kb/<slug>/api/export`,
`PATCH /api/admin/kbs/<slug>`, or `server kb export`), because the server's
export token goes to it. A remote must start with one of
`export.allowed_remote_prefixes`; with none configured, no KB can export.
Remotes are `https://`, `ssh://`, or `user@host:path` (`file://` only with
`export.allow_local`). Transport helpers such as `ext::`, which run commands,
URLs with a password inside, and URLs with `.` or `..` segments, `%`, `\`,
`?`, or `#` are refused. The same checks run again before every push, so a
remote saved before a rule changed is refused too; the job then records
`export_status = failed` with the reason.

Credentials come from the environment: an HTTPS token goes to git as an
`http.extraHeader` through `GIT_CONFIG_*` variables, never on the command
line; an SSH deploy key goes through `GIT_SSH_COMMAND`. SSH host keys are
checked against `export.known_hosts_file`; without one, SSH remotes are
refused unless `export.ssh_accept_new = true` accepts a host key the first
time it is seen. Error text has the token removed before it is stored.

The push sends `HEAD`, which carries the hosted KB's **whole history**. A
shared KB never commits personal state, so its own commits carry none; an
imported KB starts with a fresh history for the same reason
([Importing a folder](#importing-a-folder)).

## Snapshot

`GET /kb/<slug>/api/snapshot` returns a gzipped tarball of the KB's
committed tree at HEAD (`git archive`), for subscribers that mirror a KB.
The archive never contains `overlay/`, `.acadus-kb/`, any `.env` file, or a
link, even when one was committed by mistake. It also leaves out the
`private_dirs` of the extensions this KB enables (a KB that enables nothing
leaves nothing out, so its snapshot, file name, and `ETag` are as before
extensions existed); the file name and the `ETag` then carry a short digest of
the folders left out, so enabling an extension later never serves, or lets a
mirror keep, an older snapshot that holds them. Its `ETag` is the HEAD commit;
a request with a matching `If-None-Match` gets `304 Not Modified` and no
body. The same commit always gives the same bytes: the tarball is built once
per commit into `<data_dir>/snapshots/<slug>/` and served from there, and
the file of the previous commit is removed.

## Backup and restore

`acadus-kb server backup [--out FILE] [--format native|json]` writes one
`.tar.gz` (default `<data_dir>/backups/acadus-kb-backup-<UTC time>.tar.gz`,
mode 0600) with:

- `manifest.json`: the time, the schema version, the dump's form, row counts per
  table, and each hosted KB's slug, kind, folder, export remote, whether the
  folder exists, and its git HEAD;
- one dump of the database. SQLite: `control.sqlite` from SQLite's online backup
  API, a consistent copy while the server runs. Postgres: `control.sql` from
  `pg_dump` when it is on `PATH` and succeeds, otherwise `control.json`, a
  logical export of every table read in one `REPEATABLE READ` read-only
  transaction (the manifest says why). `--format json` always writes
  `control.json`.

Tables an installed extension adds (`x_<extension>_...`) and the `ext_migrations`
rows that record which of its migrations ran are dumped with the core's, and
the manifest lists them under `extension_tables`. A restore loads the tables of
the extensions installed on the target and skips the others with a note in its
result (`notes`); the target keeps the `ext_migrations` rows its own start-up
wrote, and a backup that holds a newer migration of an extension than the
target knows is refused.

Browser sessions and sign-in states are left out of the JSON export, so people
sign in again after a restore. The archive holds personal reading state, notes,
Ask history, and token hashes. The KB folders are not in it: back them up with
volume snapshots and git export ([Git export](#git-export)). The backup writes a
`server.backup` audit row after the dump.

`acadus-kb server restore FILE` reads the JSON form (the archive, or a bare
`control.json`) into an **empty** database of either kind: SQLite from a
Postgres backup and the reverse both work. It refuses a database that already
has rows, a backup from a newer schema than this release knows, and unknown
tables or columns. The load is one transaction, so a failure changes nothing;
on Postgres it then resets the id sequences. It writes a `server.restore` audit
row and compares each KB in the manifest with the folder on disk: `same`,
`differs` (another HEAD), or `missing`. The other two forms restore directly: copy
`control.sqlite` over the database file with the server stopped, or load
`control.sql` with `psql -f` into an empty database.

## The audit log

Every state change writes a row in the same transaction as the change:
users, admin flags, groups, memberships, KBs, imports, export remotes,
grants, tokens, sign-ins and sign-outs, job starts, interrupted and
timed-out jobs, failed exports, proposal decisions (`proposal.approve`,
`proposal.reject`), contributions (`contribution.received`,
`contribution.filed`, `contribution.approved`, `contribution.rejected`,
`contribution.obsolete`, and `contribution.refused` for a payload the server
turned down; each with the KB, the contribution's id, its kind, and the
proposal id, never its content), team notes edits (`kb.team_notes`), Ask runs (`ask`,
with the model and cost), and purges (`kb.purge`), backups (`server.backup`), and restores (`server.restore`). An admin reading a KB
they hold no grant on is recorded as `admin.read` with the route, at most
once per KB and route every ten minutes. A row has the time, the actor (an
email, `cli:<login>`, or `system`), the action, the target, and a JSON
detail. Personal state and Ask questions are never audited, so the log does
not show who read, annotated, or asked what. Admins read it with
`GET /api/admin/audit` or on the Audit log page.

## Deleted KBs

Deleting a KB removes its database rows at once (grants, everyone's personal
state on it, Ask history, jobs, KB-scoped tokens) and moves its folder to
`<data_dir>/deleted/<slug>-<UTC time>-<random>/`, where an admin can restore
it by hand. The folder holds the records and their git history, never
personal state of a shared KB. Nothing removes it automatically; run

```sh
acadus-kb server kb purge --older-than 30     # folders deleted at least 30 days ago
acadus-kb server kb purge                     # every folder in deleted/
```

on a schedule that fits your retention rules. Each purge writes a `kb.purge`
audit row listing the folders it removed.

## Limits

| What | Limit |
|---|---|
| Request bodies | 1 MB (uploads to the inbox and for healing: 80 MB; a contribution's payload 1 MB, its PDF 80 MB) |
| Sign-in requests | `auth.login_rate_per_minute` per client address (the proxy's own address, or the client's behind a proxy listed in `server.trusted_proxies`) |
| Live tokens per person | `auth.pat_max_per_user` |
| Extensions on a hosted KB | The server marks every hosted KB it opens, and every job it runs, as forced (`server.forced`). An extension's own model and effort keys (for example `[ideation] model`) are then ignored and its stages use the core `provider` keys, which the server forces. Each of an extension's own budget keys is held to `limits.ask_budget_usd` when it is set, and the smaller of the two wins. For ideation these are `[ideation] turn_budget_usd`, `recheck_budget_usd`, `recap_budget_usd`, and `transcript_budget_usd`; a caller's `budget_usd` can only lower what remains, never raise it. No turn's engine budget is larger than `web.ask_budget_usd`, which is itself held to the same ceiling. The rule lives in `extensions.stage_model`, `extensions.stage_effort`, and `extensions.capped_budget`, so every extension gets it |
| Questions answered at once | `jobs.max_concurrent_asks`; each one is capped by the KB's `web.ask_max_turns`, `web.ask_budget_usd`, and `web.ask_timeout_s`, each held to the server's `limits.ask_*` ceiling when one is set |
| Job run time | `jobs.timeout_s` |
| Ask across a restart | An Ask in progress does not survive one. It runs in the server process and streams through memory, and its answer is saved to the person's history only when it finishes. A restart or crash while a question is running ends the stream and drops the answer: nothing is saved, and the person asks again. Finished answers are in the database and stay |
| Email addresses | 320 characters |

In header mode, a request reads the database and writes only to create a
new account or to update the person's last-seen time, at most once a
minute. A request with two copies of the identity header, the proxy secret
header, or `Authorization` is refused with 400, since which copy the proxy
set cannot be told apart.
