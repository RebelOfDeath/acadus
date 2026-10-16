# Architecture

acadus-kb is a pipeline of deterministic Python stages around a few model
calls, writing plain files that a validation gate checks before they land.
This page describes what is stored, how each stage works, and which parts
a human owns.

## The knowledge base on disk

```
my-kb/
├── acadus-kb.toml           configuration
├── papers/<id>.md           one record per paper
├── concepts/<slug>.md       one record per promoted concept
├── challenges/<slug>.md     one record per promoted open challenge
├── registry/
│   ├── concepts.json        the controlled vocabulary: label, aliases, definition, parents, related
│   ├── challenges.json      challenges: label, aliases, statement, the concepts they are about
│   ├── pending.json         candidates that have not promoted yet, with their supporting papers
│   └── sources.json         the Zotero watermark
├── proposals/open/          judgment calls waiting for you
├── proposals/resolved/      decided proposals, with the decision and what it applied
├── briefs/<date>.md         dated summaries of what moved
├── prompts/, schema/        the literal model instructions and output schemas
├── inbox/                   drop PDFs and .bib files here
└── .acadus-kb/              derived state, never committed
    ├── index.sqlite         the query index
    ├── cache/text/          acquired full text, by hash
    ├── cache/pdf/           PDFs from inbox/, by SHA-256
    ├── cache/meta/          per-paper extras: pasted text, PDF URLs, acquire logs
    ├── cache/refs/          reference lists from OpenAlex and Semantic Scholar
    └── runs/                one JSON log per run: calls, costs, rejected quotes
```

Everything outside `.acadus-kb/` is the knowledge base proper and lives in
git. Everything inside it can be rebuilt: `acadus-kb reindex` rebuilds the
index, and a sync re-fetches missing text.

## Records

### Papers

A paper's id is `<first author surname><year><first title word>-<hash>`,
for example `pan2024losttranslation-crf7kd`. The frontmatter holds the
metadata and every extracted item; the body is rendered from it.

| Field | What it holds |
|---|---|
| `source_ids` | `doi`, `arxiv`, `openalex`, `s2`, `zotero`, `file_sha256`, `url` |
| `title`, `authors`, `affiliations`, `year`, `venue`, `abstract`, `tags` | metadata |
| `reading` | `status` (unread, skimmed, reading, read), `added_at`, `read_at`, `priority`: the one block you write, with `acadus-kb mark` |
| `claims` | up to 8, each `{id, kind, text, strength, evidence, location}`; ids are stable across re-extraction (`<paper>#c3`) |
| `concepts` | links `{slug, relation, evidence, location}`; relation is introduces, evaluates, applies, critiques, assumes, or surveys |
| `challenges` | links `{slug, stance, evidence, location}`; stance is raises, addresses, partially-addresses, reframes, or evidences |
| `related_work`, `mentions` | typed links to other papers: builds-on, contradicts, replicates, extends, compares-against |
| `claim_links` | claim to claim: supports, contradicts, refines |
| `cites` | papers in this knowledge base that this paper cites |
| `delta` | "What's new here": how the paper's method and results compare with its nearest neighbours |
| `extraction` | `status` (pending, full, abstract-only, failed), `text_source`, `text_hash`, and the version and input of every stage |
| `human_reviewed` | `true` freezes the machine-owned fields |

The body has Summary, What's new here, Method, Limitations (as stated by the
authors), Conclusions, Claims, Concepts, Challenges, Related work, and
`## Notes`. Limitations is either a statement with its location in the paper
or exactly "Not stated by the authors."

### Concepts and challenges

A concept record has `## What it is`, a synthesized `## State of the
concept` (established, contested, recent shifts), the challenges scoped to
it, an evidence table of its papers, and `## Discussion`. A challenge has a
`## Statement`, a `## Status narrative`, a timeline of every paper's stance,
and `## Discussion`.

A challenge's status is `open` (no paper addresses it) or `active` (one
does), computed from the papers. `addressed`, `contested`, and `retired`
are set only by approving a proposal; the synthesis stage drafts those
proposals when a narrative suggests one.

## The pipeline

`acadus-kb sync` runs the stages in order. Each stage stages its writes in
memory, the validation gate checks the overlay, and only then do files move
into place, so an interrupted or rejected run leaves the committed files as
they were. A writer lock (`.acadus-kb/lock`) keeps two writers apart.

| Stage | What it does | Model |
|---|---|---|
| intake | Candidates from `inbox/`, `add` arguments, and Zotero. Enriches ids from Crossref, arXiv, OpenAlex, and Semantic Scholar. Merges a candidate into an existing paper on the same DOI, arXiv, OpenAlex, S2, or Zotero id, the same file hash, or the same title, first author, and year; files a dedupe proposal for a likely duplicate | none |
| acquire | The text ladder: local PDF (pymupdf4llm, headings and page map kept), pasted text, Zotero's full-text cache, arXiv, Unpaywall, a PDF URL, a publisher proxy, and finally the abstract. Every rung tried is logged | none |
| card | One call per paper. The card's quotes are checked against the cached text (fuzzy ratio 0.90 after normalization); items that fail are dropped and logged, and a card with more than 40 percent failures is retried once with the rejection list | card |
| resolve | Matches candidate labels to the registry, queues the rest in `pending.json`, promotes what qualifies (below), and back-fills links on the supporting papers | light |
| link | Reference lists from OpenAlex (Semantic Scholar as a fallback), typed mentions resolved to papers in the knowledge base, and claim pairs for contradicts, replicates, and extends edges | light, per pair |
| delta | For papers added after the knowledge base had `delta.min_existing` carded papers: compares the new paper with its nearest neighbours | synth |
| synthesize | Rewrites a concept's state when its paper count crosses a step or a new contradiction touches it, and a challenge's narrative when an addressing paper arrives | synth |
| index | Updates the SQLite index incrementally | none |

