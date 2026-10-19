# Ideation

Ideation keeps the questions, ideas, hypotheses, assumptions, and decisions of a research project next to the papers they come from. Each one is a record in the knowledge base with a stable id, a version history, a status, and links to the claims, papers, concepts, and challenges that support, contest, or extend it. It is an [extension](architecture.md#extensions): a knowledge base that does not turn it on has none of what this page describes.

Machines suggest and a person decides. An agent can read ideas and file suggestions through MCP, and a person accepts or drops each suggestion in the CLI. What is checked, and when: every write through `acadus-kb` (a command, an accepted suggestion, a tool-filed proposal) confirms that a grounding quote occurs in its target's text, that links name real ideas, and that the version history only grows. An idea with no grounding says so. A person who edits a file by hand makes their own decision, and `acadus-kb ideation check` shows what no longer holds.

## Turning it on

```sh
acadus-kb extensions enable ideation
```

This adds `ideation` to `[extensions] enabled` in `acadus-kb.toml`, copies the record schema to `schema/ideation/`, and rebuilds the index. After that the `acadus-kb ideation` command, the tools `ideas`, `idea_suggest`, `idea_ground`, `sessions`, `session_new`, and `session_say`, the proposal kinds `ideation-suggest`, `ideation-ground`, and `ideation-status`, and the folders `ideas/` and `sessions/` exist for this knowledge base. `acadus-kb extensions disable ideation` removes the index rows and tools again and leaves the files in `ideas/` and `sessions/` where they are.

A knowledge base that enabled ideation before sessions existed gets the session schema and the conversation prompts with `acadus-kb update-assets`; until then the packaged copies are used and `doctor` warns about the missing ones.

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
| `sources` | `{session, turns}` for the conversation an idea came from, when a suggestion names one (a conversation turn always does). In the index the idea has an edge to that session with the relation `from-session` |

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

## Conversations

A conversation is a **session**: `sessions/session-<date>-<six characters>.md`, for example `session-20261019-k3x9q2`. You talk, the assistant answers from the knowledge base, and the questions, ideas, hypotheses, assumptions, and decisions in what you said come back as suggestions you accept or drop. Nothing is created without you.

```sh
acadus-kb ideation session new --title "Review latency"
acadus-kb ideation say SESSION_ID "I think bots that triage pull requests cut review latency."
acadus-kb ideation suggestions
acadus-kb ideation accept PROPOSAL_ID
acadus-kb ideation session show SESSION_ID
```

### The session record

The frontmatter holds `session_id`, `title`, `kind` (`chat` now; `transcript` and `group` are reserved), `participants`, `created_at`, `turns`, and `suggested`. A turn is `{n, speaker, text, at}`; the speaker is a person's id or `assistant`. `suggested` lists the ids of the proposals filed from the session. The body is the transcript rendered from the turns (each turn quoted, so nothing a person types can break the file's sections) followed by your own `## Notes`.

Turns are **append-only**. Items cite turns by number, so a turn's number and text must stay what they were: the validator compares a written file with the file on disk and refuses a change to an earlier turn, a gap in the numbering, a removed turn, or a `suggested` list that shrinks. A correction is a new turn. A session is a node of kind `session` in the index: `search` finds words from its turns, `get` on its id returns the turns and the status of each suggestion (`open`, `accepted` with the idea it became, or `dropped`), and `sessions` lists them.

A session is visible to every reader of the knowledge base. On a shared knowledge base `session new` says so. Private thinking belongs in a personal knowledge base that subscribes to the shared one.

### A turn

1. **Your turn is stored first**, under the writer lock and through the validation gate, and the lock is released before any model is called. A turn does not hold the lock for the length of a model call, and nothing you said is lost when a call fails.
2. **The reply** comes from the same engines as Ask (`claude -p`, `codex exec`, or the harness over an API provider, as `web.ask_engine` picks). The assistant reads the knowledge base with the read tools over every layer, upstreams included, and with `ideas` and `sessions`. Its instructions (`prompts/ideation/converse.md`, copied into the knowledge base so you can edit them) ask it to draw out the five kinds of item, to say whether the knowledge base supports, contests, or extends each point and cite the claim ids in the `[[...]]` style, to say plainly when the knowledge base has nothing, and to keep replies short. It receives the session so far (the last `[ideation] context_turns` turns, most recent last) and your new turn. The reply is stored as an `assistant` turn in a second, short hold of the lock.
3. **The extraction** is a separate, structured call (`ideation.extract`): the model returns items `{type, label, statement, turns, grounding}` and code checks them (below). It sees your new turn, up to four turns before it, the reply, the ideas already recorded from this session, the suggestions still open, and a **fact pack**.
4. **Costs.** Both calls together are held to `[ideation] turn_budget_usd` (default `$0.50`) as far as each engine can enforce it. The harness (API providers) checks the spend after each model turn, so a final turn can overshoot the cap. `claude -p` gets the cap as `--max-budget-usd`. `codex exec` has no budget flag; it is limited only by `web.ask_max_turns` (tool calls) and `web.ask_timeout_s`, so its reply can cost more than the cap. Whatever the reply spent counts against the same cap: when it has reached it, or what is left cannot cover the extraction, the extraction is skipped and the result says so. Both calls are in a run log (`.acadus-kb/runs/`) with their cost, a failed reply included; the result reports the cost either way. On a hosted knowledge base the cap is also held to the server's `limits.ask_budget_usd`.

