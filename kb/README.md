<!-- header: GitHub only; site/build.py drops it, since the docs rail already shows the brand -->
<p align="center">
  <img src="docs/images/logo-dark.png" alt="Acadus" width="260">
</p>
<p align="center">
  <a href="https://github.com/JetBrains-Research/acadus-kb/actions/workflows/ci.yml"><img src="https://github.com/JetBrains-Research/acadus-kb/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://didactic-adventure-wn74pkr.pages.github.io/"><img src="https://img.shields.io/badge/docs-online-ff5a32?labelColor=121211" alt="Documentation"></a>
  <img src="https://img.shields.io/badge/python-3.12%20%7C%203.13-3776AB?logo=python&logoColor=white&labelColor=121211" alt="Python 3.12 | 3.13">
  <a href="docs/mcp.md"><img src="https://img.shields.io/badge/MCP-server-efece4?labelColor=121211" alt="MCP server"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-efece4?labelColor=121211" alt="MIT license"></a>
</p>
<!-- /header -->

# acadus-kb

acadus-kb turns the papers you read into a knowledge graph that maintains
itself: papers, the concepts they touch, the claims they make, the open
challenges they raise or address, and the typed links among all of these.
Every extracted link carries a verbatim quote from the paper and the section
it came from, and code checks each quote against the paper's text before
anything is stored.

The knowledge base is a folder of Markdown files you can read, edit, commit,
and open as an Obsidian vault. You query it from the command line, from a
local web UI, or from Claude Code, Codex, or any other MCP client.

![The Today view of a knowledge base](docs/images/today.png)

## How it works

```
inbox/ (PDFs, .bib)   acadus-kb add (DOIs, arXiv ids, URLs)   Zotero collections
                │
                ▼
intake ─▶ acquire ─▶ card ─▶ resolve ─▶ link ─▶ delta ─▶ synthesize
                │       ▲
                │       └── paper cache: a card made once is reused (a folder, or the org server)
                │   each stage stages its writes; the validation gate decides what lands
                ▼
papers/  concepts/  challenges/  registry/  proposals/  briefs/     Markdown, in git
overlay/                                                           your state on upstream papers
                │
                ▼
.acadus-kb/index.sqlite    .acadus-kb/upstreams/<name>/            derived, rebuildable
                │                       ▲   mirrors of the knowledge bases you subscribe to
                │                       └── acadus-kb pull ◀── org server, or a folder
                │                                              (contribute goes the other way)
                ├─▶ CLI and read-only SQL
                ├─▶ MCP server: Claude Code, Codex, any MCP client
                └─▶ web UI
```

- **Files are the source of truth.** One Markdown file per paper, concept,
  and challenge, with YAML frontmatter. The SQLite index, the text cache, and
  the reference cache are derived and rebuildable.
- **One model call per paper.** The card stage sends the paper's text to
  Claude (Sonnet 5.5 at high effort by default, through the `claude -p` CLI)
  and gets back a
  structured card: summary, method, limitations as the authors state them,
  claims, concepts, challenges, and typed mentions of related work. Items
  whose quote is not in the text are dropped.
- **A controlled vocabulary.** Concept and challenge labels are matched to a
  registry by exact and fuzzy string matching. Unmatched labels wait in
  `registry/pending.json` until enough papers name them, then promote into
  records of their own. A light model call drafts the definition or parent a
  well-known term is missing, so it does not stall at the threshold.
- **Humans decide the judgment calls.** Merges, splits, aliases, duplicate
  papers, and status changes are filed as proposals that you approve or
  reject. `## Notes` on papers and `## Discussion` on concepts and challenges
  are yours and never rewritten.
- **Incremental and gated.** Every stage is keyed on a hash of its input
  and of its prompt and schema, so a second sync with nothing new does
  nothing. Every write is staged and validated before it moves into place.
