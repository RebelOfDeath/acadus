---
title: Subscriptions and federation
order: 510
description: Reading shared knowledge bases as upstreams covering configuration, pulling, layers, copying papers, and contributing back.
section: Literature
---

A personal knowledge base can read other knowledge bases next to its own.
Each one is an **upstream**: a team's shared knowledge base on an org server,
or another folder on your machine. You pull a snapshot of it into a mirror,
and from then on search, `get`, `queue`, the web UI, the MCP tools, `sql`, and
Ask can read your own records and the upstream's together. Nothing is copied
into your records unless you ask for it, your reading state and notes on an
upstream's papers stay in your own overlay, and nothing you do changes the
upstream.

![The Papers view with two subscriptions](../../images/kb/federation-papers.png)

## Quick start

Add an upstream to `acadus-kb.toml`:

```toml
[[upstreams]]
name = "hall"
url = "https://kb.example.org/kb/hall"
token_env = "ACADUS_HALL_TOKEN"

[[upstreams]]
name = "lab"
path = "../lab-kb"
```

Put an access token in the environment variable `token_env` names, then pull:

```sh
export ACADUS_HALL_TOKEN=acadus_pat_...
acadus-kb pull                   # every upstream; or: acadus-kb pull hall
acadus-kb upstreams              # when each was pulled, and from what
acadus-kb search "trust calibration"          # reads local, hall, and lab
acadus-kb search "trust calibration" --layer hall
acadus-kb mark <paper id from hall> read       # your own state, kept in overlay/
acadus-kb copy hall:<paper id>                 # import a paper into this knowledge base
```

A knowledge base with no `[[upstreams]]` behaves exactly as it did before:
same files, same output, same MCP tools, no network.

## Configuration

| Key | Default | Meaning |
|---|---|---|
| `upstreams[].name` | required | Lower-case letters, digits, hyphens, and underscores, at most 40, starting with a letter or digit. It names the layer, the mirror folder, and the SQL schema (`up_<name>`, with hyphens turned into underscores). `local` and `all` are reserved, and two names may not give the same schema name |
| `upstreams[].url` | | A hosted knowledge base, for example `https://kb.example.org/kb/hall`. The snapshot is fetched from `<url>/api/snapshot`. The URL may not carry credentials, a query, or a fragment, and plain `http` is accepted only for a loopback address, because the token travels in a header |
| `upstreams[].path` | | A local folder that holds a knowledge base, relative to this one or absolute. A git repository is read at `HEAD`; a plain folder is read from its record files |
| `upstreams[].token_env` | none | The name of an environment variable that holds the access token. The token is never read from the config file, never written to disk, and never printed. An upstream that needs none can leave it out |
| `upstreams[].max_mb` | `federation.upstreams_max_mb` | Size cap for this upstream's snapshot, as downloaded and as unpacked |
| `federation.upstreams_max_mb` | `500` | The default cap, in megabytes |

Exactly one of `url` and `path` is given. A bad entry is an error that names
it, and nothing else is read until it is fixed.

## Pulling

`acadus-kb pull [NAME] [--force] [--offline]` fetches each upstream's snapshot
into `.acadus-kb/upstreams/<name>/`, builds its index with the ordinary
indexer, and records what it fetched in `.acadus-kb/upstreams/<name>.json`:
the ETag, the upstream's HEAD commit, when it was pulled and last checked, and
how many papers and concepts it holds, and the upstream's `[kb] id` when its config has one (`acadus-kb upstreams` lists it, and `doctor` warns when two upstreams, or an upstream and this knowledge base, report the same id). Fetching a snapshot makes no model call
and costs nothing. When a pull brought something new from an upstream, the
command goes on to your [vocabulary mappings](vocabulary.md): it follows
mappings whose target was merged upstream (free), and with `mappings.auto` (on
by default) it suggests new mappings, which are lexical matches (free) and then
light model calls capped by `mappings.auto_budget_usd` (0.25 by default). Set
`mappings.auto = false` to keep a pull entirely free. Read commands never pull
by themselves, so what you see is what the last pull fetched; the web UI shows
when that was and has a Pull button.