The fact pack does not depend on the engine and is built by code, never from what a model says it read: every record the reply cites with `[[...]]` (found in every layer and read with `get`), and the top 8 results of a search over the words of your turn, in every layer. Records are keyed by layer, kind, and target, so a slug that is both a concept and a challenge is two records, and the grounding that is filed carries its `target_kind`. A layer whose search fails is skipped with a note that names it. The extraction is also told which suggestions of this session you dropped, and code skips an item with the same type and statement. Each record comes with the texts a quote may come from: a claim's text and quote, and for a paper, concept, or challenge the same texts [grounding](#grounding) checks against.

**One turn at a time.** A second `say` in a session while a turn is running there is refused with "a turn is already in progress in this session" (a lock file per session under `.acadus-kb/ideation/locks/`, ignored when its process is gone). Other sessions are not affected. Each assistant turn records `reply_to`, the number of your turn it answers.

**A paid reply is not thrown away.** The reply is written under the lock, waiting up to `[ideation] reply_lock_wait_s` (default 120) for another writer to finish. If the lock is still held, the reply is kept in `.acadus-kb/ideation/pending/<session>.json` (derived state, outside git), returned with a note, and appended to the session, before anything else, by the next write to it (`say` or `session show`). A reply that ends with no text (the model stopped with nothing to say) is a failed reply: no assistant turn is stored and no extraction runs.

**Limits.** A turn is at most `[ideation] max_turn_chars` characters (default 8000); a longer one is refused with a message saying so, and meeting transcripts will have their own path. Line endings in a turn are normalized to `\n`. `get` on a session returns each turn once, the last `[ideation] get_turns` (default 40) with `truncated` and `total_turns` when there are more; the whole record is the resource `kb://sessions/<id>.md`.

Why two calls: the reply uses tools freely and streams; the extraction has to be a strict structured output that code can check. One call for both would weaken one of them.

### What is checked, and what you see

Code drops:

- a grounding entry whose target is not in the fact pack (a wrong layer is corrected when the target is in the pack in exactly one layer);
- a grounding entry whose quote the target does not hold (the same containment check as `ideation ground`: at least 4 words and 20 characters, no fuzzy match);
- a whole item that cites a turn that is not one of your turns in this session (the assistant's turns, or turns that do not exist), or cites none.

What survives is filed as an `ideation-suggest` proposal that names the session and turns, and its id is added to the session's `suggested`. The proposal machinery keeps a rejected proposal, so an item you dropped is not suggested again from the same turns, and one still open is not filed twice. An item with no surviving grounding is still suggested, and says "No grounding yet." once accepted. The result of `say` lists what was filed, and what was dropped and why (the session file does not record drops), plus notes such as a skipped extraction.

Failures never take the command down. If the reply fails, no assistant turn is stored and the error is returned; your turn stays. If the extraction fails, the reply is kept and a note says so.

`say --plan` prints the estimated cost and the size of the fact pack (the search part; the records the reply will cite are added after it), calls no model, and stores nothing.

### Sessions for agents

`session_say(session, text)` runs a whole turn for the acting user, so an agent can converse on a person's behalf when it holds a contributor token; `session_new(label)` starts a session. `sessions(limit)` lists sessions and `get` on a session id returns its turns and the status of each suggestion. `session_say` is not offered to Ask, which is read-only.

### Re-checking when papers arrive

When a sync brings new papers, an `after_sync` hook looks for ideas they may bear on. It pairs each active or draft idea's statement with the claims of the new papers by words (an FTS5 match, at least two shared significant terms, at most 20 pairs per sync) and lists the pairs in the sync summary as `extensions.ideation.recheck_candidates`. That costs nothing.

With `[ideation] recheck = true`, the light model also judges each pair, in batches of up to 10 (`ideation.recheck`): supports, contests, extends, or none, with a quote from the claim. Code checks the quote against the claim and files an `ideation-ground` proposal (`created_by: "ideation-recheck"`) for each judgment that holds; you accept or drop those like any other. The re-check stops when it has spent `[ideation] recheck_budget_usd` (default `$0.25`) in one sync.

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
| `sessions` | reader (Ask may call it) | Lists conversation sessions, newest first, with participants and counts. `get` on a session id returns its turns and suggestion statuses |
| `session_new` | contributor | Starts a session titled `label` for the acting user |
| `session_say` | contributor | Runs a [conversation turn](#a-turn) for the acting user and returns the reply, the filed suggestions, what was dropped, and the cost |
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
