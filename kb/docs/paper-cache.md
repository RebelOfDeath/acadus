# The paper cache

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
- [The ledger](#the-ledger)
- [When the cache is damaged or cannot be written](#when-the-cache-is-damaged-or-cannot-be-written)
- [Privacy](#privacy)

## Turning it on

```toml
[cache]
backend = "folder"                  # none (default) | folder
path = "~/.cache/acadus-kb/papers"  # the folder backend's directory
publish = true                      # share the cards this knowledge base pays for
near_hit = "ask"                    # ask | verify | off
near_hit_jaccard = 0.80             # text similarity that makes a paper a near hit by itself
```

| Key | Default | Meaning |
|---|---|---|
| `cache.backend` | `none` | `folder` keeps records as files in a directory. A server backend arrives in a later release; a value this version does not know produces a warning and the sync carries on without the cache |
| `cache.path` | `""` | The folder backend's directory. `~` is expanded; a relative path is relative to the knowledge base |
| `cache.url` | `""` | Reserved for the server backend |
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

## The ledger

```
acadus-kb ledger [--by kb|model|day]
```

Sums this knowledge base's run logs and card stage records: cards paid and
what they cost, other model costs, cards reused from the cache, cards kept
after a text change, and what those saved. A reused card saves what the
cached card cost its producer. The JSON carries one row per group and a
total, plus the cache's record count when a backend is set.

## When the cache is damaged or cannot be written

- A file that is not valid JSON, or has the wrong shape, is skipped with one
  warning and the lookup counts as a miss. Publishing the same key later
  replaces the damaged file.
- A directory that cannot be written produces one warning at publish time.
  The sync still succeeds and the cards stay in your knowledge base.
- A backend that fails or is unknown produces one warning, and the card
  stage cards as it would without a cache.

Warnings appear in the run summary under `card.cache.warnings`, in the run
log, and as `cache warning:` lines in `sync` output.

## Privacy

The cache holds cards, which quote the papers they describe. Publish only
what you are willing to share with everyone who can read the cache folder.
Set `cache.publish = false` to read from a cache without adding to it. The
record has no field for personal state, and nothing in it names your
knowledge base or your files. The producer field holds an email or an
operating system account name.
