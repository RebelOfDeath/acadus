---
title: Vocabulary mappings
order: 450
description: Mapping concepts and challenges between knowledge bases covering predicates, suggestions, review, and SSSOM export.
section: Literature
---

Every knowledge base has its own controlled vocabulary: the concepts and
challenges in its registry. A knowledge base that subscribes to others
([federation.md](federation.md)) keeps its own vocabulary and records which of
its entries mean the same thing as, or relate to, an entry of an upstream.
These records are **mappings**. They follow the way ontology matching works:
the five mapping predicates of SKOS (the W3C's Simple Knowledge Organization
System), and the field names and justification terms of SSSOM (the Simple
Standard for Sharing Ontological Mappings).

![A concept page with its mappings to two upstreams](../../images/kb/vocabulary-mappings.png)

## Why mappings and not merges

Merging two registries would make one team's vocabulary change when another
team renames, splits, or retires an entry. It would also force a decision on
every term where two teams use one word for two ideas (to one team, "trust"
is how far people rely on a tool, to another it is how far they believe a
colleague). A mapping states a relation and leaves both vocabularies where
they are:

- Your records keep your labels, your definitions, and your hierarchy.
- The upstream's records stay in the upstream. A mapping points at one.
- A relation can be loose. A concept can be close to one upstream entry and
  narrower than another, which a merge cannot say.
- Each mapping is a row with who made it and why, so it can be reviewed,
  exported, and changed without touching a record.

## The five predicates

A mapping goes from one of your entries (the subject) to an entry of an
upstream (the object). The predicate says how the object relates to the
subject. The examples use software engineering vocabulary.

