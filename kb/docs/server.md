# The org server

`acadus-kb serve server` hosts knowledge bases for a research organization.
Each hosted KB is an ordinary acadus-kb folder and git repository on the
server's disk, so the pipeline, the validator, and the index run on it
unchanged. A control-plane database holds what spans KBs: people, groups,
grants, tokens, sessions, each person's private reading state, jobs, and the
audit log. It is SQLite for a small install and Postgres in production.

This page covers the server itself. [Teams](teams.md) explains the
organization model in plain terms, with a worked example.

Status: this release has sign-in, authorization, the admin API and CLI,
hosted KB folders, jobs, git export, and the snapshot endpoint. The web UI,
its JSON API, and MCP over HTTP for each hosted KB (under `/kb/<slug>/`)
arrive in the next release; until then `/` lists the KBs you can read.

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

The data dir holds:

| Path | What it is |
|---|---|
| `kbs/<slug>/` | One hosted KB, a git repository |
| `jobs/<id>.log` | The output of each job |
| `deleted/` | Folders of deleted KBs, kept so an admin can restore one by hand |
| `control.sqlite` | The database, when `database_url` is empty |

## Concepts

- **User**: a person, identified by email. Accounts are created on first
  sign-in, or by an admin.
- **Group**: a named set of users with an optional parent, so divisions,
  teams, and projects nest. A grant to a group reaches its members and the
  members of every group below it; it never reaches up.