Every model-backed stage is keyed on a hash of its input and a version over
its prompt file, its schema, and the code that builds the prompt. The model
id is not in the version: changing `provider.model_card` leaves cards
current, and each stage record stores the `model` that produced it, so
`sync --plan` can report `cards_older_model` and `acadus-kb recard` can redo
them on purpose. Versions written by earlier releases, which hashed the
model id, are still recognized as current for the model that made them.
A second sync with nothing new makes no calls. Editing `prompts/card.md`
marks every card stale; `sync --stale-limit 20` spreads the re-extraction
over several runs.

Every synthesis may cite only ids from its fact pack, and code drops any
other id it returns.

### Promotion

A pending concept promotes when papers with at least `promotion.min_papers`
distinct texts (default 2) name it, it has a definition, and it has a
parent. A parent that matches nothing in the registry promotes with it as a
root concept, so an empty knowledge base can grow a hierarchy.

A pending challenge promotes when enough papers name it, it has a statement,
one of the concepts it is about is in the registry, and at least one paper
states it as a problem: it raises, evidences, or reframes it
(`promotion.challenge_stances`). A challenge that only addressing papers
support is filed as a `promote-challenge` proposal, so you decide whether
it is an open problem or a shared goal.

A card gives a definition and parents when it thinks a concept is new to the
field, so a well-known term (CodeBLEU, cyclomatic complexity) can gather any
number of papers and never promote. The completion step closes that gap: one
light call per 50 such candidates drafts the missing definition and parents,
or statement and scope, from the papers' own quotes and the nearest registry
entries. It runs inside every sync (`promotion.complete`) and on demand with
`acadus-kb promote`. A candidate the model declines is offered again only
after it gains papers.

### Aliases

Labels match the registry exactly (after normalization) or by difflib ratio.
A score at or above `resolve.fuzzy_accept` (0.92) becomes an alias
automatically; a lower near miss is noted on the pending entry. Once per
sync, a light call reviews the candidates that entered or grew in pending
against their nearest registry entries and files `add-alias` proposals for
the ones it thinks name an existing concept.

## Proposals and human edits

The pipeline never makes a structural judgment call on its own. These are
proposals in `proposals/open/`, each with a rationale, evidence quotes, and
a patch:

| Kind | Filed by | Approving it |
|---|---|---|
| `add-alias` | resolve | adds the label as an alias and links its papers |
| `merge-concepts`, `merge-challenges` | hygiene | folds one into the other, leaves a redirect stub |
| `split-concept` | hygiene | creates child concepts and moves papers to them |
| `reparent` | hygiene | changes a concept's parents |
| `retire-pending` | hygiene | drops a stale single-paper candidate |
| `challenge-status` | synthesize | sets addressed, contested, or retired |
| `dedupe-papers` | intake, acquire, heal, `dedupe` | merges two paper records |
| `promote-challenge` | resolve | promotes a challenge only addressing papers support |

`acadus-kb proposals approve <id>` applies the patch through the same writers
the pipeline uses. A rejected proposal is never filed again from the same
evidence.

What you own:

- `## Notes` on papers and `## Discussion` on concepts and challenges, byte
  for byte. So is `## What it is` once written, and every brief once
  generated.
- The `reading` block, through `mark`.
- `human_reviewed: true` on any record freezes its machine-owned fields; the
  validator compares it with its committed version and fails the run on any
  change outside `reading`.
- `registry/*.json`: a concept's label, aliases, parents, and related
  concepts live there, and its file mirrors them. Edit the registry, not the
  frontmatter.

## The validation gate

Before any staged write lands, the validator checks: every record against
its JSON schema; every link target exists; claim ids belong to their paper
and claim links point at live claims; rendered sections match a fresh render
from frontmatter; GENERATED blocks in concept and challenge files are intact;
every quote of a changed paper is in its cached text; limitations are the
sentinel or a sourced statement; and `human_reviewed` records are unchanged.
A failure leaves the staged files under `.acadus-kb/staging/` and counts
toward `validate.max_attempts`; `acadus-kb validate` resets the count when
it passes.

## The index

`.acadus-kb/index.sqlite` is a function of the files. Tables: `nodes`,
`edges`, `claims`, `authors`, `paper_authors`, `venues`, `external_refs`,
`chunks` (full text cut at headings), and the FTS5 tables `nodes_fts` and
`chunks_fts`. Every read command brings it up to date first; with nothing
changed that check reads file metadata only. [queries.md](queries.md) has
the schema and SQL recipes.

There are no embeddings. Search is lexical with registry aliases expanded;
for semantic search over the PDFs, attach zotero-mcp next to the acadus-kb
MCP server.

## Costs

The card is the expensive call: about $0.25 per paper with Sonnet 5 at
medium effort when measured for v1 (the defaults are now Sonnet 5.5 at high
effort; `sync --plan` shows the current estimate), more for long papers (the input is capped at
`card.max_input_tokens`, 60,000 by default, by keeping whole sections). The
light calls (adjudication, completion, claim pairing) cost a few cents per
sync. `sync --plan` estimates a run, calibrated against what earlier runs
reported, and `--budget-usd` caps one.