| Predicate | In plain words | Example |
|---|---|---|
| `skos:exactMatch` | The same idea. Either name could stand for the other. | Your `Flaky tests` and the upstream's `Test flakiness` |
| `skos:closeMatch` | The same idea in most uses, with a difference in scope or emphasis. | Your `Code review` (people reading each other's changes) and the upstream's `Pull request review` (which also covers bot reviewers) |
| `skos:broadMatch` | The upstream entry is broader than yours. Yours is a kind of it, or a part of it. | Your `Mutation testing` and the upstream's `Software testing` |
| `skos:narrowMatch` | The upstream entry is narrower than yours. | Your `Static analysis` and the upstream's `Null pointer analysis` |
| `skos:relatedMatch` | They are connected, and none of the above holds. | Your `Code review` and the upstream's `Developer onboarding` |

Looked at from the upstream's side, broad and narrow swap: if your
`Mutation testing` has a `broadMatch` to the upstream's `Software testing`,
then your concept is narrower than the upstream's. Pages that show a mapping
use the words "same as", "close to", "broader than", "narrower than", and
"related to" for how the *other* entry relates to the one you are viewing, and
swap broad and narrow when you view the upstream's entry.

Rules:

- One subject has at most one `exactMatch` to one upstream. It may have any
  number of `closeMatch`, `broadMatch`, `narrowMatch`, and `relatedMatch` rows,
  and one row per pair of subject and object.
- Two of your concepts may map to the same upstream concept, with any
  predicate, `exactMatch` included. Two exact matches to one target can mean that
  your own two concepts duplicate each other; `acadus-kb hygiene` reviews
  near-duplicate labels.
- A concept maps to a concept and a challenge maps to a challenge.

## Hub and spoke

The shared knowledge base's registry is the hub: the vocabulary a team or an
organization agrees on. Each personal or team knowledge base is a spoke. It
keeps its own registry and one mapping set per upstream it subscribes to.
A mapping set names one hop, from your entry to an entry of that upstream.
Mappings are not followed through a chain, so a mapping that the upstream
itself has to a third knowledge base does not carry over to yours.

## Where mappings live

`registry/mappings/<upstream>.json` holds one JSON array per upstream, sorted
by subject and object, committed with the knowledge base:

```json
[
  {
    "subject_id": "calibrated-trust",
    "predicate_id": "skos:closeMatch",
    "object_id": "trust-calibration",
    "object_label": "Trust calibration",
    "confidence": 0.9,
    "mapping_justification": "semapv:ManualMappingCuration",
    "author_id": "alice@example.org",
    "mapping_date": "2026-10-16",
    "subject_type": "concept",
    "comment": "Both treat trust as reliance that fits reliability."
  }
]
```

| Field | Meaning |
|---|---|
| `subject_id`, `subject_type` | The slug of your entry, and `concept` or `challenge` |
| `predicate_id` | One of the five predicates above |
| `object_id`, `object_label` | The slug of the upstream's entry, and its label when the mapping was made or last checked (it stays readable when the upstream has gone) |
| `confidence` | Optional, 0 to 1. A lexical match records its string similarity; an approved model suggestion keeps the model's confidence |
| `mapping_justification` | `semapv:LexicalMatching` (labels or aliases agree), `semapv:SemanticSimilarityThresholdMatching` (the model's judgement; only proposals carry this, see below), or `semapv:ManualMappingCuration` (a person approved it, or wrote it) |
| `author_id` | Optional. The person who approved the mapping: the `--user` or `ACADUS_USER` email, else the git email of the repository |
| `mapping_date` | `YYYY-MM-DD`, the day the mapping was written |
| `comment` | Optional. The model's reason, or a note that the target was followed through a redirect |

`schema/mapping.schema.json` describes the file and the validator checks it:
every subject is in your registry, a pair of subject and object occurs once, a
subject has one `exactMatch`, and every target is in the upstream's registry.
The target check needs the mirror and looks at the rows a change adds or
edits, so a pull that deletes a target does not make your next sync fail (see
[When the upstream changes](#when-the-upstream-changes)). A full
`acadus-kb validate` lists every row whose target is gone and that no `remap`
proposal (open or rejected) covers.

## How suggestions are made

`acadus-kb mappings suggest [UPSTREAM]` works on the entries that have no
mapping to that upstream yet.

1. **Lexical matches (free).** A label or alias of your entry that equals one
   of the upstream's after normalization (case, punctuation, and accents
   ignored), or is at least `resolve.fuzzy_accept` similar (0.92 by default),
   becomes an `exactMatch` with `semapv:LexicalMatching`, written straight to
   the mapping file. A local alias that equals an upstream label counts. When a
   subject matches two upstream entries equally well it is left to the model.
2. **The model, in batches.** Each remaining entry is sent with its nearest
   eight upstream entries, ranked by label similarity, and by whether the same
   work is linked to both. One call covers up to 30 entries of one kind
   (concepts and challenges go in separate batches). The call is the `map`
   stage: the prompt is `prompts/map.md`, the output schema is
   `schema/map.schema.json`, and it uses `provider.model_light` at
   `provider.effort_light`. For each entry the model returns zero or more
   matches, each with a predicate, a confidence, and a one-sentence reason.
   Code keeps only matches to a candidate that was in the pack, drops those
   under `mappings.min_confidence`, and allows one `exactMatch` per entry.
3. **Each match becomes a `map-concept` proposal.** Nothing the model says is
   written to the mapping file until a person approves it.

**Shared papers are the strongest evidence.** When the same work (a paper
recognized by DOI, arXiv id, OpenAlex id, or Semantic Scholar id, as in
[federation.md](federation.md#the-same-paper-in-several-layers)) is linked to
your concept A and to the upstream's concept B, the prompt lists those papers
for that candidate and the proposal records them as evidence, each with the
paper's id here and its id upstream. A broad concept and a narrow one can
share papers, so the model is told that shared papers support a match and do
not settle one.

An entry is asked about once. `.acadus-kb/mappings/<upstream>.asked.json`
remembers a fingerprint of what each entry was sent with, so a second run with
the same registries and papers makes no call. `--again` asks anyway.

### What it costs

`acadus-kb mappings suggest --plan` counts the lexical matches (free), the
entries that would go to the model, the number of calls, and the estimated
cost, from the list prices in `[pricing]` calibrated against your earlier
calls (the same method as `sync --plan`). It makes no call and writes
nothing. `--budget-usd` stops the run before a call the rest of the budget
cannot cover. The result of a real run lists each upstream's calls, written
matches, and proposals, and the run log has every call.

After `acadus-kb pull` fetched something new from an upstream, suggestions run
once for it when `mappings.auto` is `true` (the default). Lexical matches cost
nothing, and the model calls are capped by `mappings.auto_budget_usd` (0.25 by
default). A failure there is reported in the pull's result and never fails the
pull. `pull --offline` and an unchanged upstream skip it. Set
`mappings.auto = false` to run suggestions only by hand.

## Review

A `map-concept` proposal carries the predicate, the confidence, the
justification, both definitions, and the shared papers. It is listed with the
other proposals:

```sh
acadus-kb proposals                       # the open ones
acadus-kb proposals show ID
acadus-kb proposals approve ID [--user EMAIL]
acadus-kb proposals reject ID --note "different sense of trust"
```

In the web UI the Review view shows the upstream's entry and yours side by
side with the predicate in words, the confidence, and the shared papers (see
[web-ui.md](web-ui.md)). Approving writes the mapping with
`semapv:ManualMappingCuration`, the approver as `author_id`, and today's date.
Rejecting keeps the mapping out. A rejected proposal is filed again only when
its evidence changes: a different set of shared papers, or a changed definition
on either side. A different predicate for the same pair and evidence does not
count.

A proposal becomes obsolete when its subject or target is gone, the pair is
already mapped, or the subject already has another `exactMatch`.

## Using mappings

Without upstreams and mapping files every output is what it was before.

- **Search.** A query that names one of your entries (by label or alias) that
  has an `exactMatch` or `closeMatch` to an upstream entry also searches that
  upstream with your entry's terms, so a person using your words finds the
  upstream's records. Results are marked with their `layer`, and a result found
  only through a mapping has `via_mapping` (the mapping that applied). Other
  predicates do not expand a search. `--raw` queries are sent as written.
- **`get`.** A concept or challenge lists its mappings in `mappings`. Your
  own entry shows the rows that leave it (`direction: out`); an upstream's
  entry, read with `--layer`, shows the rows of yours that arrive at it
  (`direction: in`). Each has the predicate, `words` (how the other entry
  relates to this one), and the other entry's layer, id, and label. The web
  page of a concept or challenge has a Mappings section with the same rows and
  the upstream's badge.
- **`graph` and `path`.** With mappings to a selected upstream, a hop may follow
  a mapping between layers: the edge's relation is the predicate, and it names
  `src_layer` and `dst_layer`. From your concept, a `broadMatch` leads to the
  upstream's broader concept, and from there its `parent-of` edges lead further
  up its hierarchy. Nodes carry their `layer`. `--layer local` keeps the graph
  inside your knowledge base.

## Export to SSSOM

```sh
acadus-kb mappings export hall --sssom [--out FILE]
```

writes SSSOM TSV: a YAML header in `#` lines, then one row per mapping. With no
upstream named, it writes one file for each upstream that has mappings, under
`.acadus-kb/exports/`.

```
# curie_map:
#   skos: "http://www.w3.org/2004/02/skos/core#"
#   semapv: "https://w3id.org/semapv/vocab/"
#   mailto: "mailto:"
#   my-field: "urn:acadus-kb:my-field:concept:"
#   my-field-challenge: "urn:acadus-kb:my-field:challenge:"
#   hall: "urn:acadus-kb:hall:concept:"
#   hall-challenge: "urn:acadus-kb:hall:challenge:"
# mapping_set_id: "urn:acadus-kb:my-field:mappings:hall"
# license: "https://w3id.org/sssom/license/unspecified"
subject_id	subject_label	predicate_id	object_id	object_label	mapping_justification	confidence	author_id	mapping_date	comment
my-field:calibrated-trust	Calibrated trust	skos:closeMatch	hall:trust-calibration	Trust calibration	semapv:ManualMappingCuration	0.9	mailto:alice@example.org	2026-10-16
```

What the export decides:

- **Identifiers** are CURIEs. The local prefix is `mappings.prefix`, else the
  knowledge base's name made into a prefix, and the upstream's prefix is its
  name. A challenge uses the same prefix with `-challenge`, so the two kinds
  stay apart in the identifiers. The `urn:acadus-kb:` namespaces name entries
  and do not resolve on the web.
- **`license`** is required by SSSOM. The default is SSSOM's placeholder for an
  unspecified license; set `mappings.license` to the URL of the license you
  publish under.
- **`author_id`** is `mailto:` plus the approver's email, with `mailto` declared
  in the `curie_map`.
- **Left out**, because the identifiers or the mapping file already carry the
  information, or acadus-kb has nothing reliable to put there:
  `subject_type`, `object_type`, `mapping_tool`, `author_label`,
  `mapping_set_version`, and `subject_source` and `object_source`.

The `mapping_justification` column uses the semapv terms, so a tool that reads
SSSOM can tell a lexical match from a curated one.

## When the upstream changes

After a pull that fetched something new, `acadus-kb mappings reconcile` runs
for the upstream (it is also a command of its own). It makes no model call.

| What happened upstream | What the mapping does |
|---|---|
| The target was **merged** into another entry. The upstream leaves a redirect stub | The row follows the stub to the surviving entry. Its `object_id` and `object_label` change, and its `comment` records that it followed a redirect and when. If that makes two rows for one pair, the one that did not move stays, and among rows that moved the stronger predicate stays |
| The target was **renamed** (same slug, new label) | The row takes the new label |
| The target was **deleted**, or moved to another slug with no redirect | The mapping stays. A `remap` proposal lists the upstream's entries whose labels look like the old one. Approving it with `--target SLUG` points the mapping at that entry, approving it with `--drop` removes the mapping, and an approval with no choice is refused when suggestions exist (with none, it drops the mapping). In the web UI the Review view shows the choices. Rejecting leaves the mapping as it is, and it is not proposed again |
| The target is unchanged | Nothing |

The same applies to your own registry: when you merge two of your concepts, the
mappings of the merged one move to the survivor. If the survivor already had an
`exactMatch`, the moved row becomes a `closeMatch` with a comment.

A mapping to an upstream that is no longer in `[[upstreams]]` is ignored by
every read and kept in its file.

## Commands and settings

| Command | What it does |
|---|---|
| `mappings suggest [UPSTREAM] [--plan] [--budget-usd X] [--again] [--user EMAIL]` | Lexical matches and model proposals, as above |
| `mappings list [UPSTREAM] [--subject SLUG]` | Every mapping with its predicate in words, and a note when its target is missing |
| `mappings export [UPSTREAM] [--sssom] [--out FILE]` | SSSOM TSV |
| `mappings reconcile [UPSTREAM]` | Follow redirects and file `remap` proposals, as above |

The `[mappings]` keys are in [configuration.md](configuration.md#mappings).
