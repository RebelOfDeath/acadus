# Ideation

Ideation keeps the questions, ideas, hypotheses, assumptions, and decisions of a research project next to the papers they come from. Each one is a record in the knowledge base with a stable id, a version history, a status, and links to the claims, papers, concepts, and challenges that support, contest, or extend it. It is an [extension](architecture.md#extensions): a knowledge base that does not turn it on has none of what this page describes.

Machines suggest and a person decides. An agent can read ideas and file suggestions through MCP, and a person accepts or drops each suggestion in the CLI. What is checked, and when: every write through `acadus-kb` (a command, an accepted suggestion, a tool-filed proposal) confirms that a grounding quote occurs in its target's text, that links name real ideas, and that the version history only grows. An idea with no grounding says so. A person who edits a file by hand makes their own decision, and `acadus-kb ideation check` shows what no longer holds.

## Turning it on

```sh
acadus-kb extensions enable ideation
```

This adds `ideation` to `[extensions] enabled` in `acadus-kb.toml`, copies the record schema to `schema/ideation/`, and rebuilds the index. After that the `acadus-kb ideation` command, the tools `ideas`, `idea_suggest`, and `idea_ground`, the proposal kinds `ideation-suggest`, `ideation-ground`, and `ideation-status`, and the folder `ideas/` exist for this knowledge base. `acadus-kb extensions disable ideation` removes the index rows and tools again and leaves the files in `ideas/` where they are.

Ideation works in a knowledge base with no papers, concepts, or challenges. You can record and link ideas right away, and ground them later on your own papers or on an upstream's.

## The record

An idea is `ideas/<id>.md`: YAML frontmatter, a body that is rendered from it, and a `## Notes` section that is yours.

The id is `idea-`, the first words of the title (without stopwords, at most five), and six characters of a hash, for example `idea-trust-calibration-probe-k3x9q2`. It is fixed when the idea is created, so a later title change keeps it. Paper ids start with an author and a year, so the two cannot be confused. A version of an idea is cited as `<id>@<n>`.

| Field | Meaning |
|---|---|
| `type` | `question`, `idea`, `hypothesis`, `assumption`, or `decision` |
| `title`, `statement` | A short title (one line) and the full text. A statement cannot start a line with `## ` |
| `status` | `draft`, `active`, `tested`, `revised`, or `abandoned`. People set it with `ideation status`; a machine can only propose a change (`ideation-status`) |
| `version`, `version_at`, `version_by`, `versions` | The current version and when and by whom it was written, and every earlier version's `version`, `type`, `statement`, `at`, and `by` |
| `authors` | `{id, name?}` entries; an id is an email or a plain name |
| `created_at`, `created_by`, `updated_at`, `suggested_by` | `suggested_by` is who filed the suggestion an idea came from (an agent, for example) |
| `grounding` | Links to claims, papers, concepts, and challenges, described below |
| `links` | `{idea, relation, version?}` to another idea of this knowledge base: `refines`, `derived-from`, `supersedes`, or `depends-on` |
| `sources` | `{session, turns}` for the conversation an idea came from, when a suggestion names one |

The body has four sections that come from the frontmatter alone (`## Statement`, `## Grounding`, `## Versions`, `## Links`) and your `## Notes`. The validator compares each machine-owned section with a fresh render, as it does for papers, so edit the frontmatter through the commands and write your own text under `## Notes`. Because the render never depends on other files, a change to a paper cannot make an idea's file drift.

### Versions

The version is an integer that starts at 1. It increases when the statement or the type changes, and only then; the old statement, type, time, and author go into `versions` first. A change of title, status, links, authors, or notes does not make a new version. The reason: a run tests a claim, and the claim is the statement. `ideation edit` says whether the version moved. Someone who changes a statement becomes an author.

A change becomes a new idea only when a person says so with `ideation fork`, which creates an idea with a `derived-from` link to the old one at its current version. The machine never decides this.

### Grounding

A grounding entry has a `target` (a claim id, paper id, concept slug, or challenge slug), a `layer` (`local`, or the name of an upstream), a `relation` (`supports`, `contests`, `extends`, or `about`), an `evidence` quote, an optional `location`, and a `state` (`suggested` or `accepted`).

The quote must be text the target's record holds, checked by containment. The quote and each of the target's texts are normalized the way the card evidence check does (whitespace, case, quotes, dashes, ligatures), and the quote must occur inside one of them. Each text is tried on its own, texts are never joined, and there is no fuzzy match: a reworded quote does not hold. A quote needs at least 4 words and 20 characters. The target's texts are:

- for a claim, its text or its evidence quote;
- for a paper, any of its claim texts or quotes, the quotes of its concept and challenge links, or its summary;
- for a concept, its definition ("What it is") or the quote on any paper's link to it (other edges into a concept, such as a challenge's `about` or a related concept, carry no quote);
- for a challenge, its statement or any paper's stance quote on it.

