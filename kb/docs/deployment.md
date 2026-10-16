# Deployment

A knowledge base is a folder, so deploying acadus-kb means deciding where
that folder lives, which process writes to it, and how people and agents
reach it. There are three common setups.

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

`docker/Dockerfile` builds an image with acadus-kb and a pinned Claude Code
CLI. The build argument `WITH_CLAUDE_CLI` (default `1`) controls the CLI:
`--build-arg WITH_CLAUDE_CLI=0` leaves out Node.js and the CLI, which a
knowledge base that uses the `openai-compatible` provider does not need.
The knowledge base is a volume at `/kb`; the container runs the web UI on
port 8421, and every other command runs through `docker exec`.

```sh
docker build -f docker/Dockerfile -t acadus-kb:local .
# without the Claude CLI (for provider.kind = "openai-compatible"):
# docker build -f docker/Dockerfile --build-arg WITH_CLAUDE_CLI=0 -t acadus-kb:local .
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