- **Shared knowledge bases.** A knowledge base can subscribe to others, a
  team's on an org server or a folder on your machine. `acadus-kb pull` keeps
  a mirror, and search, the queue, SQL, the web UI, MCP, and Ask read your own
  records and the upstream's together, each marked with its layer. Your reading
  state and notes on an upstream's papers stay in your own files, and
  `acadus-kb copy` imports a paper using the upstream's card instead of paying
  for another. See [Subscribing](docs/federation.md) and
  [Teams and organizations](#teams-and-organizations) below.
- **A paper cache.** A card is reused by every knowledge base that reads the
  same text, and a near hit (another arXiv version, a journal version of a
  preprint) is shown for you to confirm. See [Paper cache](docs/paper-cache.md).
- **Vocabulary mappings.** Your concepts map to an upstream's with SKOS
  predicates (same as, close to, broader, narrower, related), suggested by
  label match and by a light model call, approved by a person, and exportable
  as SSSOM. See [Vocabulary](docs/vocabulary.md).
- **Ideas and results, as an extension.** `acadus-kb extensions enable ideation`
  adds ideas with versions and quote-checked grounding in the papers,
  conversations that draw them out as suggestions you accept or drop, and
  results that cite the runs of the [Acadus plugin](https://github.com/JetBrains-Research/acadus)
  and [acadus-exp](https://github.com/JetBrains-Research/acadus-exp), with a
  trajectory per idea. Other packages can add extensions of their own. See
  [Ideation](docs/ideation.md).
- **Your choice of model.** Calls go through the Claude CLI by default.
  `provider.kind = "codex-cli"` runs them through the Codex CLI on a ChatGPT
  plan. `provider.kind = "openai-compatible"` points them at OpenAI, a LiteLLM
  proxy, vLLM, or JetBrains Central's OpenAI wire, and `anthropic-sdk` uses
  the Anthropic API or a gateway such as Central's Anthropic wire (the route
  to Claude models there). With either, Ask runs in acadus-kb's own agent
  harness and `acadus-kb ask` answers from a terminal, so Claude Code is
  optional. Cards, light calls, synthesis, and Ask each have their own model
  and effort keys. Changing a model never marks existing cards stale, so costs
  do not rise from a config edit; `acadus-kb recard` redoes cards with a new
  model when you decide to, after `--plan` has priced it. See
  [Configuration](docs/configuration.md#model-provider).

[Architecture](docs/architecture.md) covers the design in full.

## Install

acadus-kb needs Python 3.12 or later and, for the model-backed stages, the
[Claude Code](https://code.claude.com) CLI, logged in or with
`ANTHROPIC_API_KEY` set. It is distributed inside the JetBrains Research
organization, so install it from the repository or from a
[release](https://github.com/JetBrains-Research/acadus-kb/releases/latest)
(the current one is [2.1.0](https://github.com/JetBrains-Research/acadus-kb/releases/tag/v2.1.0)):

```sh
uv tool install git+ssh://git@github.com/JetBrains-Research/acadus-kb.git
# or: pipx install git+ssh://git@github.com/JetBrains-Research/acadus-kb.git
# or, from a wheel downloaded from the release page:
uv tool install ./acadus_kb-2.1.0-py3-none-any.whl
acadus-kb --version
```

## Quick start

```sh
acadus-kb init my-kb --name "Code translation"
cd my-kb
acadus-kb doctor                  # checks claude, auth, isolation, Zotero
cp ~/Downloads/*.pdf inbox/       # or: acadus-kb add 10.1145/3597503.3639226 2308.10620 refs.bib
acadus-kb sync --plan             # what would run, and its estimated cost
acadus-kb sync
acadus-kb serve web --open
```

A card cost about $0.25 with Sonnet 5 at medium effort when measured for v1;
`sync --plan` shows the estimate for the configured model and calibrates it
against what earlier runs actually cost.
[Getting started](docs/getting-started.md) walks through a first
knowledge base, Zotero, and the daily loop.

## Use it from an agent

The MCP server exposes search, records, graph traversal, challenges,
contradictions, timelines, the reading queue, and read-only SQL. The
`acadus-kb` skill teaches an agent when to use which tool and how to cite.

```sh
cd my-kb
acadus-kb agent install claude    # the skill in ~/.claude/skills, the server via `claude mcp add`
acadus-kb agent install codex     # the skill in ~/.agents/skills, the server via `codex mcp add`
```

Claude Code users can install both as a plugin instead:

```
/plugin marketplace add JetBrains-Research/acadus-kb
/plugin install acadus-kb@acadus-kb
```

Any other client runs `acadus-kb --kb /path/to/my-kb serve mcp` over stdio.
See [MCP server](docs/mcp.md) and [Agents](docs/agents.md).

## The web UI

`acadus-kb serve web` serves the UI and its JSON API on 127.0.0.1:8421.
Drop PDFs anywhere on the page, see the plan and its cost, and watch the
stages run. Papers without full text get a Source panel to retry, upload the
PDF, set a DOI or arXiv id, or paste the text. Ask answers questions over the
knowledge base's read tools, citing claims: with `claude -p`, with
`codex exec`, or with acadus-kb's own agent harness for the API providers. See
[Web UI](docs/web-ui.md).

## Teams and organizations

One person can keep a personal knowledge base and read shared ones next to
it. A research organization can run one org server for the shared ones.

![The org server's list of knowledge bases, with the signed-in person's role on each](docs/images/server-switcher.png)

- **Personal and shared knowledge bases.** `kb.kind = "personal"` is the
  default and works as it always did. A shared knowledge base keeps each
  person's reading status, priorities, personal notes, and focus concepts in a
  per-person overlay, and a paper's `## Notes` become team notes. `acadus-kb
  kind set shared` converts one and `kind set personal` converts it back.
- **The org server.** `acadus-kb serve server` hosts knowledge bases at
  `/kb/<slug>/`, each with the web UI, a JSON API, and MCP. People sign in with
  OIDC (Google, or any issuer), a trusted proxy header, or a bootstrap token.
  Groups nest, so divisions, teams, and projects follow the organization chart,
  and a grant to a group reaches the groups below it. The four roles are
  reader, contributor, maintainer, and owner. Personal access tokens serve the
  CLI, MCP, and plugins. Maintainers' syncs run as jobs on the server's model
  key, and each hosted knowledge base is a git repository that can be pushed to
  a remote. See [Org server](docs/server.md) and [Teams](docs/teams.md).
- **Subscriptions.** A knowledge base lists `[[upstreams]]` and runs
  `acadus-kb pull`. Reads take a layer (`local`, an upstream's name, or `all`),
  and a paper held in two layers is shown once. See
  [Subscriptions](docs/federation.md).
- **Contributions.** `acadus-kb contribute paper|concept|challenge --to
  UPSTREAM` sends a record to an upstream, where it waits as a proposal for a
  maintainer to approve or reject. `acadus-kb contributions` shows what became
  of each. `--plan` prints exactly what would be sent.
- **The paper cache.** With `cache.backend = "server"` (or a shared folder), a
  card paid for once is reused for the same text with no model call. The org
  server keeps a ledger of who paid for which cards and what reuse saved.
- **Vocabulary mappings.** `acadus-kb mappings suggest` relates your concepts
  to an upstream's; each suggestion is a proposal you approve.
- **Privacy.** In a shared knowledge base, reading status, priorities,
  personal notes, and focus concepts are stored per person and are never
  written to the records, the index, a snapshot, a git export, or the audit
  log. A contribution never carries them; notes go only with `--team-notes`, as
  team notes.

![The Papers view with two subscriptions, each record marked with its layer](docs/images/federation-papers.png)

## Running without Claude Code

The Claude CLI is the default provider, and the only one that needs Claude
Code. `provider.kind = "openai-compatible"` or `"anthropic-sdk"` runs cards,
light calls, synthesis, Ask (in acadus-kb's own agent harness), and
`acadus-kb ask` through an API key and an endpoint you name, for example
JetBrains Central, a LiteLLM proxy, or OpenAI. [Getting
started](docs/getting-started.md#running-without-claude-code) has a worked
configuration for each. `provider.kind = "codex-cli"` runs everything,
Ask included, through the Codex CLI and a ChatGPT login; start with
`acadus-kb init --provider codex-cli`.

## Deploy

| Where | How |
|---|---|
| Your machine | `acadus-kb serve web` and `serve mcp` against a local folder |
| A container | `docker/Dockerfile`; the knowledge base is a volume at `/kb`, agents reach the MCP server with `docker exec -i <name> acadus-kb --kb /kb serve mcp` |
| A team server | the container behind a TLS reverse proxy, the knowledge base a shared git repository with `team.mode = "pr"` |
| An org server | `acadus-kb serve server` hosts shared and personal knowledge bases behind OIDC sign-in, with groups, roles, personal access tokens, and per-person private reading state |
| An org server to try | `docker compose -f docker-compose.server.yml up -d --build --wait` runs it with Postgres on one machine; `deploy/smoke.sh` checks it end to end |
| An org server in production | `deploy/k8s/`, kustomize manifests for the `hax` namespace, with Google sign-in, Postgres, and backups |

[Deployment](docs/deployment.md) has the details for each; [Org server](docs/server.md)
and [Teams](docs/teams.md) cover the org server.

## The Acadus ecosystem

| Project | What it does | Documentation |
|---|---|---|
| **[Acadus](https://github.com/JetBrains-Research/acadus)** (the PyCharm plugin) | Code-to-paper provenance inside PyCharm | [Acadus docs](https://crispy-umbrella-o85wk21.pages.github.io/) |
| **[acadus-exp](https://github.com/JetBrains-Research/acadus-exp)** | Runs and experiments with a checkable run record, on this machine, over SSH, or on Slurm | [acadus-exp docs](https://friendly-adventure-nkvjo1w.pages.github.io/) |
| **acadus-kb** (this project) | A knowledge graph of the papers you read: concepts, claims, open challenges, each backed by a quote. CLI, web UI, MCP server | [acadus-kb docs](https://didactic-adventure-wn74pkr.pages.github.io/) |

The plugin opens a project's knowledge base in an editor tab and connects
the project's agents to it, and its runs and experiments become results in the
ideation extension; see its
[Knowledge base](https://crispy-umbrella-o85wk21.pages.github.io/knowledge-base.html) page.

## Documentation

| Page | What it covers |
|---|---|
| [Getting started](docs/getting-started.md) | Install, a first knowledge base, running without Claude Code, Zotero, the daily loop, upgrading from 1.x |
| [Architecture](docs/architecture.md) | The data model, the pipeline, promotion, proposals, personal state, and how the org server, subscriptions, the paper cache, mappings, and contributions fit together |
| [Commands](docs/cli.md) | Every `acadus-kb` command and flag |
| [Configuration](docs/configuration.md) | Every key in `acadus-kb.toml` |
| [Paper cache](docs/paper-cache.md) | Reusing cards between knowledge bases, near hits, the ledger |
| [Subscriptions](docs/federation.md) | Reading shared knowledge bases next to your own: pull, layers, your state on their papers, copy |
| [Vocabulary](docs/vocabulary.md) | Mapping your concepts to an upstream's: the SKOS predicates, suggestions and their cost, review, SSSOM export, and what happens when the upstream changes |
| [Ideation](docs/ideation.md) | The optional ideation extension: questions, ideas, hypotheses, assumptions, and decisions with versions, statuses, and quote-checked grounding; conversations and group sessions that draw them out as suggestions you accept or drop; meeting transcripts reviewed before they are published; sharing rules for a group's knowledge base and contributing an idea to it; results that cite runs of the Acadus plugin, and the trajectory of an idea; the tools, proposal kinds, and web routes |
| [MCP server](docs/mcp.md) | Tools, resources, and client setup |
| [Agents](docs/agents.md) | The skill, `agent install`, and the Claude Code plugin |
| [Web UI](docs/web-ui.md) | Views, healing, duplicates, the API, security |
| [Deployment](docs/deployment.md) | Local, Docker, team, and org setups, including Docker Compose and Kubernetes |
| [Org server](docs/server.md) | The hosted server: sign-in modes, roles, tokens, the admin CLI and API, jobs, export, snapshots |
| [Teams](docs/teams.md) | The organization model in plain terms, with an example organization |
| [Queries](docs/queries.md) | The index schema and SQL recipes |
| [Troubleshooting](docs/troubleshooting.md) | Common problems and their fixes |

The same pages, with screenshots, are published as a site from the
`gh-pages` branch; see [Deployment](docs/deployment.md#the-documentation-site).

## Development

```sh
uv venv && uv pip install -e ".[dev]"
.venv/bin/pytest
```

Tests never reach a real model: a scripted provider answers every stage.
See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. The bundled fonts (Archivo, JetBrains Mono, Source Serif 4) are under
the SIL Open Font License; see `src/acadus_kb/assets/web/OFL.txt`.
