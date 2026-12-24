---
title: acadus-kb MCP server
order: 480
description: The MCP server of acadus-kb covering connecting, read-only mode, HTTP, every tool, resources, and ids.
section: Literature
---

`acadus-kb serve mcp` runs a Model Context Protocol server over one
knowledge base, on stdio or over HTTP. Every tool is a thin wrapper around
the same library the CLI uses, so an agent and a person see the same answers.
The tools are defined once, in a registry that the Ask harness
([web-ui.md](web-ui.md#ask)) also reads, so a question asked in the web UI
and a question an agent asks over MCP call the same code. The server writes
only through two narrow tools: `mark` and `propose`.

## Connecting a client

The fastest way for Claude Code and Codex is `acadus-kb agent install`,
which also installs the skill ([agents.md](agents.md)). By hand:

```sh
# Claude Code
claude mcp add --scope user acadus-kb -- acadus-kb --kb ~/research/my-kb serve mcp

# Codex
codex mcp add acadus-kb -- acadus-kb --kb ~/research/my-kb serve mcp

# A knowledge base running in a container
claude mcp add --scope user acadus-kb -- docker exec -i my-kb acadus-kb --kb /kb serve mcp
```

For any other client, the server entry is the command
`acadus-kb --kb /path/to/my-kb serve mcp` with no arguments of its own. Give
each knowledge base its own server name to attach more than one.

## Read-only mode

`serve mcp --read-only` offers an agent the knowledge base to read and nothing
to change it with. The server lists and accepts only the tools whose registry
entry has `writes` false and that do not call a model; every other tool is not
listed, and a call to one by name is refused as an unknown tool. The same
holds over HTTP (`serve mcp --http --read-only`), and the `INSTRUCTIONS` text
tells the client that the server is read-only.

| Tools offered | Tools left out |
|---|---|
| `search`, `get`, `neighbors`, `path`, `challenges`, `contradictions`, `timeline`, `queue`, `sql`, `cite_check`, `submit_check`; with ideation enabled also `ideas`, `sessions`, `results`, `trajectory`, `transcripts`; any read tool an extension adds | `mark`, `propose`; with ideation enabled `idea_suggest`, `idea_ground`, `idea_edit`, `idea_contribute`, `session_new`, `session_say`, `session_recap`, `result_record`, `transcript_extract`; any extension tool that writes |

`session_say`, `session_recap`, and `transcript_extract` call a model, so they
are also left out for a reason of their own: a reading agent should not spend
the owner's model budget. Resources (`kb://...`) are read-only already and stay.
`mark` is left out although a reader may call it on the org server, because it
changes the reading state. The flag is the one spelling; it does not depend on
roles, so it works on a local knowledge base, which has none. The org server
applies its own roles and read-only tokens ([server.md](server.md)).
`acadus-kb agent install ... --read-only` registers the server with this flag
([agents.md](agents.md)).

## Over HTTP

`serve mcp --http` serves the same tools and resources as streamable HTTP, so
a client on another machine can reach a knowledge base that lives on this one:

```sh
acadus-kb --kb ~/research/my-kb serve mcp --http --port 8422 --token "$ACADUS_MCP_TOKEN"
```

| Option | Meaning |
|---|---|
| `--http` | Streamable HTTP at `http://HOST:PORT/mcp` instead of stdio |
| `--host` | Bind address, `127.0.0.1` by default. Binding another address turns off the framework's Host-header allow-list (a defence against DNS rebinding in a browser, which cannot apply to a remote client); the token still guards every request |
| `--port` | Default `8422` |
| `--token` | The access token. Default: `ACADUS_MCP_TOKEN`, else a random token that the command prints at start |

Every HTTP request must carry the token, as `Authorization: Bearer <token>` or
`X-Acadus-Token: <token>`; anything else gets a 401. The token is the only
guard, and it applies on loopback too. The comparison is constant-time. The
transport is plain HTTP, so on a network you do not control, put the port
behind a TLS reverse proxy. The server shows the user named by `--user` their
own reading state in a shared knowledge base, as on stdio. Register it in
Claude Code with:

```sh
claude mcp add --transport http acadus-kb http://host:8422/mcp --header "Authorization: Bearer $ACADUS_MCP_TOKEN"
```

Each tool carries a minimum role (`reader` for the read tools and `mark`,
`contributor` for `propose`). A local server has no roles and offers every
tool; the org server offers only the tools the caller's role may call.

## On the org server

Each knowledge base hosted on an org server ([server.md](server.md#mcp)) has
an MCP endpoint at `https://<server>/kb/<slug>/mcp`, streamable HTTP, with a
personal access token from the server's "My tokens" page as the bearer
token:

```sh
claude mcp add --transport http acadus-hall https://kb.example.org/kb/hall/mcp \
  --header "Authorization: Bearer $ACADUS_PAT"
```

```toml
# Codex, ~/.codex/config.toml
[mcp_servers.acadus-hall]
url = "https://kb.example.org/kb/hall/mcp"
bearer_token_env_var = "ACADUS_PAT"
```

The tools are the same, filtered by your role on that knowledge base, and a
read-only token gets no write tools. They act as you: `get`, `queue`, and
`mark` use your own reading state and notes, and `propose` files the
proposal under your email. The `kb://` resources are the same files, and a
path that leaves the record folders is refused. A knowledge base you cannot
read, or one a KB-scoped token does not cover, answers 404. Only a bearer
token works here, never a browser session.

A tool call that fails for a reason a person can act on (an unknown id, a
status that is not one of the four, SQL that is not a `SELECT`) returns that
message with the error, so a client can show it or correct the call. The
server's folder paths are replaced by `<knowledge base>`, and a call refused
because a job holds the knowledge base says only that a job or another change
is writing to it. Any other failure, a bug or an unreachable dependency,
returns `Error executing tool <name>` and nothing else: no path, stack trace,
or setting. The server logs the details. A local `serve mcp` keeps the
generic reply for every failure.

## Tools

| Tool | Arguments | Use it for |
|---|---|---|
| `search` | `query`, `kind`, `limit`, `layer` | Finding papers, concepts, challenges, claims, and full-text passages. Lexical (FTS5) with registry aliases expanded |
| `get` | `id`, `layer` | The full record: frontmatter, rendered sections, and the human-owned notes. With [vocabulary mappings](vocabulary.md), a concept or challenge also has `mappings`. In a shared knowledge base the frontmatter carries the server's user's `reading` block and `personal_notes` holds their notes; `sections.Notes` is the team's |
| `neighbors` | `id`, `relation`, `direction`, `depth`, `layer` | Typed traversal with the quote behind each edge. With mappings to a selected upstream, a hop may cross into it |
| `path` | `a`, `b`, `max_depth`, `layer` | The shortest connection between two nodes, across layers through mappings when there are any |
| `challenges` | `status`, `about`, `layer` | Open problems in an area, with counts and the latest movement |
| `contradictions` | `about`, `layer` | Claim pairs that contradict each other, with both quotes |
| `timeline` | `slug`, `layer` | How a concept or challenge developed, paper by paper |
| `queue` | `n`, `layer` | What to read next, with reasons (ranked for the server's user in a shared knowledge base) |
| `sql` | `query`, `layer` | Read-only SQL against the index, capped at 200 rows ([queries.md](queries.md)) |
| `submit_check` | `tex`, `venue`, `pdf`, `offline` | Checking a manuscript against a venue's rules before submitting ([Submission check](../manuscript/submission-check.md)). It reads files of the machine it runs on, so an org server refuses it |
| `mark` | `paper_id`, `status`, `layer` | Setting a reading status. In a shared knowledge base it sets the status of the user the server was started for (`serve mcp --user EMAIL`) and fails without one |
| `propose` | `kind`, `patch`, `rationale`, `evidence` | Filing a proposal for the user to review; nothing is applied |

The skill's [tool reference](https://github.com/RebelOfDeath/acadus/blob/main/claude/acadus-kb/skills/acadus-kb/references/tools.md) lists
every result shape and every proposal patch.

### The `layer` argument

A knowledge base that subscribes to upstreams ([federation.md](federation.md))
offers a `layer` argument on every tool above except `propose`: `local`, an
upstream's name, a comma list, or `all`. With none, a call reads every layer,
unless the server was started with `serve mcp --layer LAYER` (the Ask harness
sets the same default for a question), in which case that selection applies.
Each row of a result carries the `layer` it came from, a paper that is in
several layers is shown once with `also_in`, and the result lists the `layers`
it drew on and any `warnings` (an upstream that was never pulled, or one whose
access was lost). `sql` attaches the mirrors as `up_<name>`, `mark` can mark an
upstream's paper (the state goes to your overlay), and `get` returns it with
your reading block and notes. The argument is advertised only when the
knowledge base has upstreams: without them the tool list and every output are
the ones in this table without `layer`.

## Resources

The resources are this knowledge base's own files; an upstream's records are
read through the tools and their `layer` argument.

Every record is a resource at `kb://<path>`: `kb://papers/<id>.md`,
`kb://concepts/<slug>.md`, `kb://challenges/<slug>.md`, `kb://briefs/<date>.md`,
and the registry files at `kb://registry/concepts.json`, `challenges.json`,
and `pending.json`. A template resource `kb://{+path}` reads any of them.

## Ids and citations

Papers have ids like `pan2024losttranslation-crf7kd`, concepts and
challenges have slugs, and claims are `<paper_id>#c<N>`. Claim ids are stable
across re-extraction, so an answer that cites `[[pan2024losttranslation-crf7kd#c3]]`
keeps pointing at the same claim. The web UI and Obsidian both resolve these
wikilinks.

## Semantic search

acadus-kb has no embeddings. Attach
[zotero-mcp](https://github.com/54yyyu/zotero-mcp) next to it for semantic
search over the PDFs themselves: each paper's `source_ids.zotero` is its
item key there, so an agent can move between the two.

## Concurrency

Before each read the server brings the index up to date with the files,
and it takes the writer lock only for `mark` and `propose`. It can run while
a sync runs; reads then see the index as it was before the sync, and the
sync brings it up to date when it finishes. Inside Docker, run the server with `docker exec` in the container
that also runs the sync, not as a second process on the host against the
same folder: SQLite locking does not hold across Docker Desktop's file
sharing.