The snapshot is the upstream's committed content, as `git archive HEAD` makes
it. The org server serves it at `/kb/<slug>/api/snapshot` with an `ETag` of
the HEAD commit and answers `304` when the ETag you send is still current, so
a pull of an unchanged upstream transfers nothing. A KB the token cannot read
answers `404`, which the server uses for a KB that does not exist as well.

| What happens | Result |
|---|---|
| The upstream changed | The new snapshot replaces the mirror |
| The upstream is unchanged (`304`) | Nothing is downloaded; the check time is updated |
| The token is refused or the KB is unreadable (`401`, `403`, `404`) | The mirror is marked **stale** with the reason and the date, and stays readable. Reads over it say so in a `warnings` entry. A later pull that succeeds clears the mark. With no mirror yet, the pull fails |
| The server is down, `--offline`, or the network is off | The mirror is left as it is, and the pull reports the failure. Everything keeps working offline once a mirror exists |
| The snapshot is damaged, too large, or unsafe | The pull fails and the previous mirror is untouched |
| The pull is interrupted | The previous mirror is still in use. A pull writes into a temporary folder and swaps it into place with a rename; a kill between the two renames is repaired the next time the mirror is opened |

`pull` with no name also deletes the mirrors of upstreams that are no longer in
the config. Reads never consult an upstream that is not configured, whether or
not its mirror is still on disk. `--force` downloads again even when the
upstream has not changed.

### What the mirror keeps

A mirror is derived state and is never committed (`.acadus-kb/` is git-ignored).
It keeps `acadus-kb.toml`, `papers/`, `concepts/`, `challenges/`, `registry/`
(without `sources.json`), and `proposals/resolved/`, and the public record
folders of the extensions your knowledge base enables (`ideas/`, `sessions/`, and
`results/` for ideation). A knowledge base that enables no extension keeps
exactly the core folders, as before extensions existed, and its layered reads
never return an extension's records. A private folder of an extension is never
kept, even if it was committed by mistake. Enabling an extension after a pull
makes the next pull fetch the snapshot again instead of answering "unchanged". The mirror is indexed with the extensions your
knowledge base enables, and its own `acadus-kb.toml` is not edited. Everything else in a
snapshot is dropped: `overlay/`, `.env`, prompts, schemas, the inbox, open
proposals. There is no full text in a mirror, so full-text search covers only
your own papers.

A snapshot of a **personal** knowledge base would carry its owner's reading
blocks and notes. The mirror rewrites each such record the way a shared
knowledge base keeps it, with the `reading` block replaced by a top-level
`added_at` and the notes emptied, so no one's reading state or private notes
reach your index. A record that cannot be rewritten is removed from the mirror.
An extension does the same for its own folders through `Extension.strip_personal`, and it
also runs over the resolved proposals of the extension's kinds. For a personal knowledge base that
enables ideation, the mirror drops `sessions/`, empties the `## Notes` of ideas and results,
removes an idea's `sources` and suggested grounding, and removes the resolved
`ideation-suggest`, `ideation-edit`, and `ideation-ground` proposals, which quote conversations.
A shared knowledge base is mirrored as written.

### The tarball is untrusted

Unpacking follows these rules, and a test per rule uses a hostile tarball:

- A member whose path is absolute, contains `..` or a backslash, or would land
  outside the mirror stops the pull.
- Symlinks, hard links, devices, and pipes are never written (they are counted
  and reported as `skipped_links`).
- Only regular files under the folders above are written.
- The download is capped while it streams, and so is the total of the declared
  sizes and of the bytes actually unpacked, which stops a compression bomb. The
  file count is capped too.
- A tarball that holds no knowledge base content does not replace a mirror.

## Layers

A **layer** is where a record comes from: `local` (this knowledge base) or an
upstream's name. The read tools and commands take a layer selection:

| Selection | Reads |
|---|---|
| `local` | This knowledge base only |
| an upstream's name | That upstream's mirror only |
| `hall,lab` | A comma list of layers |
| `all` | This knowledge base and every pulled upstream |

