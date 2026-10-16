"""The acadus-kb org server: hosted knowledge bases behind one login.

Each hosted KB is a normal acadus-kb folder and git repository under the
data dir; the pipeline, validator, and index run on it unchanged. A
control-plane database (SQLAlchemy Core over SQLite or Postgres) holds what
spans KBs: users, groups, grants, tokens, sessions, per-user overlays, jobs,
and the audit log.

Modules:

- `config`: `server.toml`.
- `db`: the schema, its migrations, and transactions.
- `overlay`: the database `OverlayBackend` for shared KBs.
- `authz`: roles and `role_for(user, kb)`.
- `auth`: sessions, CSRF, personal access tokens, and the three login modes.
- `oidc`: the OpenID Connect authorization code flow with PKCE.
- `admin`: every state change (users, groups, KBs, grants, tokens), each
  with its audit row; the HTTP API and the admin CLI both call it.
- `hosting`: KB folders, slugs, import, and the snapshot tarball.
- `jobs`, `jobrun`, `export`: pipeline commands as subprocesses, and the
  git push after a job that committed.
- `app`: the Starlette app.
- `cli`: `acadus-kb server ...`.

Everything here needs the `server` extra (`pip install 'acadus-kb[server]'`);
the core install never imports it."""
