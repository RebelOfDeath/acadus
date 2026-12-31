---
title: Deployment
order: 540
description: Running acadus-kb on a machine, in a container, with Docker Compose, and on Kubernetes.
section: Literature
---

A knowledge base is a folder, so deploying acadus-kb means deciding where
that folder lives, which process writes to it, and how people and agents
reach it. There are three common setups for one knowledge base. The org
server ([server.md](server.md)), which hosts many knowledge bases behind one
login, has its own sections at the end: [Local org server with Docker
Compose](#local-org-server-with-docker-compose) and [Org server on
Kubernetes](#org-server-on-kubernetes).

## On your machine

Install acadus-kb, then run what you need against the folder:

```sh
acadus-kb serve web --open                 # the web UI, until you stop it
acadus-kb agent install claude             # agents start their own MCP server when they need it
```

Nothing else is required. Zotero's local mode reads `~/Zotero` directly.
To keep the web UI running in the background on macOS, wrap the command in
a launchd agent, or use the container below.

## In a container

`docker/Dockerfile` has two targets. The default, `local`, is the image
described here: acadus-kb and a pinned Claude Code CLI, running as root. The
`server` target (`--target server`) is the org server's image: a non-root
user, the `server` and `sdk` extras, and no Node.js or Claude CLI unless
`--build-arg WITH_CLAUDE_CLI=1` adds them (for `provider.kind = "claude-cli"`,
see [server.md](server.md#the-claude-cli-on-the-server)). Both
install the `server` extra, so `acadus-kb server ...` works in either. For the
`local` target, the build argument `WITH_CLAUDE_CLI` (default `1`) controls the CLI:
`--build-arg WITH_CLAUDE_CLI=0` leaves out Node.js and the CLI, which a
knowledge base that uses the `openai-compatible` provider does not need.
The agent skill lives outside `kb/`, so each build takes it as a second context
named `skills`.
The knowledge base is a volume at `/kb`; the container runs the web UI on
port 8421, and every other command runs through `docker exec`.

```sh
docker build -f docker/Dockerfile --build-context skills=../claude/acadus-kb/skills -t acadus-kb:local .
# without the Claude CLI (for provider.kind = "openai-compatible"):
# docker build -f docker/Dockerfile --build-context skills=../claude/acadus-kb/skills --build-arg WITH_CLAUDE_CLI=0 -t acadus-kb:local .
cp docker-compose.example.yml ~/research/my-kb/docker-compose.yml   # then edit the paths
cd ~/research/my-kb
docker compose up -d --build
```

Put a `.env` next to the compose file (and keep it out of git; `init`
already ignores it):

```sh
ACADUS_WEB_TOKEN=<a long random string>
ANTHROPIC_API_KEY=<your key>
# ANTHROPIC_BASE_URL=http://host.docker.internal:<port>   # a gateway running on the host
```

With an API key set, model calls run with `claude --bare`, so nothing from
a Claude Code login is needed inside the container. For `openai-compatible`,
put the variable that `provider.api_key_env` names in the same `.env`. An empty `/kb` is
initialized on first start, named by `ACADUS_KB_NAME`.

Then:

```sh
open "http://127.0.0.1:8421/?token=$ACADUS_WEB_TOKEN"                 # once per browser
docker exec my-kb acadus-kb --kb /kb sync                            # any command
acadus-kb agent install claude --docker my-kb                        # agents use docker exec -i
```

Two rules for containers:

- **One writer.** Once the container is up, run commands through
  `docker exec`, not as a host process on the same folder. SQLite locking
  does not hold across Docker Desktop's file sharing, and the writer lock is
  a file whose process the other side cannot see.
- **Zotero read-only.** Mount `~/Zotero` at `/root/Zotero:ro` to keep the
  Zotero source working; acadus-kb only ever reads it.

## On a team server

For a knowledge base a group shares:

1. Make the knowledge base a git repository on GitHub (it already is one).
2. Run the container on a server, with the repository checked out as `/kb`
   and `team.mode = "pr"`: each sync then pushes a branch and opens a pull
   request (with the `gh` CLI), so the group reviews what a sync changed
   before it reaches `main`.
3. Publish the web UI through a TLS reverse proxy on the server, and keep
   the container's port on loopback:

   ```
   kb.example.org {
       reverse_proxy 127.0.0.1:8421 {
           header_up Host 127.0.0.1:8421
       }
   }
   ```

   The `Host` rewrite matters: the server answers only requests addressed to
   a loopback host. Give each person the token, or add single sign-on in the
   proxy.
4. Agents on laptops reach the MCP server over ssh:

   ```sh
   claude mcp add team-kb -- ssh kb-server docker exec -i team-kb acadus-kb --kb /kb serve mcp
   ```

Everyone who should edit notes or decide proposals can do so in the web UI,
or in a clone of the repository through pull requests.

## Local org server with Docker Compose

`docker-compose.server.yml` runs the org server on one machine for trying it
out and for testing changes: the server in `token` auth mode, Postgres 17, and
volumes for the hosted KBs and the database. The server container uses the
same hardening as the Kubernetes deployment (a read-only root filesystem with a
`tmpfs` at `/tmp`, a non-root user).

```sh
docker compose -f docker-compose.server.yml up -d --build --wait
```

The server listens on `127.0.0.1:8480` (`ACADUS_SERVER_PORT` changes the host
port). Its credentials are placeholders that work only for local use; set
`ACADUS_SERVER_TOKEN`, `ACADUS_SESSION_SECRET`, and `ACADUS_MODEL_KEY` in the
environment or a `.env` file to use your own. The bootstrap token signs in as
`admin@example.org`, an admin. Admin commands run through `docker compose exec`
(the image sets `ACADUS_SERVER_CONFIG`, so no `--config` is needed):

```sh
acadus() { docker compose -f docker-compose.server.yml exec -T server acadus-kb "$@"; }
acadus server user add alice@example.org --name Alice
acadus server group add research
acadus server group add-member research alice@example.org
acadus server kb create hall --name "HALL" --owner alice@example.org
acadus server grant add hall reader --group research
acadus server token create alice@example.org --name laptop --kb hall --expires-days 30
curl -H "Authorization: Bearer acadus_pat_..." http://127.0.0.1:8480/kb/hall/api/info
```

Open `http://127.0.0.1:8480/auth/login` in a browser and paste the bootstrap
token to get a session. `docker compose -f docker-compose.server.yml down -v`
stops everything and deletes the volumes.

The compose setup's own files are in `deploy/compose/`: `server.toml` (token
mode), `server-header.toml`, `fake_proxy.py`, and `initdb.sql` (which creates the
header profile's database).

### The header profile

```sh
docker compose -f docker-compose.server.yml --profile header up -d --build --wait
curl http://127.0.0.1:8481/api/me                                   # alice@example.org
curl -H 'X-Fake-User: bob@example.org' http://127.0.0.1:8481/api/me  # bob@example.org
```

The `header` profile adds a second server in `header` auth mode with its own
database and volume, and `deploy/compose/fake_proxy.py`, which stands in for an
authenticating proxy on `127.0.0.1:8481`. It removes any identity and proxy
secret headers a client sent, then sets `X-Auth-Request-Email` (alice by
default; `FAKE_PROXY_EMAIL` changes it, and an `X-Fake-User` request header
overrides it per request) and `X-Acadus-Proxy-Secret`. The server container
itself is not published, so a request that skips the proxy cannot claim an
identity. The proxy signs nobody in and exists only for this test setup.

### The smoke test

`deploy/smoke.sh` repeats the whole check: it starts the stack, creates a user,
a group, a KB, a grant, and a token with the admin CLI, fetches `/healthz`, the
KB's page, and its snapshot (including the `304` for an unchanged ETag) with
curl, takes a backup, restarts the server to confirm the data persists, runs the
header profile (identity through the fake proxy, and a forged header refused),
and removes everything.

```sh
deploy/smoke.sh                 # the full run
deploy/smoke.sh --no-header     # token mode only
deploy/smoke.sh --keep          # leave the stack running afterwards
```

It needs Docker with the compose plugin, curl, tar, and python3. It picks free
host ports, so it can run beside other containers; `SMOKE_PROJECT` names the
compose project.

## Org server on Kubernetes

`deploy/k8s/` holds kustomize manifests for the org server in the `hall`
namespace of a cluster (`hall` is the name the shipped overlay uses; rename it to suit). They render with
`kubectl kustomize` and apply with `kubectl apply -k`.

| Path | What it is |
|---|---|
| `deploy/k8s/base/` | The Deployment (one replica, `Recreate`), Service, PVC, ServiceAccount, NetworkPolicy, and a ConfigMap holding `server.toml`. No Secret, no ingress |
| `deploy/k8s/components/ingress/` | An Ingress of class `internal-nginx` with TLS |
| `deploy/k8s/components/gateway/` | A Gateway API `HTTPRoute` |
| `deploy/k8s/components/postgres/` | A single-instance Postgres StatefulSet with its own volume, a Service, and a NetworkPolicy |
| `deploy/k8s/overlays/ingress/`, `gateway/`, `postgres/` | The base with one component each, each renderable on its own |
| `deploy/k8s/overlays/hall/` | The base with the ingress and postgres components, a placeholder host, and its own `server.toml`: the starting point for the hall namespace |
| `deploy/k8s/overlays/secrets-template/` | Two Secrets with placeholder values, for tools that start from a manifest. No other overlay includes it |
| `deploy/k8s/check.py` | What CI runs: renders every kustomization, parses the YAML, checks the Deployment's hardening, and loads each `server.toml` with the server's own loader |

```sh
kubectl kustomize deploy/k8s/overlays/hall        # render
python deploy/k8s/check.py                       # render everything and check it
```

### What the deployment does

- **One pod.** Hosted KBs are git repositories on a ReadWriteOnce volume, and
  one process owns each KB's writer lock, so the Deployment runs one replica
  with the `Recreate` strategy. An update stops the old pod before it starts the
  new one, which means a short outage per release.
- **Own login.** The server runs `auth.mode = "oidc"` against Google, with
  `allowed_domains = ["example.org"]` and the `hd` claim check. Neither the
  Ingress nor the HTTPRoute authenticates anything, so personal access tokens
  from the CLI, MCP clients, and the plugin reach the server directly.
- **Hardening.** The pod runs as user 10001 with a read-only root filesystem, no
  Linux capabilities, the runtime default seccomp profile, and no Kubernetes API
  token. Writable paths are the data volume (`/data`: KB folders, job logs,
  snapshot tarballs) and an `emptyDir` at `/tmp` (`HOME` and `TMPDIR` point
  there).
- **Probes.** The startup and readiness probes use `/healthz`, which also checks
  the database. The liveness probe uses `/livez`, which answers from the process
  alone, so a database outage makes the pod unready without restarting it.
- **Shutdown.** The grace period is 60 seconds. On SIGTERM the server stops its
  job processes, waits up to 10 seconds for each job's thread, and marks jobs
  that were still running as `interrupted` ([Jobs](server.md#jobs)). A job the
  process did not get to mark is marked at the next start.
- **Resources.** The pod requests 250m CPU and 512 MiB, and is limited to 2 CPUs
  and 2 GiB. Jobs run as subprocesses inside the pod, so job memory counts
  against the limit. Adjust both in an overlay patch after watching real jobs.
- **Network.** The NetworkPolicy admits traffic to port 8480 only from the
  ingress controller's (or gateway's) namespace, and allows egress to DNS in
  `kube-system`, to Postgres on port 5432 (pods in the namespace and the
  `10.0.0.0/8` range), and to any address on port 443 (Google sign-in, the model
  endpoint, GitHub). Replace the CIDR with your database's address when you use
  a managed instance.

### Prerequisites

- The `hall` namespace (or the namespace you renamed it to), and `kubectl` access to
  it. The manifests never create the namespace.
- A container registry the cluster can pull from, and an image built from this
  repository (below).
- A DNS name for the server, and a TLS certificate for it (below).
- A Google Cloud project for the OAuth client (the manual step below).
- A model endpoint and key for server-run jobs and Ask. `[provider]` in
  `server.toml` uses `anthropic-sdk` with the base URL from
  `$ACADUS_MODEL_BASE_URL` and the key from `$ACADUS_MODEL_KEY`; set
  `provider.kind = "openai-compatible"` for an OpenAI-compatible gateway
  ([server.md](server.md#servertoml)).
- Optionally, a GitHub token that can push to the repositories KBs export to.
  `export.allowed_remote_prefixes` lists the allowed remotes, for example `["https://github.com/your-org/"]`.
- Optionally, a managed Postgres. Without one, use the postgres component.

### Which exposure applies

ingress-nginx was retired in March 2026. Current guidance for new services is to
use Istio or Gateway API for authentication at the edge, or to authenticate in
the application. This server authenticates in the application,
so it needs only a route. Two are provided, and the platform team decides which
one applies to your cluster (ask your platform team if you have one):

- **`components/ingress`**: an Ingress with `ingressClassName: internal-nginx`
  (reachable from the office and VPN), the `cert-manager.io/cluster-issuer:
  letsencrypt-prod` annotation, and a TLS secret named
  `<app>-<domain with dashes>-tls` (for `acadus-kb.example.org`:
  `acadus-kb-example-org-tls`). An internal host can be certified only by a
  `dns01` challenge, so the platform team provides an Issuer in the namespace or
  a CNAME for `_acme-challenge`. A second Ingress on the same host needs a
  different `metadata.name`. The annotations lengthen the proxy timeouts to 30
  minutes (Ask answers and job logs stream) and allow 80 MB bodies (uploads).
  Do not add `oauth2-proxy-jb` annotations: the annotation route is deprecated,
  and a proxy in front of the whole host would block token access from the CLI
  and the plugin.
- **`components/gateway`**: an `HTTPRoute` attached to an existing Gateway
  through `parentRefs` (the file names `gateway` in `istio-system` as a
  placeholder), with a 30 minute request timeout. The Gateway, its listener, and
  its certificate belong to the platform team, and its `allowedRoutes` must admit
  routes from `hall`.

In both cases the NetworkPolicy needs the namespace the controller runs in
(`ingress-nginx` and `istio-system` are the placeholders). The `hall` overlay
includes the ingress component; to use the gateway, swap the commented line in
`deploy/k8s/overlays/hall/kustomization.yaml`. Its patches for the other
component match nothing and are skipped.

### Step 1: Build and push the image

```sh
docker build -f docker/Dockerfile --build-context skills=../claude/acadus-kb/skills --target server -t <registry>/hall/acadus-kb:2.1.0 .
docker push <registry>/hall/acadus-kb:2.1.0
```

Set `<registry>/hall/acadus-kb` and the tag in the `images:` entry of
`deploy/k8s/overlays/hall/kustomization.yaml`. The image has no Claude CLI and no
Node.js unless it is built with `--build-arg WITH_CLAUDE_CLI=1`.

### Step 2: The one manual step, a Google OAuth client

The server needs an OAuth client in a Google Cloud project whose consent screen
is Internal, which limits sign-in to accounts in your Google
Workspace organization. Nothing in the repository can create it. In the Google Cloud
console:

1. Create a project for the server, in your organization.
2. Under "APIs & Services", "OAuth consent screen", choose the user type
   **Internal**. The scopes are `openid`, `email`, and `profile`.
3. Under "Credentials", create an OAuth client ID of type **Web application**.
4. Add `https://<host>/auth/callback` as an authorized redirect URI, with the
   host you chose. The path is `auth.oidc.redirect_path`, and the server builds
   the redirect URI from `server.public_base_url`, so the two must agree.
5. Copy the client ID into `auth.oidc.client_id` in
   `deploy/k8s/overlays/hall/server.toml`, and keep the client secret for the next
   step.

### Step 3: Edit the hall overlay

In `deploy/k8s/overlays/hall/`:

- `server.toml`: `public_base_url` (the real host), `auth.oidc.client_id`, and
  `server.admins` (the first admin's email).
- `kustomization.yaml`: the host in the Ingress patch (and in the HTTPRoute patch
  if you use the gateway), the TLS secret name that follows from it, the
  controller namespace, and the image.

Replace the `acadus-kb.hall.example.org` placeholder in both files; a search for
`example.org` finds every spot. Set the PVC's size and storage class in
`deploy/k8s/base/pvc.yaml` or with the commented patch.

### Step 4: Create the secrets

The Deployment reads six environment variables from the Secret
`acadus-kb-secrets`. Create it with real values; the placeholders below are
for you to replace.

```sh
kubectl -n hall create secret generic acadus-kb-secrets \
  --from-literal=ACADUS_OIDC_CLIENT_SECRET='<oauth client secret>' \
  --from-literal=ACADUS_SESSION_SECRET="$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')" \
  --from-literal=ACADUS_MODEL_KEY='<model api key>' \
  --from-literal=ACADUS_MODEL_BASE_URL='https://<model gateway>' \
  --from-literal=ACADUS_EXPORT_TOKEN='<github token>' \
  --from-literal=ACADUS_DATABASE_URL='postgresql://acadus:<password>@acadus-kb-postgres:5432/acadus'
# only with the postgres component, the same password:
kubectl -n hall create secret generic acadus-kb-postgres --from-literal=password='<password>'
```

| Variable | What it holds |
|---|---|
| `ACADUS_OIDC_CLIENT_SECRET` | The OAuth client secret from step 2 |
| `ACADUS_SESSION_SECRET` | The key that signs browser cookies, at least 16 characters. Changing it signs everyone out |
| `ACADUS_MODEL_KEY` | The server's model key. Server-run jobs and Ask bill it |
| `ACADUS_MODEL_BASE_URL` | The model endpoint, named by `provider.base_url_env`. To use the default Anthropic endpoint, delete `base_url_env` from `server.toml` and leave this out |
| `ACADUS_EXPORT_TOKEN` | A token sent as basic auth to HTTPS export remotes. Optional when no KB exports |
| `ACADUS_DATABASE_URL` | The control-plane database URL. `postgresql://` URLs use psycopg 3. Use a password without URL-special characters, or percent-encode it |

For the job database role ([server.md](server.md#a-database-role-for-jobs)), add
`ACADUS_JOB_DATABASE_URL` to the Secret and set `job_database_url_env` in
`server.toml`. `overlays/secrets-template` renders the same Secrets as a
manifest with placeholders, for tools that start from one; keep a copy with real
values out of version control.

### Step 5: Apply

```sh
kubectl kustomize deploy/k8s/overlays/hall | less      # read what will be applied
kubectl apply -k deploy/k8s/overlays/hall
kubectl -n hall rollout status deploy/acadus-kb
kubectl -n hall logs deploy/acadus-kb
```

The first start creates the schema (migrations run at every start). The log
shows `acadus-kb server (oidc mode) on http://0.0.0.0:8480, public URL ...`.
A pod stuck unready usually means a missing secret key or a database the pod
cannot reach: `kubectl -n hall describe pod` and the log say which.

### Postgres options

- **A managed instance.** Remove `../../components/postgres` from the overlay,
  create the database and a role, and put its URL in `ACADUS_DATABASE_URL`.
  Narrow the egress CIDR in the NetworkPolicy to the instance. Back it up with
  the provider's tools, and keep a `server backup` as well.
- **The postgres component.** A one-pod StatefulSet (Postgres 17, 10 GiB volume,
  non-root, read-only root filesystem) with a headless Service
  `acadus-kb-postgres`, reachable only from the server pod. It has no
  replication or point-in-time recovery. Its backups are `server backup` and
  volume snapshots.
- **SQLite on the data volume.** Remove `database_url_env` from `server.toml`,
  drop `ACADUS_DATABASE_URL` from the Secret, and the control plane lives in
  `/data/control.sqlite`. This suits a small install; the volume snapshot then
  covers the database too.

### First admin

`server.admins` in `server.toml` lists emails that are admins whatever the
database says. The first person in that list signs in at
`https://<host>/` with their Google account, and then administers the server in
the browser (Users, Groups, Hosted KBs, Grants, My tokens). The same work runs
through `kubectl exec`, which needs no sign-in:

```sh
alias acadus='kubectl -n hall exec deploy/acadus-kb -- acadus-kb'
acadus server user list
acadus server group add research
acadus server kb create hall --name "HALL" --owner first.admin@example.org
acadus server grant add hall reader --org
acadus server token create first.admin@example.org --name laptop --kb hall --expires-days 30
```

`kubectl exec` runs inside the pod with its environment, so `ACADUS_SERVER_CONFIG`
and the database URL are already set. Everyone else signs in with Google; their
account appears at first sign-in, and the `example.org` domain check and the
`hd` claim keep other accounts out.

### Upgrading

```sh
git pull
docker build -f docker/Dockerfile --build-context skills=../claude/acadus-kb/skills --target server -t <registry>/hall/acadus-kb:<new tag> .
docker push <registry>/hall/acadus-kb:<new tag>
# set the new tag in deploy/k8s/overlays/hall/kustomization.yaml, then
kubectl apply -k deploy/k8s/overlays/hall
kubectl -n hall rollout status deploy/acadus-kb
```

Take a [backup](#backup-and-restore) first. A `server.toml` change produces a new
ConfigMap name, so the pod restarts with it. Migrations are forward-only and run
at start, so rolling back to an older image after a release that migrated the
schema needs a restore of the pre-upgrade backup. `Recreate` stops the old pod
before the new one starts, and jobs that were running are marked `interrupted`
and not rerun: start them again from the UI.

### Backup and restore

Three copies cover different failures:

1. **Volume snapshots of the data PVC** hold the KB folders with their git
   history, the job logs, and (with SQLite) the database. Take them on a
   schedule with the platform's snapshot tooling. A `VolumeSnapshot` of
   `acadus-kb-data` needs a `VolumeSnapshotClass` the platform provides:

   ```yaml
   apiVersion: snapshot.storage.k8s.io/v1
   kind: VolumeSnapshot
   metadata:
     name: acadus-kb-data-2026-10-16
     namespace: hall
   spec:
     volumeSnapshotClassName: <class>
     source:
       persistentVolumeClaimName: acadus-kb-data
   ```

2. **`acadus-kb server backup`** dumps the control-plane database, which a
   volume snapshot does not hold when the database is Postgres, together with a
   manifest of every hosted KB and the git HEAD of its folder.
3. **Git export** pushes each KB to its GitHub remote after jobs that commit
   ([server.md](server.md#git-export)), so the records survive losing the
   cluster.

```sh
# `acadus` is the alias from "First admin"
acadus server backup --out /tmp/backup.tar.gz
POD=$(kubectl -n hall get pod -l app.kubernetes.io/name=acadus-kb,app.kubernetes.io/component=server -o jsonpath='{.items[0].metadata.name}')
kubectl -n hall cp "$POD:/tmp/backup.tar.gz" ./acadus-backup-$(date +%F).tar.gz
```

The archive holds `manifest.json` and one database dump:

| Database | Dump | Notes |
|---|---|---|
| SQLite | `control.sqlite`, from SQLite's online backup API | A consistent copy while the server runs |
| Postgres with `pg_dump` on `PATH` | `control.sql`, from `pg_dump` | The server image has no `pg_dump`; use it from a machine that has one, or the JSON form |
| Postgres without `pg_dump`, or when it fails | `control.json`, a logical export of every table read in one snapshot transaction | The manifest records why |
| Either, with `--format json` | `control.json` | The form `server restore` reads, into either database kind |

The dump leaves out browser sessions and sign-in state, so everyone signs in
once more after a restore. It holds personal reading state, notes, Ask history,
and token hashes, so store it like the database. The default location,
`<data_dir>/backups/`, is on the data volume; copy archives off the cluster.
Schedule `server backup` with your own automation (for example a CronJob that
uses the same image, config, and secrets, and copies the archive off the volume)
and prune old files.

To restore after losing the database:

1. Restore the data PVC from a snapshot (or recreate it and re-import KBs from
   the git exports with `server kb create SLUG --from-folder PATH`).
2. Point `ACADUS_DATABASE_URL` at an empty database, or delete
   `/data/control.sqlite` for SQLite, and start the server once, or run
   `acadus-kb server init`, so the schema exists.
3. Copy the archive into the pod and load it:

   ```sh
   kubectl -n hall cp ./acadus-backup.tar.gz "$POD:/tmp/restore.tar.gz"
   acadus server restore /tmp/restore.tar.gz
   ```

   `server restore` refuses a database that holds rows, loads everything in one
   transaction (a failure changes nothing), resets Postgres id sequences, and
   lists each KB folder from the manifest as `same`, `differs` (its HEAD is
   not the one recorded), or `missing`. A `control.sqlite` is restored by
   stopping the server and copying it over `/data/control.sqlite`, and a
   `control.sql` with `psql -f` into an empty database.

### Logs and what to watch

```sh
kubectl -n hall logs deploy/acadus-kb --tail 100 -f
kubectl -n hall get pods,pvc,ingress          # or: get httproute
```

The server writes startup lines and warnings to stdout, which the cluster's log
collection picks up. Each job's output is in `/data/jobs/<id>.log` and, for
maintainers, at `GET /kb/<slug>/api/jobs/<id>/log` ([server.md](server.md#jobs)).
Sign-ins, grants, job starts, failed exports, and every admin action are in the
audit log (`GET /api/admin/audit`, or the Audit log page). `/healthz` is `503`
while the database is unreachable.

## The documentation site

The pages in `docs/` are also published as a small static site with the
screenshots, in the web UI's own typography. `site/build.py` renders them:

```sh
uv pip install markdown
python site/build.py --out site/_build    # then open site/_build/index.html
```

`.github/workflows/docs.yml` runs the build on every push to `main` that
touches `docs/`, `site/`, or the README, and force-pushes the result as a
single commit to the `gh-pages` branch. To serve it, set the repository's
Pages source to "Deploy from a branch", `gh-pages`, `/ (root)`. For a
private repository in an organization on GitHub Enterprise Cloud, set the
Pages visibility to private, so only members of the organization with
read access can open it.
