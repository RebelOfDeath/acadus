---
title: The paper cache
order: 530
description: Sharing paper cards between knowledge bases covering exact and near hits, backends, plans, the ledger, and privacy.
section: Literature
---

A card is the expensive call in a sync. The paper cache lets a card that was
made once be reused by every knowledge base that reads the same paper, so
nobody pays for it twice. This page covers what the cache stores, how a card
is found again, what happens when the text is not quite the same (a new
arXiv version, a journal version of a preprint), and how to see what it
saved.

The cache is off until you configure a backend. A knowledge base without
one looks up and publishes nothing. Keeping a paper's own card when its text
changes (see [below](#your-own-card-when-the-text-changes)) works with or
without a backend.

- [Turning it on](#turning-it-on)
- [What a record stores](#what-a-record-stores)
- [Exact hits](#exact-hits)
- [Near hits](#near-hits)
- [Your own card when the text changes](#your-own-card-when-the-text-changes)
- [Plans](#plans)
- [Publishing](#publishing)
- [Several knowledge bases on one machine](#several-knowledge-bases-on-one-machine)
- [The server backend](#the-server-backend)
- [Hosted knowledge bases](#hosted-knowledge-bases)
- [Choosing in the web UI](#choosing-in-the-web-ui)
- [The ledger](#the-ledger)
- [When the cache is damaged or cannot be written](#when-the-cache-is-damaged-or-cannot-be-written)
- [Privacy](#privacy)

## Turning it on

```toml
[cache]
backend = "folder"                  # none (default) | folder | server
path = "~/.cache/acadus-kb/papers"  # the folder backend's directory
url = "https://kb.example.org"      # the server backend's address (instead of path)
token_env = "ACADUS_TOKEN"          # the server backend's token variable (default ACADUS_TOKEN)
publish = true                      # share the cards this knowledge base pays for
near_hit = "ask"                    # ask | verify | off
near_hit_jaccard = 0.80             # text similarity that makes a paper a near hit by itself
```

| Key | Default | Meaning |
|---|---|---|
| `cache.backend` | `none` | `folder` keeps records as files in a directory; `server` uses the org server's cache over HTTP ([below](#the-server-backend)). A value this version does not know produces a warning and the sync carries on without the cache. Knowledge bases hosted on the org server use the server's cache without this key ([below](#hosted-knowledge-bases)) |
| `cache.path` | `""` | The folder backend's directory. `~` is expanded; a relative path is relative to the knowledge base |
| `cache.url` | `""` | The server backend's address: the org server's base URL (an address such as `https://kb.example.org/kb/hall` is cut back to the host). `https://` only, except for a loopback address |
| `cache.token_env` | `""` | The server backend: the name of the environment variable that holds a personal access token (`ACADUS_TOKEN` when empty). The token is never read from the config file |
| `cache.publish` | `true` | Publish every card this knowledge base pays for. Applies only when a backend is set. Set it to `false` for a read-only cache |
| `cache.near_hit` | `ask` | The policy for near hits: `ask`, `verify`, or `off` (see [Near hits](#near-hits)). A paper's own card follows `card.on_text_change` |
| `cache.near_hit_jaccard` | `0.80` | A cached record whose text is at least this similar to a paper's counts as a near hit even when no id or title matches |

`card.evidence_ratio` (0.90) is the threshold for "this quote is in the
text" everywhere on this page.

## What a record stores

One record per card, keyed by the hash of the paper's text and the card
stage version (a hash of the card prompt, the card schema, and the card
code version). A model change does not change the key, so a card made with
one model is found by a knowledge base configured for another.

A record holds:

- the card: the model's output after the evidence check (items whose quotes
  were not in the text are already gone), before vocabulary resolution, so
  each knowledge base resolves concepts and challenges against its own
  registry;
- the model, the effort, who made the card (the email from `--user` or
  `ACADUS_USER`, else the operating system account name, which is what a
  folder cache shared by several local knowledge bases usually shows), what
  it cost, and when;
- the paper's metadata: the DOI, arXiv id, OpenAlex id, and Semantic Scholar
  id, the title, authors, year, venue, the abstract that a metadata service
  gave, the arXiv version printed on the first page when there is one, and
  how the text was obtained;
- a fingerprint of the text: a MinHash signature of 128 numbers over
  five-word shingles. The text cannot be rebuilt from it. It is computed
  with seeded hash functions, so every process and Python version produces
  the same signature for the same text.

What a record does not hold: the paper's text or any piece of it beyond the
quotes the card itself cites, your reading status, notes, focus, Zotero
keys, file hashes, file names, or paths.

A card made by an older card prompt has another key. It is neither an exact
hit nor a near hit, because a card from an older prompt would be stale the
moment it landed in your knowledge base and the next sync would pay for it
again. Old records stay in the folder and are ignored.

## Exact hits

Before the card stage calls a model for a paper, it asks the cache for the
paper's text hash. On a hit the stored card is checked against your local
text (a formality for identical text), resolved against your registry, and
written as if the model had just returned it. No model call is made. The
card stage record says where the card came from:

```yaml
card:
  version: card-133190
  model: claude-sonnet-5-5          # the model that made the card
  input: sha256:81f4...
  reused:
    kind: exact
    from: alice@example.org
    saving_usd: 0.31
```

`acadus-kb recard` never takes a card from the cache: re-carding on purpose
means asking a model again.

## Near hits

A near hit is a cached card for a different text of what looks like the same
work. The cache finds candidates that share a work identity with the paper
(DOI, arXiv id without its version, OpenAlex id, Semantic Scholar id), that
the duplicate scorer of `acadus-kb dedupe` rates likely or possible (similar
title and a shared author surname), or whose text fingerprint has an
estimated Jaccard similarity of `cache.near_hit_jaccard` or more. For each
candidate your knowledge base computes, on your own text:

| Field | Meaning |
|---|---|
| `relation` | `arxiv-version` (the same arXiv id; the stamp on each first page gives the version numbers, shown as `versions`), `preprint-published` (an arXiv-only record and a record with a publisher DOI for the same work), `same-work-different-text` (a shared id and different text), or `similar-text` (no shared id) |
| `identity` | The shared work ids |
| `jaccard` | Estimated text similarity from the fingerprints |
| `survival`, `quotes_found`, `quotes_total` | The share of the cached card's quotes that the evidence checker finds in your text |
| `title_similarity`, `year_diff` | How far the two records' titles and years are apart |
| `decision` | `reuse` when the policy reuses the hit by itself, else `ask` |

The cached card is the same for every candidate, so survival is the number
that tells you whether it still describes your text. A card with no quotes
proves nothing, so its survival is empty and it is never reused by itself.

### Policies

| `cache.near_hit` | What happens to a near hit |
|---|---|
| `ask` (default) | Never reused automatically. A `reuse-card` proposal is filed and the paper waits |
| `verify` | Reused automatically when the paper shares a work id with the cached record and survival is at least `card.evidence_ratio`. Every other near hit gets a proposal |
| `off` | Near hits are not looked for. Exact hits still count |

A paper with an undecided near hit is deferred, not carded: no model call is
made until you decide, so no money is spent on a card you may not need. The
run summary lists the deferred papers, and each has a `reuse-card` proposal
in `acadus-kb proposals`.

- Approving reuses the cached card with the quotes that are not in your text
  dropped. Page references that do not exist in your text's page map are
  recomputed from your text.
- Rejecting leaves the paper stale, and the next sync cards it with a model.
  A rejected proposal is not filed again from the same evidence.

### Worked example: arXiv v1 and v2

Alice cards `2401.00001` (v1). Bob adds the paper to his knowledge base and
the text he gets is v2, which adds an appendix.

```
$ acadus-kb sync --plan
...
Estimated cost:        $0.12
Cards awaiting a decision: 1 (about $0.10 if carded fresh)
  near hit  lovelace2024trustcalibration-goraye: arxiv-version; v1 cached, v2 here; text 94% similar; 3 of 3 quotes found; ask
```

With `near_hit = "ask"` the sync files a proposal and spends nothing on that
paper:

```
Waiting for your decision (1): one reuse-card proposal per paper, see `acadus-kb proposals`. No card was paid for these:
  lovelace2024trustcalibration-goraye: 2026-10-16-reuse-card-fcbgwq
```

`acadus-kb proposals approve 2026-10-16-reuse-card-fcbgwq` writes Alice's
card for Bob's v2 text. With `near_hit = "verify"` the same sync reuses the
card by itself, because the arXiv id matches and all three quotes survive.

If v2 had rewritten the results section, two of the three quotes would
survive (67 percent), which is below 0.90. `verify` files the proposal as
well, and approving it keeps the two claims that are still supported and
drops the third.

### Worked example: preprint and journal version

Alice cards the preprint, which has an arXiv id. Carol adds the journal
version, which has a publisher DOI and the same OpenAlex id (the metadata
services link the two). The relation is `preprint-published`, the identity is
`openalex`, and the survival is whatever share of the preprint's quotes the
journal text keeps. Under `verify` a high survival reuses the card.

If the metadata services do not link the two, there is no shared id. The
duplicate scorer still finds the pair through the title and author surname,
and the relation is `preprint-published`, but `verify` does not reuse a hit
without a shared id: a yearly report that keeps its title looks the same to
a title match. The same goes for a report whose next edition rewrites its
findings: survival is low, and the hit is a proposal under every policy.

## Your own card when the text changes

When a paper's text changes (a new arXiv version replaced the old text) and
it already has a card, the card stage checks the quotes behind that card
against the new text before calling the card stale. This check does not need
a cache backend. `card.on_text_change` chooses what happens:

| `card.on_text_change` | Behaviour |
|---|---|
| `verify` (default) | If at least `card.evidence_ratio` of the quotes are in the new text (and there is at least one quote), the card is kept: items whose quotes are gone are dropped (claims are marked superseded), page references are recomputed, and the stage record's `input` moves to the new text with a note such as `text changed; 19 of 20 quotes survived`. Below that, the paper is carded again with a model, with no proposal and no waiting, so a plain sync never stalls |
| `ask` | The same check files a `reuse-card` proposal and the paper waits. Approving keeps the card; rejecting makes the next sync card it again |
| `recard` | No check: a changed text makes the card stale and it is carded again, as releases before the paper cache did |

A card made from an abstract alone is never kept for the full text. The
saving recorded for a kept card is an estimate at list price and is marked
as one.

## Plans

`sync --plan` and `add --plan` show what the cache will do before any model
is called. The JSON has `cards_reused`, `cards_deferred`, `near_hits` (a list
of the dicts described above, each with `paper_id` or, for an item not added
yet, `origin`), `estimated_saving_usd`, and `deferred_cost_usd` (what the
deferred papers would cost if carded fresh). `estimated_cost_usd` leaves out
both reused and deferred cards.

Survival and similarity need the paper's text. The plan computes them when
the text is already cached locally; for an item that has not been acquired
yet it lists the hits found by id and title and says `after acquire`.

## Publishing

With `cache.publish = true`, every card a sync pays for is published after
the commit that stores it, so the cache never holds a card your knowledge
base rejected. A reused card is not published again. A key that already has
a record keeps the first one: when two knowledge bases publish the same key
at once, the second write is a no-op.

## Several knowledge bases on one machine

Point every knowledge base at the same folder, for example the per-project
knowledge bases that the plugin creates:

```toml
[cache]
backend = "folder"
path = "~/.cache/acadus-kb/papers"
```

The folder holds `records/<xx>/<key>.json` (the card) and
`index/<xx>/<key>.json` (the same without the card, which is what searches
read). Files are written under a temporary name and linked into place, so
a reader never sees a half-written file, and any number of processes can
read and publish at once. Each knowledge base resolves a reused card against
its own registry, so two knowledge bases with different vocabularies end up
with different concept links from the same card.

## The server backend

```toml
[cache]
backend = "server"
url = "https://kb.example.org"
token_env = "ACADUS_TOKEN"
```

The org server ([server.md](server.md)) keeps one cache for everyone who can
sign in. A knowledge base on a laptop reaches it with a personal access
token from the variable `cache.token_env` names. Records are stored in the
server's control-plane database and are looked up through four calls:

| Call | Route |
|---|---|
| exact lookup | `GET /api/cache/records/<card_version>/<text_hash>` |
| candidates | `GET /api/cache/candidates?card_version=...&doi=...&arxiv=...&title=...&author=...&year=...&fp=...` |
| publish | `POST /api/cache/records` |
| statistics | `GET /api/cache/stats` |

What each kind of token may do:

| Token | Look up | Publish |
|---|---|---|
| A session, or a personal access token | yes | yes; the token's user is recorded as the producer |
| A token limited to one KB | yes | no (403) |
| A read-only token | yes | no (403) |

The cache is the server's and is shared by all its KBs, so a token limited to
one KB still looks records up. A refused publish keeps the card in your
knowledge base and produces one warning.

A lookup sends the text hash, the card version, the work ids, the title, up
to ten author names, the year, and the MinHash signature. It never sends
text. A publish sends the record described under
[What a record stores](#what-a-record-stores). The server sets `producer` to
the signed-in person and `created_at` to its own clock, drops fields it does
not know, normalizes the ids, and refuses a record that is malformed or
larger than `cache.max_record_kb` in `server.toml` (256 kB by default) with
a 400. It checks the shape of the fingerprint and that `key` is the digest of
`text_hash` and `card_version`. It cannot check that a fingerprint or a card
belongs to the text behind the hash, because it never sees the text, so it
takes a publisher's word for that, as far as any signed-in person is trusted.

### Candidate search at scale

A server with tens of thousands of records cannot compare a query against
every signature. Each record has rows in an index table: its work ids, the
32 bands of its fingerprint, and the bands of its title's word set. A
query reads the rows for its own ids and bands (a few index lookups, each
capped), fetches at most 450 candidate records by primary key, and compares
the full signatures of those only. The shared ranking and the `likely` and
`possible` rules of the duplicate scorer are the folder backend's.

The 128 numbers of a signature are cut into 32 bands of 4. Two texts are
candidates when one band is identical. For two texts with Jaccard
similarity J, the chance that they share a band is `1 - (1 - J^4)^32`:

| J | Chance the search finds the pair by fingerprint alone |
|---|---|
| 0.90 | above 0.9999999 |
| 0.80 | above 0.9999999 |
| 0.70 | 0.9998 |
| 0.60 | 0.988 |
| 0.50 | 0.87 |

The default threshold `cache.near_hit_jaccard = 0.80` therefore loses a
similar text only with a probability below one in ten million. A threshold
below 0.6 accepts a false negative rate above one percent for pairs near it.
A pair with a shared id or a matching title is found by those rows whatever
its text similarity, so the bound applies to the fingerprint path only. A
band collision costs one comparison and never creates a wrong hit.

### When the server cannot be used

A server that cannot be reached, times out, answers with a server error
(5xx or 429), redirects, or refuses the token (401 or 403) is given up for
the rest of the run. The card stage cards as it would without a cache,
nothing is queued for publishing, and the run summary has one warning:

```
cache warning: paper cache unavailable: kb.example.org refused the token (401); check $ACADUS_TOKEN; carding without it
```

The next run asks the server again. A record the server rejects with a 400
(too large, malformed) is one `could not publish` warning, and the run carries
on. Approving a `reuse-card` proposal while the server is away fails with a
message, and the proposal stays open; it is not closed as obsolete.
`network.offline = true` in the configuration stops the backend from
contacting the server at all, with one warning.

## Hosted knowledge bases

A knowledge base that the org server hosts uses the server's cache without
any `[cache]` setting, and without HTTP: jobs and web requests reach the
database tables directly. The knowledge base's own `cache.backend`,
`cache.path`, and `cache.url` are ignored, so a hosted knowledge base cannot
point the server at a folder or another host. Its `cache.publish`,
`cache.near_hit`, and `cache.near_hit_jaccard` still apply.

- A server-run `sync`, `add`, `copy`, or `recard` publishes the cards it
  pays for with the person who started the job as the producer.
  `cache.publish = false` in a hosted knowledge base keeps its cards off the
  server; the ledger still counts them.
- Papers carded in a hosted knowledge base are found by every other hosted
  knowledge base and by every laptop with a token. Each knowledge base
  resolves a reused card against its own registry, so two teams with different
  vocabularies end up with different concept links from the same card
  ([teams.md](teams.md#reusing-each-others-cards)).
- Approving or rejecting a near hit in the web UI runs in the server process,
  with the person who clicked as the actor.

## Choosing in the web UI

A near hit is shown the same way in three places, with the same fields.

| Field | Shown as |
|---|---|
| Relation | In words: `arXiv v1, you are adding v3` (on the Drop page) or `arXiv v1 cached, this paper is v3` (on a paper), `preprint of this journal paper`, `journal version of this preprint`, `same work, different text`, `similar text`, or `this paper's text changed` for a paper's own card |
| The two records | The cached card's title, authors, year, and venue, next to the title of the paper you are adding or reading |
| Text | The estimated Jaccard similarity of the two texts, as a percentage and a number; before the text is fetched, `compared once the text is fetched` |
| Quotes | How many of the cached card's quotes are found in your text, for example `37 of 40 quotes found in your text (93 percent)`; below `card.evidence_ratio` the line is marked |
| Title and year | `the same title`, or how alike the titles are; `the same year`, or by how many years they differ |
| Carded by | Who made the card, with which model, and how long ago |
| Saves | What the cached card cost, which is what reusing it saves |

The three answers:

| Answer | What it does |
|---|---|
| Reuse this card | Approves the `reuse-card` proposal. The card is copied into the paper with the quotes that are not in its text dropped. No model call |
| Card it fresh | Rejects the proposal. The next sync cards the paper with a model, and the new card is published |
| Different paper | The same as fresh, and the proposal's note records that the two are different papers (a yearly report that keeps its title, for example). The rejected proposal is not filed again |

**The Drop page.** The plan lists every staged item for which a cached card
exists, found by work id and title. Similarity and quote survival need the
text, so they read `compared once the text is fetched`. The version is known
when the argument names it (`arxiv:2401.00001v3`) or the PDF's first page has
the arXiv stamp. Choose before you run the sync:

![The Drop page with a near hit](../../images/kb/near-hit-drop.png)

A choice becomes `near:<origin>` in the `decisions` of the add job (the key
is the `origin` of the hit in the plan, a resolved file path or a normalized
DOI or arXiv id). `reuse` reuses the best cached card, dropping the quotes
that are not in the text, and falls back to a `reuse-card` proposal when the
card fails the evidence check. `fresh` and `different` card the paper with a
model and file nothing. An item without a choice follows `cache.near_hit`:
under `ask` the paper waits in Review and nothing is paid for it. Choices
need the contributor role on a hosted knowledge base, since adding does.

**A paper's Source panel.** A paper with text and no card yet shows the
cached cards that may stand in for it, up to three, each with the three
answers. Choosing files the `reuse-card` proposal first when the sync has not,
then approves or rejects it, so the decision is one record whichever way it
was reached. A declined card shows as declined, and a declined card is not
offered again. Deciding needs the maintainer role on a hosted knowledge base;
readers and contributors see the hits.

![The Source panel with a near hit](../../images/kb/near-hit-source.png)

**Review.** A `reuse-card` proposal shows the same block, with Approve and
Reject in place of the three buttons. A proposal filed before this version
shows its rationale text as before.

![A reuse-card proposal in Review](../../images/kb/near-hit-review.png)

The JSON behind them is `GET /api/near-hits/{paper id}` (the hits, each with
its proposal and outcome, and any open `reuse-card` proposals for the paper)
and `POST /api/near-hits/{paper id}` with `{key, choice}`
([web-ui.md](web-ui.md#json-api)).

## The ledger

```
acadus-kb ledger [--by kb|model|day]
```

Sums this knowledge base's run logs and card stage records: cards paid and
what they cost, other model costs, cards reused from the cache, cards kept
after a text change, and what those saved. A reused card saves what the
cached card cost its producer. The JSON carries one row per group and a
total, plus the cache's record count when a backend is set.

### The server's ledger

```
acadus-kb ledger --server [--by kb|user|day|producer] [--hosted SLUG] [--days N]
```

The org server keeps a ledger of its own: who paid for which cards, and
which reuses saved how much, per person and per knowledge base. It records:

- a card that a server-run job pays for (the person who started the job
  pays, in that knowledge base);
- a card that someone publishes from a laptop (credited to the producer, with
  no knowledge base);
- a card that a hosted knowledge base reuses or keeps after a text change, with
  the saving (credited to the person who ran the job or approved the proposal);
- the reuse when a maintainer approves a contributed paper whose card is taken
  as the contributor made it: a `reused` row for the approver's knowledge base
  with the saving the card's estimate gives, and the contributor as the row's
  producer (see below).

A reuse by a knowledge base on a laptop is not recorded on the server, since
the server does not know who looks things up; that knowledge base's own
`acadus-kb ledger` has it.

Everyone sees their own rows. A knowledge base's maintainers also see
every row of that knowledge base, and admins see everything. The Ledger page of
the server's UI (`/#/ledger`, linked from each hosted knowledge base's rail)
and `GET /api/ledger` show the same numbers; `acadus-kb ledger --server`
prints them for the person whose token `cache.token_env` names.

![The server's Ledger page](../../images/kb/ledger.png)

A row stores the time, the person's email and the knowledge base's slug as
text (so the history outlives an account or a knowledge base), the event
(`paid`, `reused`, `retained`), the cost or saving, the model, a paper id, and,
for a reuse, the producer: whoever paid for the card that was reused (the
contributor of a contributed card, the publisher of a cached one). `--by
producer` groups by it, and a row without one counts for its own person. Rows
written before the column existed have no producer. It stores nothing about what was looked up.

## When the cache is damaged or cannot be written

- A file that is not valid JSON, or has the wrong shape, is skipped with one
  warning and the lookup counts as a miss. Publishing the same key later
  replaces the damaged file.
- A directory that cannot be written produces one warning at publish time.
  The sync still succeeds and the cards stay in your knowledge base.
- A backend that fails or is unknown produces one warning, and the card
  stage cards as it would without a cache. A server that is unreachable, or
  that refuses the token, is asked once per run
  ([above](#when-the-server-cannot-be-used)).

Warnings appear in the run summary under `card.cache.warnings`, in the run
log, and as `cache warning:` lines in `sync` output.

## Privacy

The cache holds cards, which quote the papers they describe. Publish only
what you are willing to share with everyone who can read the cache folder,
or, on the org server, with everyone who can sign in. Set
`cache.publish = false` to read from a cache without adding to it. The
record has no field for personal state, and nothing in it names your
knowledge base or your files. The producer field holds an email or an
operating system account name.

On the server:

- Any signed-in person sees which papers have been carded, their titles and
  authors, who carded them, and with which model, through lookups and the
  near-hit panels. A team that does not want its cards listed sets
  `cache.publish = false` in its knowledge base.
- A lookup is counted per day (exact lookups, hits, candidate searches,
  publishes). The count has no user, no address, no token, and no key. The
  server's own code does not log requests; a reverse proxy in front of it may
  log request lines, which contain the text hash. A token's last-used time, kept
  for every request as before, does not say what was looked up.
- A test sends a personal knowledge base through a sync with reading state,
  notes, and focus concepts set, then checks that none of them, and no file
  name or path, appears in the stored rows.
- Removing a person does not remove the cards they paid for: the producer
  stays as text. Records can be removed by age with
  `acadus-kb server cache prune` ([server.md](server.md#the-paper-cache)).