A slug that is both a concept and a challenge needs `target_kind` (`concept` or `challenge`) on the entry; without it the entry cannot be checked.

For an upstream's record the check reads the mirror made by `acadus-kb pull` (on an org server, the upstream in place). A layer must be `local` or a configured upstream. If the upstream was never pulled (or is not available to you), `ideation ground` keeps the entry with a warning that it was not verified, and accepting an agent's suggestion for it waits, with an error, until the layer can be read. A target that does not exist in a layer that can be read is an error, and makes a suggestion obsolete.

The check runs when an entry is added or changed: by `ideation ground`, when a suggestion is accepted, and by the validator for entries that are new in the file being written; links are checked the same way. An accepted entry records `accepted_by` and `accepted_at`, and one for the same target, layer, and relation is changed only with `ideation ground --replace` (an agent's suggestion never replaces it). A paper can change afterwards (a new card drops or rewords a claim, a pull brings a different upstream). Then the entry is **stale**: `ideation show` and `get` mark it `stale: true` with a reason, `ideation list --stale` and the `ideas` tool (`stale: true`) find such ideas, and nothing fails. The file is left as it was written. A read never fails for a layer: an upstream that was removed from the configuration, never pulled, or not available to you makes the entry `verified: false` with a reason. A link to an idea that has gone is marked `missing: true`. `acadus-kb ideation check [ID]` re-checks every accepted entry now and lists those that no longer hold, those that never did, and those that cannot be verified; it is free and changes nothing.

An idea with no accepted grounding says so. `get` and `show` return `"grounding": []`, `"grounded": false`, and the note `No grounding yet.`, and the rendered body says `No grounding yet.` An idea is `grounded` when at least one accepted entry is not stale. If every accepted entry is stale the note is `Every accepted grounding entry is stale.`

An idea is a node of kind `idea` in the index. Accepted grounding on a record of this knowledge base and every idea link are edges when their target is in the index (a missing target is no edge, and the edge appears when the target does), so `search`, `neighbors`, and `path` reach ideas and walk from them into the literature. Suggested entries are not edges. Grounding on an upstream's record is listed by `get` with its layer, but is not an edge: the edge table has no layer, and that target is not a node here. The concept an idea is *about* is not a separate field; it is the idea's accepted grounding with the relation `about`, which is what `ideation list --about CONCEPT` and the `about` filter of `ideas` read (a sub-concept's ideas count for its parent).

## Suggestions are proposals

An agent never creates an idea. `idea_suggest` files an `ideation-suggest` proposal, and `idea_ground` files an `ideation-ground` proposal. `ideation suggestions` lists what is waiting.

- `ideation accept PROPOSAL_ID` creates the idea (you are its author, and the filer is recorded in `suggested_by`). With `--label`, `--statement`, or `--type` the edits are applied on top of the proposal and recorded in the decision as `applied.edits`. Grounding entries in a suggestion are accepted only if their quote passes the check; the others are dropped and listed in the decision (`grounding_dropped`).
- `ideation drop PROPOSAL_ID` rejects it. As for every proposal, the same suggestion is not filed again after a rejection.
- `acadus-kb proposals approve` and `reject` work on these proposals too, without edits.
- `ideation-status` proposals (a status change) are filed by software, not by agents; approving one sets the status.

## From the command line

```sh
acadus-kb extensions enable ideation
acadus-kb ideation new --type hypothesis --title "Trust calibration probe" \
    --statement "Developers calibrate trust better when the assistant shows its uncertainty."
acadus-kb ideation ground IDEA_ID pull-request-triage --relation about \
    --evidence "Sorting pull requests before review."
acadus-kb ideation edit IDEA_ID --statement "Developers calibrate trust better when uncertainty is shown per suggestion."
acadus-kb ideation show IDEA_ID
```

The commands are in [Commands](cli.md#ideation). `--user EMAIL` names who is acting; the default is `ACADUS_USER`, then the `user.email` of the knowledge base's git repository (never the placeholder `init` writes). With none of them the command asks for `--user` or `ACADUS_USER`; a login name is never recorded. Like `proposals approve`, the writing commands leave the git commit to you or to the next sync.

## From an agent

The MCP server and Ask add these tools for a knowledge base that enables ideation, and an instruction paragraph that explains ids, versions, statuses, and grounding.

| Tool | Role | What it does |
|---|---|---|
| `ideas` | reader (Ask may call it) | Lists ideas, newest change first. Filters: `type`, `status`, `author`, `about` (a concept slug), `stale`, and `limit` (default 50) |
| `get` | reader | On an idea id: the frontmatter, the current version, every earlier version, the `grounding` (accepted entries, each with the target's label, kind, and layer, and `stale` with a reason, or `verified: false` when the layer cannot be read), the `suggested_grounding`, the links with their titles (`missing: true` for one whose idea has gone), and `grounded` |
| `idea_suggest` | contributor | Files an `ideation-suggest` proposal: `type`, `label` (the title), `statement`, `rationale`, and optionally `grounding` entries, `session`, and `turns`. The whole patch is checked before it is filed. The argument is `label` because the tool schema tidy drops a property named `title`. The result lists grounding entries whose quote does not check today |
| `idea_ground` | contributor | Files an `ideation-ground` proposal: `idea_id`, `target`, `relation`, `evidence`, `rationale`, and optionally `layer` (local or a configured upstream), `location`, and `target_kind` |

A suggestion an agent filed that a person already dropped is not filed again; the result says `filed: false`.

## A worked example

A knowledge base with no papers subscribes to a lab's knowledge base and records a hypothesis grounded on one of the lab's claims.

```sh
acadus-kb init review-ideas && cd review-ideas
acadus-kb extensions enable ideation
# add [[upstreams]] with name = "lab" and path = "../lab-kb" to acadus-kb.toml, then
acadus-kb pull

acadus-kb ideation new --type hypothesis --title "Bots shorten review" \
    --statement "Triage bots shorten review latency in teams of every size."
# Created idea-bots-shorten-review-3k2q7x (hypothesis, draft). No grounding yet.

acadus-kb ideation ground idea-bots-shorten-review-3k2q7x lovelace2025targetreview-c5skct#c1 \
    --layer lab --relation supports \
    --evidence "Review latency dropped by half when bots triaged pull requests in our field deployment."
acadus-kb ideation ground idea-bots-shorten-review-3k2q7x lovelace2025targetreview-c5skct#c1 \
    --layer lab --relation contests --evidence "Bots made every review slower for everyone."
# failure: the evidence is not text the claim holds

acadus-kb ideation edit idea-bots-shorten-review-3k2q7x \
    --statement "Triage bots shorten review latency in field deployments."
# version 1 to 2; the first statement stays in `versions`
```

An agent then files `idea_suggest` with a related question and a grounding entry; `acadus-kb ideation suggestions` shows it and `acadus-kb ideation accept PROPOSAL_ID --label "..."` turns it into a record, with its own id and no version above 1.