With no selection, a knowledge base that has upstreams reads `all` and one
without reads `local`, so the second behaves as it always did. An upstream that
was never pulled is skipped with a note when it is reached through `all` and is
an error when you name it.

Where the selection applies:

| Surface | How |
|---|---|
| CLI | `--layer` on `search`, `get`, `graph`, `challenges`, `contradictions`, `queue`, `sql`, `mark`, `ask`, and `serve mcp` |
| MCP and Ask tools | A `layer` argument on `search`, `get`, `neighbors`, `path`, `challenges`, `contradictions`, `timeline`, `queue`, `sql`, and `mark`. The argument is advertised only when the knowledge base has upstreams, so its tool list is unchanged otherwise |
| Web UI | The layer filter and badges on Papers and search, `?layer=` on a record page, and a layer choice on Ask. See [web-ui.md](web-ui.md#layers) |

When upstreams are configured, every result row carries a `layer`, and a result
also lists the `layers` it drew on (with when each upstream was pulled and
whether it is stale) and any `warnings`. Without upstreams the outputs are the
ones documented elsewhere, byte for byte.

`neighbors` and `path` run inside each layer: the layers are separate graphs
until [vocabulary mappings](vocabulary.md) join them. Without mappings a path
connects two nodes of one layer; with them a step can follow a mapping from one
of your concepts to the upstream's entry. `get` on a concept lists its mappings,
and a search written in your vocabulary also finds the upstream's records of the
entries you mapped.
Search ranks each layer with its own index and its own vocabulary aliases and
merges the rows by score.

### The same paper in several layers

Two records are the same work when they share a normalized DOI, arXiv id (the
version is ignored, and an arXiv DataCite DOI counts as the arXiv id), OpenAlex
id, or Semantic Scholar id. Paper ids are not compared, since a preprint and
its journal version have different ids. Search, the queue, and the Papers view
show such a paper once, from the first layer in order (`local`, then the
upstreams as configured), and name the others in `also_in`:

```json
{"layer": "local", "id": "eliasson2025readingbetween-zrq227",
 "also_in": [{"layer": "hall", "id": "eliasson2025readingbetween-4bd4si"}]}
```

A concept or challenge that has the same slug in two layers is two rows, told
apart by `layer`. `get` returns the first layer's record unless you pass
`layer`.

## Your state on an upstream's papers

Marking works on any layer's paper, from the CLI, MCP, and the web UI:

```sh
acadus-kb mark <paper id> read            # local paper if you have it, else the upstream that does
acadus-kb mark <paper id> read --layer hall
```

The state lives in your own overlay and never in the mirror or the upstream.
The queue treats an upstream paper you marked read as read: it leaves the
queue, and the papers that cite it rank higher. A paper that is read in one
layer is not queued from its twin in another.

In a **personal** knowledge base the overlay is two kinds of plain file, both
committed with the knowledge base (the next `sync` commits them, as it commits
`papers/`):

```
overlay/reading.json              one object keyed by <layer>/<paper id>
overlay/notes/<layer>/<id>.md     your notes on one paper, free Markdown
```

`reading.json` has sorted keys and two-space indentation, so marking one paper
changes a few lines:

```json
{
  "hall/okafor2024doexplanations-v3ugb2": {
    "added_at": "2026-09-09",
    "priority": null,
    "read_at": null,
    "status": "skimmed"
  }
}
```

The notes files open in Obsidian. A paper page shows them under "Your notes",
and `get` returns them as `personal_notes`. Keys and file names are checked,
so an id from an upstream cannot name a path outside `overlay/`.

In a **shared** knowledge base the same state lives in the per-person SQLite
overlay (`overlay/personal.sqlite`, git-ignored) under the same
`<layer>/<paper id>` keys, one set per user, and `--user` is required to mark.
A server keeps it in its database.

An `overlay/personal.sqlite` that an earlier version left in a personal
knowledge base is moved into these files the first time the overlay is used.
Only the owner's rows move (the user you pass, or the only user in the file);
rows of other people stay in the SQLite file, which is then ignored by name in
`.gitignore`, so another person's state never reaches git.

## Copy into my KB

```sh
acadus-kb copy hall:<paper id> --plan     # what would happen, and what a fresh card would cost
acadus-kb copy hall:<paper id>
acadus-kb copy hall:<paper id> --pdf ~/papers/explanations.pdf
```

`copy` imports an upstream's paper into this knowledge base. It adds the paper
from its identifiers and metadata, acquires the text here the usual way (or
uses `--pdf`), and takes the card from the upstream's mirror. The upstream's
record is read back into the card the model would have written: the claims and
their quotes, the concept and challenge links with the labels and definitions
the upstream's registry gives them, and the prose sections. It goes through the
same rules as a [paper cache](paper-cache.md) hit:

- If the text you fetched is the one the upstream carded (same text hash), the
  card is reused with no model call, after the usual evidence check against
  your text.
- If it is another version of the same work, the card is reused when the
  work ids match and the quotes survive in your text (`card.evidence_ratio`).
  Otherwise a `reuse-card` proposal waits for your decision, and no card is paid
  for before you decide.
- If the upstream carded the paper with a different card prompt or schema than
  this knowledge base uses, or from the abstract alone, its card is not offered
  and `--plan` says so. The card is then made here and costs what `sync --plan`
  estimates.

Concepts and challenges resolve against your own registry, so a label the
upstream calls "Trust calibration" lands on your `trust-calibration` if you
have it. The upstream's own links, claim links, and reading state are not
copied. A paper you already have, matched by work id, is reported and left
alone. The stages after the card (resolve, link, delta) run as in any `add`
and may make light model calls; the card is the call `copy` avoids. The same
action is the "Copy into my KB" button on an upstream paper in the web UI.

## Contributing back

`acadus-kb contribute paper|concept|challenge REF --to UPSTREAM` (and
`acadus-kb ideation contribute IDEA --to UPSTREAM` for an idea) sends one of
your own records to an upstream, where a maintainer approves or rejects it,
and `acadus-kb contributions` shows what became of it. What is sent, what
stays private, and how review works are in
[teams.md](teams.md#contributing-and-reviewing-in-detail).

## SQL

The `sql` tool and `acadus-kb sql` attach each pulled mirror's index read-only
as `up_<name>` (hyphens become underscores), with your own index as `main`.
`--layer` or the tool's `layer` argument chooses which mirrors are attached.
The read-only guard covers the attached databases: only `SELECT` and
`WITH ... SELECT` run, and `ATTACH`, `DETACH`, `PRAGMA`, and every write are
refused. [queries.md](queries.md#querying-upstreams) has recipes.

## Ask

Ask can use local and mirrored layers in one question. With upstreams, the
tools it calls read `all` unless the question names a layer; the Ask page and
`acadus-kb ask --layer` set the selection for every call in the question, and
the model can pass `layer` itself. The model is told, through the tool list,
that results carry a `layer` and that a paper in several layers is shown once.

## On a server

A server that hosts the upstream itself does not need a mirror. It sets
`kb.upstream_resolver`, a function from the upstream's config to the hosted
KB's folder, applied with the acting user's role, and `layer_kb` asks it
instead of looking for a mirror. The same `[[upstreams]]` entry works in both
places: `url = "https://kb.example.org/kb/hall"` is pulled over HTTP on a laptop
and resolved by slug (`hall`) on the server. A user who cannot read the KB gets
the same "not available" a missing mirror gives. `pull` reports `hosted` and
does nothing for such an upstream.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `upstream 'hall' has not been pulled yet` | Run `acadus-kb pull hall` |
| `the environment variable ACADUS_HALL_TOKEN is not set` | Export the token where the command runs. The web UI's Pull button runs a subprocess of the server, which needs the variable too |
| `stale: access was lost` in a result | The server answered 401, 403, or 404. Check the token with the KB's maintainer; the mirror stays readable until a pull succeeds |
| `a token must not travel over plain http` | Use an `https` URL. `http` is accepted for `localhost` and `127.0.0.1` only |
| The snapshot is refused as too large | Raise `federation.upstreams_max_mb` or the upstream's `max_mb` |
| An upstream's paper shows no full-text hits | Mirrors hold records, not text; full-text search covers your own papers |