- **Hosted KB**: a KB folder with a slug (`hax`, `research-commons`,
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
| `contributor` | File proposals, contribute papers, concepts, and mappings, add papers to the inbox |
| `maintainer` | Approve or reject proposals, start jobs (sync, promote, heal, re-card, and the rest), read job logs and export errors, edit team notes |
| `owner` | Change the KB's grants, set its export remote, delete it |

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

[auth]
mode = "oidc"
identity_header = "X-Auth-Request-Email"
proxy_secret_header = "X-Acadus-Proxy-Secret"
proxy_secret_env = "ACADUS_PROXY_SECRET"
token_env = "ACADUS_SERVER_TOKEN"
token_user = "admin@localhost"
pat_default_days = 90
pat_max_days = 365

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

[export]
branch = "main"
token_env = "ACADUS_EXPORT_TOKEN"
token_user = "x-access-token"
ssh_key_file = ""
known_hosts_file = ""
allow_local = false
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
| `auth.mode` | `token` | `oidc`, `header`, or `token` (below) |
| `auth.identity_header` | `X-Auth-Request-Email` | Header mode: the header that carries the email |
| `auth.proxy_secret_header` | `X-Acadus-Proxy-Secret` | Header mode: the header that carries the shared proxy secret |
| `auth.proxy_secret_env` | `ACADUS_PROXY_SECRET` | Header mode: the variable that holds the proxy secret |
| `auth.token_env` | `ACADUS_SERVER_TOKEN` | Token mode: the variable that holds the bootstrap admin token |
| `auth.token_user` | `admin@localhost` | Token mode: the account the bootstrap token signs in as (always an admin) |
| `auth.pat_default_days`, `auth.pat_max_days` | `90`, `365` | Personal access token lifetime when none is given, and the longest allowed |
| `auth.oidc.issuer` | empty | The OIDC issuer; its discovery document is read from `<issuer>/.well-known/openid-configuration`. Must be `https://` (plain `http://` only on a loopback address) |
| `auth.oidc.client_id` | empty | The OAuth client id |
| `auth.oidc.client_secret_env` | `ACADUS_OIDC_CLIENT_SECRET` | The variable that holds the client secret |
| `auth.oidc.scopes` | `openid email profile` | Must include `openid` |
| `auth.oidc.redirect_path` | `/auth/callback` | The callback path; register `<public_base_url><redirect_path>` with the provider |
| `auth.oidc.domain_claim` | empty | A claim that must hold one of `allowed_domains`; `hd` for Google Workspace |
| `jobs.max_concurrent` | `2` | Jobs running at once across all KBs |
| `jobs.model_key_env` | `ACADUS_MODEL_KEY` | The server's model API key for jobs (below) |
| `export.branch` | `main` | The branch pushed to when a KB names none |
| `export.token_env` | `ACADUS_EXPORT_TOKEN` | HTTPS remotes: a token sent as basic auth with `export.token_user` |
| `export.token_user` | `x-access-token` | The user name that goes with the token (GitHub's convention) |
| `export.ssh_key_file` | empty | SSH remotes: a deploy key file, for example a mounted secret |
| `export.known_hosts_file` | empty | SSH remotes: pinned host keys; without it, a host key is accepted on first use |
| `export.allow_local` | `false` | Allow `file://` export remotes (tests and single-machine setups) |

## Signing in

### `oidc`

The server runs the OpenID Connect authorization code flow with PKCE
itself, so no proxy needs to sit in front of it, and personal access tokens
keep working for the CLI, MCP clients, and the plugin.

1. `GET /auth/login?next=/kb/hax/` redirects to the provider with a random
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
OIDC provider (JetBrains Hub, Keycloak, Entra ID) works with its issuer URL.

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

Each person creates and revokes their own tokens (`POST /api/tokens` from a
signed-in browser, or an admin with the CLI). A token cannot create tokens.
Admins can list and revoke anyone's.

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
| `server kb create SLUG [--name N] [--kind shared\|personal] [--owner EMAIL] [--from-folder PATH]` | Creates a KB (`acadus-kb init --kind ...` under `kbs/<slug>`) and grants `--owner` the owner role, or imports a folder (below) |
| `server kb export SLUG --remote URL [--branch B]`, `--clear` | Sets or clears the export remote |
| `server kb delete SLUG` | Deletes the KB's grants, personal state, jobs, and KB-scoped tokens, and moves the folder to `deleted/`. Refused while a job is queued or running |
| `server grant list [SLUG]` | Grants, for one KB or all |
| `server grant add SLUG ROLE (--user EMAIL \| --group NAME \| --org)` | Sets a principal's role (replacing an earlier one) |
| `server grant remove SLUG (--user EMAIL \| --group NAME \| --org)` | Removes a grant |
| `server token create EMAIL [--name N] [--kb SLUG] [--read-only] [--expires-days N]` | Creates a token and prints it once |
| `server token list [EMAIL]` | Tokens with their prefix, scope, expiry, and state |
| `server token revoke ID` | Revokes a token |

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
committed. Folders with symbolic links are refused. The derived caches under
`.acadus-kb/cache/` are copied, so texts and PDFs need no new download. The
source folder is never changed.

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
| `GET /healthz` | anyone | `ok`, or 503 when the database is down |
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
| `GET /api/admin/audit` | admin | The audit log, newest first; `?limit`, `?before` (an id), `?actor`, `?action`, `?target` |
| `GET /api/admin/jobs` | admin | The latest jobs on every KB |
| `GET /kb/{slug}/api/info` | reader | The KB, your role, and its HEAD commit |
| `GET /kb/{slug}/api/snapshot` | reader | The committed tree as a tarball (below) |
| `GET /kb/{slug}/api/jobs` | reader | The KB's jobs (export errors only for maintainers) |
| `POST /kb/{slug}/api/jobs` | maintainer | `{kind, args?}` starts a job |
| `GET /kb/{slug}/api/jobs/{id}` | reader | One job |
| `GET /kb/{slug}/api/jobs/{id}/log` | maintainer | Its output, as text |
| `GET, POST /kb/{slug}/api/grants` | owner | List; set `{principal_type, principal?, role}` |
| `DELETE /kb/{slug}/api/grants/{id}` | owner | Remove; the KB's last owner grant can only be removed by an admin |
| `PUT /kb/{slug}/api/export` | owner | `{remote, branch?}`; `remote: null` clears it |
| `DELETE /kb/{slug}/api/kb` | owner | Delete the KB |

```sh
curl -H "Authorization: Bearer $PAT" https://kb.example.org/api/me
curl -H "Authorization: Bearer $PAT" -X POST -H 'Content-Type: application/json' \
     -d '{"kind": "sync", "args": {"budget_usd": 5}}' https://kb.example.org/kb/hax/api/jobs
```

## Jobs

A job is one pipeline command on one hosted KB, run as a subprocess
(`python -m acadus_kb.server.jobrun`, the CLI with the KB's personal state
wired to the database). These can run:

| `kind` | Command | `args` |
|---|---|---|
| `sync` | `sync` | `budget_usd`, `retry_failed`, `stale_limit` |
| `recard` | `recard` | `older_than_model`, `all`, `only` (paper ids), `budget_usd` |
| `promote` | `promote` | `budget_usd` |
| `heal` | `heal ID --retry` | `paper_id`, `budget_usd` |
| `hygiene` | `hygiene` | `no_model`, `budget_usd` |
| `synth` | `synth --stale` | `budget_usd` |
| `dedupe`, `reindex`, `validate` | the command | none |

Arguments are typed and checked; nothing else reaches the command line. In a
shared KB a `sync` runs with `--user` set to the person who started it, so
reading statuses that sources set on new papers become theirs.

One job runs at a time per KB; a second one waits as `queued`. Jobs on
different KBs run in parallel, up to `jobs.max_concurrent`. A job's status is
`queued`, `running`, `success`, `failure`, or `interrupted`: a job that was
queued or running when the server stopped is marked `interrupted` at the
next start and is not rerun.

Server-run jobs bill the server's model key. The worker passes
`$ACADUS_MODEL_KEY` to the subprocess under the name the KB's provider reads
(`ANTHROPIC_API_KEY` for `claude-cli` and `anthropic-sdk`, the provider's
`api_key_env` for `openai-compatible`), withholds every other server secret,
and removes the key and those secrets from the output before it is written
to the log. The cost each job reports is stored on its row; `budget_usd`
caps it as on the CLI.

## Git export

When a KB has an export remote and a job moves its HEAD (a sync that
committed, for example), the worker pushes `HEAD` to the remote's branch
(`export_branch`, else `export.branch`). The outcome is stored on the job as
`export_status` (`pushed`, `failed`, or `none` when no remote is set) and
`export_error`, which maintainers see; a failed push never fails the job.

Remotes are `https://`, `ssh://`, or `user@host:path` (`file://` only with
`export.allow_local`). Transport helpers such as `ext::`, which run commands,
and URLs with a password inside are refused. Credentials come from the
environment: an HTTPS token goes to git as an `http.extraHeader` through
`GIT_CONFIG_*` variables, never on the command line; an SSH deploy key goes
through `GIT_SSH_COMMAND`. Error text has the token removed before it is
stored. A shared KB never commits personal state, so the export carries none.

## Snapshot

`GET /kb/<slug>/api/snapshot` returns a gzipped tarball of the KB's
committed tree at HEAD (`git archive`), for subscribers that mirror a KB.
The archive never contains `overlay/`, `.acadus-kb/`, any `.env` file, or a
link, even when one was committed by mistake. Its `ETag` is the HEAD commit;
a request with a matching `If-None-Match` gets `304 Not Modified` and no
body. The same commit always gives the same bytes.

## The audit log

Every state change writes a row in the same transaction as the change:
users, admin flags, groups, memberships, KBs, imports, export remotes,
grants, tokens, sign-ins and sign-outs, job starts, interrupted jobs, and
failed exports. A row has the time, the actor (an email, `cli:<login>`, or
`system`), the action, the target, and a JSON detail. Personal state is
never audited, so the log does not show who read or annotated what. Admins
read it with `GET /api/admin/audit`.
