---
title: acadus-kb architecture
order: 560
description: The design of acadus-kb covering files on disk, records, the pipeline, proposals, the index, extensions, and costs.
section: Literature
---

acadus-kb is a pipeline of deterministic Python stages around a few model
calls, writing plain files that a validation gate checks before they land.
This page describes what is stored, how each stage works, which parts a
human owns, and how personal, shared, and hosted knowledge bases fit
together ([Teams and organizations](#teams-and-organizations-how-the-pieces-fit)).

## Teams and organizations: how the pieces fit

A single knowledge base is a folder, and everything above and below this
section describes that folder. Sharing adds four things around it, and none of
them changes the folder format: an org server that hosts folders, upstream
mirrors that a folder reads next to its own records, a paper cache that lets a
card be paid for once, and a path for sending records back. A knowledge base
with no upstream, no cache backend, and no server works as it did before any
of this existed.

```
 your machine                                        the org server (acadus-kb serve server)
 ------------                                        ----------------------------------------
 my-kb/  (kb.kind = personal)                        control-plane database (SQLite or Postgres)
   papers/ concepts/ registry/ ...                     users, groups, grants, tokens, sessions
   registry/mappings/<upstream>.json                   per-person overlays (reading, notes, focus)
   overlay/reading.json, notes/<layer>/                jobs, asks, contributions waiting to be filed
   .acadus-kb/upstreams/hall/   (mirror)  <-- pull --   paper cache, ledger, audit log
   .acadus-kb/upstreams/lab/   (mirror)              hosted KB folders (each a git repository)
                                                       kbs/hall/   kbs/research-commons/   kbs/u-alice/
 paper cache (folder)  --- lookup / publish --->        web UI, JSON API, MCP at /kb/<slug>/...
 paper cache (server)  --- lookup / publish --->        job worker: sync, heal, promote, recard
 contribute paper|concept  --- POST ---------->        proposals for maintainers, then git export
```

**The hybrid server.** A hosted knowledge base is an ordinary acadus-kb folder
and git repository under the server's data directory (`kbs/<slug>/`). The
pipeline, the validator, the renderer, and the SQLite index run on it
unchanged, as subprocesses (jobs) or in the server process (reads and small
writes). Everything that spans knowledge bases or belongs to a person lives in
a control-plane database instead: users, groups with parents, memberships,
grants, personal access tokens, browser sessions, each person's overlay rows
for each KB, jobs, Ask history, the paper cache and the ledger, contributions
waiting to be filed, and the audit log. SQLAlchemy Core talks to SQLite or
Postgres, and numbered migrations run at every start (`server/db.py`). The
folders can be copied, cloned, and pushed to a git remote without the
database; the database holds nothing a record needs. See
[The org server](server.md).

**Layers and mirrors.** A knowledge base lists `[[upstreams]]`. `acadus-kb
pull` unpacks each upstream's snapshot (a tarball of its committed records,
vocabulary, and config, never `overlay/`, `.acadus-kb/`, or `.env`) into
`.acadus-kb/upstreams/<name>/`, which is a knowledge base of its own with its
own index. A read names a layer: `local`, an upstream's name, a comma list, or
`all`. `layered.py` runs the ordinary query on each selected layer and merges,
so a paper that two layers hold under the same DOI, arXiv id, OpenAlex id, or
Semantic Scholar id appears once, with `also_in`. The `sql` tool attaches each
mirror as `up_<name>`. On the server, an upstream that is another hosted KB is
read in place, with the acting person's role there, and needs no mirror. See
[Subscriptions](federation.md).

**Personal state, per kind.** Reading status, priority, personal notes, and
focus concepts belong to a person. Where they live depends on the kind of
knowledge base and on whose record they describe:

| | The knowledge base's own records | An upstream's records |
|---|---|---|
| Personal knowledge base on your machine | The `reading` block and `## Notes` in the record files, `[focus] concepts` in `acadus-kb.toml` | `overlay/reading.json` and `overlay/notes/<layer>/<id>.md`, committed with the knowledge base |
| Shared knowledge base on your machine | The owner's rows in `overlay/personal.sqlite` (git-ignored); `## Notes` is the team's | The same SQLite file, keyed `<layer>/<paper id>` |
| Hosted knowledge base on the org server | Rows in the control-plane database, one per person and record; `## Notes` is the team's | The same table, keyed `<layer>/<paper id>` |
| A hosted personal knowledge base | The owner's reading block and notes in the files, as on a laptop; it accepts one grant, its owner's | The database rows |

Every reader and writer goes through the `PersonalState` interface in
`personal.py` ([Personal state and knowledge base kinds](#personal-state-and-knowledge-base-kinds)).

**The paper cache.** A cache record is keyed by the hash of a paper's text and
the model-free card version, and holds the card, its producer and cost, the
paper's metadata, and a MinHash fingerprint of the text, never the text. The
`folder` backend is a directory that several knowledge bases on one machine
share; the `server` backend reads and publishes through the org server's
`/api/cache/...` with a personal access token. A hosted knowledge base uses the
server's cache in process, with no setting. An exact hit costs no model call; a
near hit (another arXiv version, a preprint and its journal version) becomes a
`reuse-card` proposal, or is reused when `cache.near_hit = "verify"` and its
quotes survive. The ledger records who paid for each card and what each reuse
saved. See [Paper cache](paper-cache.md).

**Mappings.** Each knowledge base keeps its own registry. The relations between
your entries and an upstream's are rows in `registry/mappings/<upstream>.json`
with SKOS predicates and SSSOM fields, suggested by label match and by a light
model call, approved as `map-concept` proposals, and kept current after each
pull (`remap` proposals for a deleted target). See [Vocabulary](vocabulary.md).

**Contributions.** `acadus-kb contribute paper|concept|challenge --to UPSTREAM`
builds a payload from a record with the personal state removed and sends it
over HTTP to the upstream's server, or files it into an upstream folder. It
arrives as a `contribute-paper` or `contribute-concept` proposal that
maintainers approve or reject through the usual appliers; an accepted concept
is mapped back to the contributor's entry on their next pull. See
[Teams](teams.md#contributing-and-reviewing-in-detail).

| Page | What it covers |
|---|---|
| [The org server](server.md) | The control plane, sign-in, roles, tokens, the admin CLI and API, jobs, git export, snapshots, backup |
| [Teams](teams.md) | The organization model in plain terms, contributing and reviewing, an example organization |
| [Subscriptions](federation.md) | Upstreams, pull, layers, your state on their papers, `copy` |
| [Paper cache](paper-cache.md) | Records, exact and near hits, plans, the ledger |
| [Vocabulary](vocabulary.md) | Mappings, suggestions, review, SSSOM export |
| [Deployment](deployment.md) | Docker Compose, Kubernetes, backups |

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
│   ├── mappings/<upstream>.json  how your concepts and challenges map to an upstream's (SKOS predicates, SSSOM fields)
│   └── sources.json         the Zotero watermark
├── proposals/open/          judgment calls waiting for you
├── proposals/resolved/      decided proposals, with the decision and what it applied
├── briefs/<date>.md         dated summaries of what moved
├── ideas/<id>.md            one record per idea (the ideation extension's records, only when it is enabled)
├── sessions/<id>.md         one record per conversation or published meeting transcript (ideation)
├── results/<id>.md          one record per result: what runs showed about an idea version (ideation)
├── transcripts/<id>/        unpublished meeting transcripts: private, git-ignored, never indexed (ideation)
├── prompts/, schema/        the literal model instructions and output schemas (an extension's are in prompts/<name>/ and schema/<name>/)
├── inbox/                   drop PDFs and .bib files here
├── overlay/                 state on records you do not own
│   ├── personal.sqlite      shared knowledge base: per-person state (git-ignored)
│   ├── reading.json         personal knowledge base: your reading state on an upstream's papers
│   └── notes/<layer>/       personal knowledge base: your notes on them (both committed)
└── .acadus-kb/              derived state, never committed
    ├── index.sqlite         the query index
    ├── upstreams/<name>/    the mirror of each upstream (a knowledge base, with its own index)
    ├── upstreams/<name>.json   the ETag, time, and HEAD of its last pull
    ├── mappings/<upstream>.asked.json   what `mappings suggest` already asked the model about
    ├── contributions.json   what you contributed to each upstream, and its last known status
    ├── exports/             SSSOM files written by `mappings export`
    ├── cache/text/          acquired full text, by hash
    ├── cache/pdf/           PDFs from inbox/, by SHA-256
    ├── cache/meta/          per-paper extras: pasted text, PDF URLs, acquire logs
    ├── cache/lookups/       answers of the metadata services, kept 30 days (1 day for an unknown id)
    ├── cache/refs/          reference lists from OpenAlex and Semantic Scholar
    ├── cache/provider-capabilities.json   the structured-output mode and token limit that worked per endpoint and model
    ├── staging/             files of a run the validation gate rejected
    ├── ideation/            ideation's derived state: locks/, pending/ (paid replies not yet stored), turns/ (what each turn dropped)
    ├── lock                 the writer lock
    └── runs/                one JSON log per run: calls, costs, rejected quotes
```

Everything outside `.acadus-kb/` is the knowledge base proper and lives in
git, except a shared knowledge base's `overlay/`, which stays out of git (see
[Personal state](#personal-state-and-knowledge-base-kinds)). A personal
knowledge base commits its `overlay/`, which holds only the state you keep on an
upstream's records (see [Subscriptions](#subscriptions)).
Everything inside `.acadus-kb/` can be rebuilt: `acadus-kb reindex` rebuilds the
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
| `reading` | `status` (unread, skimmed, reading, read), `added_at`, `read_at`, `priority`: the one block you write, with `acadus-kb mark`. Absent in a shared knowledge base |
| `added_at` | The date the paper entered a shared knowledge base, which has no `reading` block to hold it. Absent in a personal one |
| `contributed_by`, `contributed_at` | Who contributed the paper (an email) and when the contribution was filed, on a record that arrived by contribution ([teams.md](teams.md#contributing-and-reviewing-in-detail)). Concept and challenge records carry the same two fields |
| `claims` | up to 8, each `{id, kind, text, strength, evidence, location}`; ids are stable across re-extraction (`<paper>#c3`) |
| `concepts` | links `{slug, relation, evidence, location}`; relation is introduces, evaluates, applies, critiques, assumes, or surveys |
| `challenges` | links `{slug, stance, evidence, location}`; stance is raises, addresses, partially-addresses, reframes, or evidences |
| `related_work`, `mentions` | typed links to other papers: builds-on, contradicts, replicates, extends, compares-against |
| `claim_links` | claim to claim: supports, contradicts, refines |
| `cites` | papers in this knowledge base that this paper cites |
| `delta` | "What's new here": how the paper's method and results compare with its nearest neighbours |
| `extraction` | `status` (pending, full, abstract-only, failed), `text_source`, `text_hash`, and the version and input of every stage. `text_source: contributed` marks a card that rests on a contributor's text this knowledge base has not fetched yet; its stage record has `reused.trusted_quotes: true` |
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
| intake | Candidates from `inbox/`, `add` arguments, and Zotero. Enriches ids from Crossref, arXiv, OpenAlex, and Semantic Scholar. For a PDF with a DOI or arXiv id, the online title, authors, and year replace the PDF's own when that title is on its first page; otherwise the paper's first card replaces them. Merges a candidate into an existing paper on the same DOI, arXiv, OpenAlex, S2, or Zotero id, the same file hash, or the same title, first author, and year; files a dedupe proposal for a likely duplicate | none |
| acquire | The text ladder: local PDF (pymupdf4llm, headings and page map kept), pasted text, Zotero's full-text cache, arXiv, Unpaywall, a PDF URL, a publisher proxy, and finally the abstract. Every rung tried is logged | none |
| card | One call per paper. The card's quotes are checked against the cached text (fuzzy ratio 0.90 after normalization); items that fail are dropped and logged, and a card with more than 40 percent failures is retried once with the rejection list. With a [paper cache](paper-cache.md) configured, the stage first looks for the card there: an exact hit is reused with no call, a near hit (another version of the same work) is reused under `cache.near_hit = "verify"` when its quotes are still in the text and otherwise becomes a `reuse-card` proposal, and the paper waits for your decision. A paper whose text changed gets the same quote check on its own card before it is called stale. Cards the stage pays for are published to the cache after the commit that stores them | card |
| resolve | Matches candidate labels to the registry, queues the rest in `pending.json`, promotes what qualifies (below), and back-fills links on the supporting papers. Two light calls belong to it: the alias review (`adjudicate`, once per sync) and the completion of candidates at the threshold (`complete`, `promotion.complete`; see Promotion and Aliases below) | light |
| link | Reference lists from OpenAlex (Semantic Scholar as a fallback), typed mentions resolved to papers in the knowledge base, and claim pairs for contradicts, replicates, and extends edges | light, per pair |
| delta | For papers added after the knowledge base had `delta.min_existing` carded papers: compares the new paper with its nearest neighbours | synth |
| synthesize | Rewrites a concept's state when its paper count crosses a step or a new contradiction touches it, and a challenge's narrative when an addressing paper arrives | synth |
| index | Updates the SQLite index incrementally | none |
| map | Not part of a sync: runs on `acadus-kb mappings suggest` and after a `pull` that fetched something ([vocabulary.md](vocabulary.md)). Lexical matches between your registry and an upstream's become `exactMatch` rows with no call. One call per batch of up to 30 entries, each with its nearest eight upstream entries and the papers both link to, proposes a SKOS predicate or none, and each proposal waits for approval | light |
| hygiene | Not part of a sync: runs on `acadus-kb hygiene`. Deterministic checks for near-duplicate labels, concepts that always co-occur, oversized concepts, and stale candidates, then light calls (pair review and split design) unless `--no-model`. Files `merge-concepts`, `merge-challenges`, `reparent`, `split-concept`, and `retire-pending` proposals | light |
| brief | Not part of a sync: runs on `acadus-kb brief`. Writes `briefs/<date>.md` on what moved since a date | synth |
| reuse | Part of the card stage, with no call of its own: looks up a cached card, scores near hits, and keeps a paper's own card when its text changed. `copy` runs it with the upstream's mirror as the cache, and `recard` skips it, so a re-card is always a fresh call | none |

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
| `map-concept` | `mappings suggest` | writes a mapping from one of your concepts or challenges to an upstream's entry (a SKOS predicate, a confidence, the shared papers as evidence) as a manual curation by the approver |
| `remap` | `mappings reconcile`, after a pull | an upstream deleted a mapping's target. Approve with a new target or with a drop; rejecting keeps the mapping as it is |
| `reuse-card` | card | reuses a cached card for a near-hit text, or keeps a paper's own card after its text changed; quotes that are not in the text are dropped. Rejecting leaves the paper stale, so the next sync cards it with a model |
| `contribute-paper` | `acadus-kb contribute paper` (another person's knowledge base) | adds the paper through intake (a paper already here gets the ids it lacks and the shared team notes, never a second record), with the contributor's card when it was made with this knowledge base's card prompt: checked against the contributed PDF's text, or with its quotes taken as sent and marked `text_source: contributed`. Otherwise the next sync cards it. The record gets `contributed_by` and `contributed_at` |
| `contribute-concept` | `acadus-kb contribute concept` or `contribute challenge` | adds the concept or challenge to the registry with the contributor's definition, under the parents (or scope concepts) that exist here, or the one the approver picks (`--target`); the contributor's next pull maps their entry to it |

An agent can file any kind but the two contribution kinds through the MCP
`propose` tool. `reuse-card` is also filed when `card.on_text_change = "ask"`
and a paper's text changes. A proposal's id is `<date>-<kind>-<hash of its
patch>`, so the same call never files twice.

`acadus-kb proposals approve <id>` applies the patch through the same writers
the pipeline uses. A rejected proposal is never filed again from the same
evidence. The two contribution kinds are filed only by the contribution path
(`contributions.py`), which checks and strips the payload; the MCP `propose`
tool refuses them, and approving checks the patch again.

What you own:

- `## Notes` on papers (the team's, in a shared knowledge base) and
  `## Discussion` on concepts and challenges, byte for byte. So is `## What it is` once written, and every brief once
  generated.
- The `reading` block, through `mark` (in a shared knowledge base, each person's own, in the overlay).
- `human_reviewed: true` on any record freezes its machine-owned fields; the
  validator compares it with its committed version and fails the run on any
  change outside `reading`.
- `registry/*.json`: a concept's label, aliases, parents, and related
  concepts live there, and its file mirrors them. Edit the registry, not the
  frontmatter.

## Personal state and knowledge base kinds

Three things belong to a person: the `reading` block (status, `added_at`,
`read_at`, priority), personal notes, and `focus.concepts`. `kb.kind` in
`acadus-kb.toml` decides where they live.

| `kb.kind` | Where personal state lives | Notes |
|---|---|---|
| `personal` (default; every existing knowledge base) | The record files and the config, as always: the `reading` block in each paper's frontmatter, `## Notes` in its body, `[focus] concepts` in `acadus-kb.toml` | `## Notes` is yours |
| `shared` | A per-user overlay, never the record files, the config, or the index. Locally it is the SQLite file `overlay/personal.sqlite`, one row per (user, record), listed in `.gitignore`. A server keeps the overlay in its database | `## Notes` is the team's: every reader sees it and a maintainer edits it. A person's own notes are kept in their overlay |

Every reader and writer of personal state goes through one interface in
`personal.py`: `for_kb(kb, user)` returns a `FilePersonalState` for a personal
knowledge base and an `OverlayPersonalState` for a shared one. Both offer
`mark`, `get_reading`, `set_reading`, `list_reading`, `get_notes`,
`set_notes`, `list_notes`, `focus_concepts`, and `set_focus_concepts`, and
`reading_for(frontmatter)` gives the block a person sees for a paper. The
`user` is an email string (or an object with `.email`) passed explicitly
down each call path: `acadus-kb mark|get|queue|add|sync|serve --user EMAIL`
(default `ACADUS_USER`), `build_server(kb, user=...)` for MCP, and
`build_app(kb, token, user=...)` for the web UI, where `user` may also be a
function of the request. A personal knowledge base ignores it, and its
output is byte-identical to what it was before kinds existed.

In a shared knowledge base:

- A paper record has no `reading` block, and the index stores no reading
  status (`nodes.status` is empty for papers), so the MCP `sql` tool, search,
  `graph`, the `kb://` resources, and an exported snapshot carry nobody's
  reading state or personal notes. The overlay is outside the folders those
  paths read.
- The validator rejects any record with a `reading` block.
- A paper without an overlay row reads as `unread` for everyone. Two people
  who mark the same paper differently each see their own status in `get`,
  `queue`, the papers list, the overview counts, and the MCP tools, and each
  person's read papers drive their own queue weights (`w_cited_by_read`,
  `w_typed_mention_by_read`) and their own `priority` and focus concepts.
- `mark` needs a user and fails with a message that says so when it has none.
  Reads without a user see every paper as unread.
- `added_at` is a top-level frontmatter field that holds the date the paper
  entered the knowledge base; timelines, briefs, "recently added" lists, and
  the papers list sort by it.
- A brief has no reading queue section, since it is one file for the whole
  team.
- Intake creates records without a `reading` block. A reading status that a
  source supplied (a `.bib` `readstatus` field, `add --status`) goes to the
  overlay of the user running `add` or `sync`; with no user it is dropped,
  and the run reports `reading_status_dropped`.
- When two papers merge (a `dedupe-papers` proposal, or the same text found
  twice), each user's rows for them are merged too: the further-along status
  wins, the earlier `added_at`, and both notes are kept. A renamed paper
  keeps everyone's rows. These changes are applied only after the merge
  passes the validation gate.

`acadus-kb kind set shared --owner EMAIL` converts a personal knowledge base.
It moves every paper's `reading` block and `## Notes` into the overlay of the
owner, moves `[focus] concepts` with them, writes `added_at` in place of the
block, sets `kb.kind`, adds `overlay/` to `.gitignore` (and untracks the folder
if git tracked it), rebuilds the index, and commits the result.
`--keep-notes-as-team-notes` leaves each `## Notes` in the record instead. An enabled extension's `on_convert` hook moves its own records' notes the same way (ideation moves the `## Notes` of sessions, ideas, and results, and `kind set personal` restores them byte for byte), and a conversion first checks that `acadus-kb.toml` can be edited in place, so a config it cannot edit stops the run with nothing changed. `notes_restored` counts the papers' notes only.
`acadus-kb kind set personal --from-user EMAIL` reverses it from one user's
overlay. The conversion edits record text in place, so a paper that went
shared and came back has exactly its original bytes, `human_reviewed` records
included, and a record that cannot be restored byte for byte stops the run
before anything is written. Both directions refuse to run on a dirty git
working tree. The state you keep on an upstream's papers (see
[Subscriptions](#subscriptions)) moves with it: the files of a personal
knowledge base become the owner's rows in the SQLite overlay, and the rows become
files again on the way back. Rows of other users stay in `overlay/personal.sqlite` after a
conversion back (the result lists them), and then `overlay/` stays in
`.gitignore` so a personal knowledge base never commits them; with no other
rows the file and the ignore line are removed.

`overlay/` holds private state, so a shared knowledge base keeps it out of
git. A sync's commit leaves it out (a personal knowledge base's commit
includes `overlay/`, which a personal KB uses only for state on records it
does not own), `init --kind shared` writes the ignore line, and `validate`
fails when git tracks any file under `overlay/` in a shared knowledge base.
Anything else that copies a shared knowledge base (a tarball, a push) must
skip `overlay/` too.

`personal.strip_personal(text, keep_team_notes=False)` returns a paper
record's text without the `reading` block, `added_at`, and the notes (kept
only when asked, for a shared record's team notes), for contributions to
another knowledge base. `strip_personal_frontmatter` does the same for a
parsed frontmatter dict.

The overlay's storage is an `OverlayBackend` (`personal.py`): reading blocks
and notes by (user, node id), focus concepts by user, and two maintenance
calls that act on every user of the knowledge base, `merge_papers` and
`rename_paper`. `SqliteOverlayBackend` is the local one; a server sets
`kb.personal_backend` to an implementation over its own database.

## Subscriptions

A knowledge base can subscribe to others (`[[upstreams]]`, see
[federation.md](federation.md)). `upstreams.py` pulls an upstream's snapshot
(a tarball of its committed content, or `git archive HEAD` of a local folder)
into `.acadus-kb/upstreams/<name>/`: only the records, the registry, resolved
proposals, and the config are unpacked, every path is checked, sizes are
capped, and a personal upstream's reading blocks and notes are removed. The
mirror is a knowledge base of its own with its own index, swapped in with a
rename so a failed pull leaves the old one. `layered.py` is the read side: it
answers `search`, `get`, `neighbors`, `path`, `challenges`, `contradictions`,
`timeline`, `queue`, and `sql` over a selection of layers (`local`, upstream
names, `all`), by calling the ordinary functions on each layer's KB and merging.
Without upstreams it calls them once, unchanged. Two records are one work when
they share a normalized DOI, arXiv id, OpenAlex id, or Semantic Scholar id.

A person's state on an upstream's records goes through `layered.UpstreamState`
into an `OverlayBackend`, keyed `<layer>/<paper id>`: the SQLite overlay for a
shared KB, a server's backend when `kb.personal_backend` is set, and for a
personal KB `FileOverlayBackend` (`fileoverlay.py`), which keeps
`overlay/reading.json` (sorted keys) and `overlay/notes/<layer>/<id>.md` so
they commit with the records. `mirrorcards.py` presents one mirror paper to the
card stage as a read-only paper cache backend, which is how `copy` reuses its
card. A server that hosts an upstream sets `kb.upstream_resolver` and no mirror
is needed.

### Contributions

`contribute.py` is the sending side: it builds a payload from a paper record
after `personal.strip_personal` (a fixed list of metadata fields and the card,
rebuilt from the record with `mirrorcards.card_from_record`), or from a
registry entry, and sends it to an upstream's server or files it into an
upstream folder. `contributions.py` is the receiving side, the same on a
server and in a folder: `sanitize` refuses personal state, unknown fields,
bad ids, and oversized content, `file_contribution` files the proposal, and
the two appliers approve it through intake, the card writer, the vocabulary,
and the validation gate. The server keeps a `contributions` table for the
queue and each contributor's status (`server/contrib.py`). Who sent what is
in `.acadus-kb/contributions.json` on the sending side, and an accepted
concept is mapped there after the next pull with `mappings.write_rows`.

### Vocabulary mappings

`mappings.py` keeps one JSON array per upstream in
`registry/mappings/<upstream>.json`, with the field names of SSSOM
(`subject_id`, `predicate_id`, `object_id`, `object_label`, `confidence`,
`mapping_justification`, `author_id`, `mapping_date`) and `subject_type`
(`concept` or `challenge`). Writers go through the Store and the validation
gate like every other record, and `schema/mapping.schema.json` describes the
file. A lexical match is written directly; a model suggestion is a `map-concept`
proposal whose approval writes the row as `semapv:ManualMappingCuration` by the
approver; a pull is followed by `reconcile`, which follows redirect stubs and
files `remap` proposals. `layered.py` uses the rows to widen a search of an
upstream with the terms of the entries mapped to it, to list a concept's
`mappings` in `get`, and to let `neighbors` and `path` step between layers.
See [vocabulary.md](vocabulary.md).

## The paper cache

A cache record is keyed by the hash of a paper's text and the model-free card
stage version, and holds the card (after the evidence check, before
vocabulary resolution), the model, producer, and cost, the paper's metadata,
and a MinHash fingerprint of the text; never the text. `papercache.py` has the
record format, the near-hit description, and the `folder` backend; a backend
implements `lookup_exact(text_hash, card_version)`, `candidates(card_version,
work_ids, fingerprint, title, authors, year, jaccard_min, limit)`,
`publish(record)`, and `stats()`. `reuse.py` is the card stage's side:
`prepass` finds the papers that need no model call, `retain_card` keeps a
paper's own card for a changed text, and `apply_reuse_card` is the proposal's
applier. Everything that decides what to do with a hit (relation, quote
survival, policy) runs in the knowledge base that asks. See
[paper-cache.md](paper-cache.md).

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

## Tools and Ask

The read and write operations an agent can call are defined once in
`tools.py`: each tool has a name, a description, a JSON input schema derived
from its handler's signature, the handler `(kb, ctx, **args)`, a `writes`
flag, and a minimum role. `ctx` carries the acting user. The MCP server
(`mcp_server.py`) registers its tools from that registry, and so does the Ask
harness (`agent.py`), a loop over a provider's `chat()` that runs the tools in
process. `ask.py` chooses between the harness and `claude -p` and is shared by
the web page and `acadus-kb ask`. See [web-ui.md](web-ui.md#ask) and
[mcp.md](mcp.md).

## Extensions

An extension is an optional part of a knowledge base that lives outside the
core: one `Extension` object (`extensions.py`) that names its record
folders, schemas, validator checks, index tables, tools, proposal kinds, CLI
command, sync hooks, and model stages. A separately installed Python package
offers one through the entry point group `acadus_kb.extensions`; a knowledge
base turns it on with `[extensions] enabled = ["name"]`. Every core seam reads
the same object and only for an enabled extension: the tool list of the MCP
server and of Ask (`tools.for_kb`), the proposal kinds, appliers, and the
`kind` enum of the proposal schema, the validator, the folders a run commits
(`team.owned_paths`) and the MCP resources, `get` on an id of the extension's
kind, and the index.

An extension may create tables named `<name>_...` in the index and write rows
into `nodes`, `edges`, and `nodes_fts` with the node kinds it declares, so
`search`, `neighbors`, and `path` reach its records unchanged. It records its
own schema version in `meta` as `ext:<name>:schema_version`; a change rebuilds
that extension's rows and nothing else. Its edges carry `source_paper` set to
`<name>:<record id>`. Disabling an extension removes its rows and tables;
its record folders stay on disk. An `after_index` hook runs after an index
update that changed something, and an `after_sync` hook runs at the end of a
sync and reports under `extensions.<name>` in the summary.

An extension also declares its part of the web UI and the org server. Its JSON
routes (`web_routes`, `WebRoute`s with paths relative to `/api/x/<name>` and a
`role` each) are mounted by `serve web` for the extensions the KB enables when it starts, and
under `/kb/<slug>/api/x/<name>/` on the org server for every installed
extension, where a KB that does not enable it answers 404 after the role
check. Its files (`web_assets_package`) are served at `/x/<name>/<file>`, and
the page loads its `web_scripts`, which register views and rail entries
through `AcadusExt.register` ([web-ui.md](web-ui.md#extension-views)). On the
server it can add tables named `x_<name>_...` (`server_tables`) with its own
numbered `migrations`, recorded in `ext_migrations` and included in backups
([server.md](server.md#extension-migrations)), and job kinds `<name>.<kind>`
that run `acadus-kb <name> ...`. `on_enable(kb)`, if given, runs once when `extensions enable` turns the extension on, after the config edit and the copy of its assets, and returns a dict to report under `on_enable` (ideation uses it to give the knowledge base an id). `evidence_kinds` maps a kind of proposal evidence the extension owns to a check `(kb, store, item) -> error or None`; the validator looks up evidence without a kind (or `paper`) as a paper, hands a registered kind to its extension, and refuses any other. `contribution_kinds` maps a name to a `ContributionKind` (`build`, `sanitize`, `file`, `kind`, `item`, `title`, and optional `followup` and `may(kb, actor, role, ref)`, the extension's own permission, which every sending path of the core asks before it builds anything but a plan) that adds a kind of contribution to the core's path: the extension's `contribute` command calls `contribute.contribute_extension`, the receiving side runs `contributions.sanitize` (personal state and size caps first, then the extension's own check, and only when the receiving KB enables it), and the extension files its own proposal kind, which only that path files. After a pull, `followup` runs for each contribution the upstream approved. `private_dirs` names record folders that are
never MCP resources, never indexed, never committed (`.gitignore`d, left out of conversions' and imports' commits by name so they never depend on that file, and `validate` fails if git tracks them), and never in a snapshot. `server_routes`, routes outside
a KB, is declared and not used yet.

A knowledge base that enables nothing is unchanged: no extra file, index row,
tool, proposal kind, or check, and no `meta` row. A broken extension (an
import error, a name clash, a bad declaration) is listed by `doctor` and
`acadus-kb extensions` and is otherwise skipped. One that fails while
serving (an index hook, a validator, a sync hook, a getter) is reported
for that knowledge base and never blocks reading or writing core records:
its index work is rolled back alone, and its validator runs only when a
change touches its own folders or proposal kinds.

The first extension is [ideation](ideation.md), which ships in this
distribution and registers through the same entry point group an outside
package would use. It adds one record type, `ideas/<id>.md` (a question, idea,
hypothesis, assumption, or decision with versions, a status, typed links, and
quote-checked grounding on claims, papers, concepts, and challenges of this
knowledge base or an upstream), index nodes of kind `idea` with edges for
accepted local grounding. It also owns `sessions/` and `results/`, which are
indexed (node kinds `session` and `result`), and the private `transcripts/`,
which is not. Its own index tables are `ideation_ideas`, `ideation_versions`,
`ideation_grounding`, `ideation_sessions`, and `ideation_results`, and it gives
the knowledge base an id that results and contributions link to. It registers fourteen tools (five readers, of which Ask
may call four, and nine for contributors, three of them paid), five proposal
kinds, five model stages (`ideation.converse`, `ideation.extract`,
`ideation.recheck`, `ideation.redact`, and `ideation.recap`), twenty `[ideation]`
settings, thirty-five web routes, and the `acadus-kb ideation` command. It also
adds a contribution kind (`idea`), an `after_sync` hook for the re-check, an
`on_convert` hook for `kind set`, and a `strip_personal` hook for mirrors of a personal
knowledge base. [Ideation](ideation.md) has the details.

## Costs

The card is the expensive call: about $0.25 per paper with Sonnet 5 at
medium effort when measured for v1 (the defaults are now Sonnet 5.5 at high
effort; `sync --plan` shows the current estimate), more for long papers (the input is capped at
`card.max_input_tokens`, 60,000 by default, by keeping whole sections). The
light calls (adjudication, completion, claim pairing) cost a few cents per
sync. `sync --plan` estimates a run, calibrated against what earlier runs
reported, and `--budget-usd` caps one.
