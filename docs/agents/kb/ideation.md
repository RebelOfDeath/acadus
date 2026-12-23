---
title: Ideation
order: 460
description: Ideas, sessions, transcripts, results, and the trajectory in a knowledge base covering records, roles, commands, and web views.
section: Literature
---

Ideation keeps the questions, ideas, hypotheses, assumptions, and decisions of a research project next to the papers they come from. Each one is a record in the knowledge base with a stable id, a version history, a status, and links to the claims, papers, concepts, and challenges that support, contest, or extend it. It is an [extension](architecture.md#extensions): a knowledge base that does not turn it on has none of what this page describes.

Machines suggest and a person decides. An agent can read ideas and file suggestions through MCP, and a person accepts or drops each suggestion in the CLI or the [web UI](#in-the-web-ui). What is checked, and when: every write through `acadus-kb` (a command, an accepted suggestion, a tool-filed proposal) confirms that a grounding quote occurs in its target's text, that links name real ideas, and that the version history only grows. An idea with no grounding says so. A person who edits a file by hand makes their own decision, and `acadus-kb ideation check` shows what no longer holds.

## Turning it on

```sh
acadus-kb extensions enable ideation
```

This adds `ideation` to `[extensions] enabled` in `acadus-kb.toml`, copies the extension's schemas to `schema/ideation/` and its prompts to `prompts/ideation/`, adds `transcripts/` to `.gitignore`, writes a [knowledge base id](#ids-and-links) when there is none, and rebuilds the index. After that this knowledge base has:

- the `acadus-kb ideation` command ([Commands](cli.md#ideation));
- fourteen [tools](#from-an-agent) for MCP, of which four are offered to Ask;
- five [proposal kinds](#proposal-kinds);
- the record folders `ideas/`, `sessions/`, and `results/`, and the private folder `transcripts/` ([Meeting transcripts](#meeting-transcripts)), which hold the extension's records once something is written.

`acadus-kb extensions disable ideation` removes the index rows and the tools again and leaves the record folders and the schema copies where they are.

A knowledge base that enabled ideation before sessions existed gets the session schema and the conversation prompts with `acadus-kb update-assets`; until then the packaged copies are used and `doctor` warns about the missing ones. The same command adds `transcripts/` to `.gitignore` for a knowledge base that enabled ideation before [meeting transcripts](#meeting-transcripts) existed.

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
| `authors` | `{id, name?, since?, how?}` entries, unique by `id`; an id is an email or a plain name, `since` is when they became an author, and `how` is `created`, `accepted`, `edited`, `contributed`, or `spoke`. Entries without `since` and `how` (older records) stay valid. See [Sharing and roles](#sharing-and-roles) |
| `created_at`, `created_by`, `updated_at`, `suggested_by` | `suggested_by` is who filed the suggestion an idea came from (an agent, for example) |
| `grounding` | Links to claims, papers, concepts, and challenges, described below |
| `links` | `{idea, relation, version?, layer?}` to another idea: `refines`, `derived-from`, `supersedes`, `depends-on`, or `contributed-as`. A link without `layer` points at an idea of this knowledge base. `layer` (the name of one of your upstreams) is allowed only with `contributed-as`, which says the same idea now also lives in that upstream ([Contributing an idea](#contributing-an-idea)). `derived-from` is a fork of an idea here, and the [trajectory](#the-trajectory) follows it; it leaves `contributed-as` out |
| `contributed_by`, `contributed_at`, `contributed_from` | Set on an idea that was created from another knowledge base's contribution: who sent it, when it was approved, and the sender's `acadus-kb:<kb id>/<idea id>@<n>` |
| `sources` | `{session, turns}` for the conversation an idea came from, when a suggestion names one (a conversation turn always does). In the index the idea has an edge to that session with the relation `from-session` |

The body has four sections that come from the frontmatter alone (`## Statement`, `## Grounding`, `## Versions`, `## Links`) and your `## Notes`. The validator compares each machine-owned section with a fresh render, as it does for papers, so edit the frontmatter through the commands and write your own text under `## Notes`. Because the render never depends on other files, a change to a paper cannot make an idea's file drift.

### Versions

The version is an integer that starts at 1. It increases when the statement or the type changes, and only then; the old statement, type, time, and author go into `versions` first. A change of title, status, links, authors, or notes does not make a new version. The reason: a run tests a claim, and the claim is the statement. `ideation edit` says whether the version moved. Someone who changes a statement becomes an author.

A change becomes a new idea only when a person says so with `ideation fork`, which creates an idea with a `derived-from` link to the old one at its current version. The machine never decides this.

### Grounding

A grounding entry has a `target` (a claim id, paper id, concept slug, or challenge slug; filing checks it against an id pattern, letters, digits, `.`, `_`, `-`, and `#c<n>` for a claim), a `layer` (`local`, or the name of an upstream), a `relation` (`supports`, `contests`, `extends`, or `about`), an `evidence` quote, an optional `location`, and a `state` (`suggested` or `accepted`).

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

An agent never creates an idea. `idea_suggest` files an `ideation-suggest` proposal, and `idea_ground` files an `ideation-ground` proposal. `ideation suggestions` lists what is waiting. A script or an agent without MCP files the same proposals from the command line with `ideation suggest`, `ideation propose-edit`, and `ideation propose-ground` ([From the command line](#from-the-command-line)).

### Proposal kinds

Ideation adds five proposal kinds. Each is prefixed with the extension's name, and each is known only to a knowledge base that enables ideation.

| Kind | Required patch keys | Filed by | Accepting it | `propose` may file it |
|---|---|---|---|---|
| `ideation-suggest` | `type`, `title`, `statement` | `idea_suggest` or `ideation suggest`, a conversation turn, a transcript extraction | Creates the idea | yes |
| `ideation-ground` | `idea_id`, `target`, `relation`, `evidence` | `idea_ground` or `ideation propose-ground`, the re-check after a sync | Adds an accepted grounding entry to the idea | yes |
| `ideation-status` | `idea_id`, `status` | Recording a [result](#results) | Sets the idea's status | no |
| `ideation-edit` | `idea_id`, `base_version`, `changes` | `idea_edit` or `ideation propose-edit`, and the web route when a contributor edits an idea they do not author | Applies the changes through the same operations as a direct edit | yes |
| `ideation-contribute` | `contributor`, `extension`, `contribution`, `body` | The contribution path only ([Contributing an idea](#contributing-an-idea)) | Creates a new draft idea | no |

`ideation suggestions` lists the open proposals of the first four kinds. An `ideation-contribute` proposal is decided from the core `proposals` command or the Review page, by a maintainer.

- `ideation accept PROPOSAL_ID` creates the idea (you are its author, as is everyone who spoke the turns the suggestion cites, and the filer is recorded in `suggested_by`). With `--label`, `--statement`, or `--type` the edits are applied on top of the proposal and recorded in the decision as `applied.edits`. Grounding entries in a suggestion are accepted only if their quote passes the check; the others are dropped and listed in the decision (`grounding_dropped`).
- `ideation drop PROPOSAL_ID` rejects it. As for every proposal, the same suggestion is not filed again after a rejection.
- `acadus-kb proposals approve` and `reject` work on these proposals too, without edits.
- `idea_edit` files an `ideation-edit` proposal: a change to an idea's statement, type, title, status, or links, written against the idea's current version. Anyone who edits an idea they do not author is in the same position as an agent: the change is filed, and an author or a maintainer accepts it (see [Sharing and roles](#sharing-and-roles)).
- `ideation-status` proposals (a status change) are filed by software, not by agents: recording a [result](#results) files one when the result earns it. Approving one sets the status.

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

The frontmatter holds `session_id`, `title`, `kind` (`chat`, `group`, or `transcript`), `status` (`closed`, written only when the session is closed), `participants`, `created_at`, `seed` (only when the session was started with one, see [Seeding a session](#seeding-a-session)), `turns`, and `suggested`; a transcript session also has `consent` and `source`. A turn is `{n, speaker, text, at}` with `reply_to` (on an assistant turn, the person turn it answers), `kind` (`recap` for a [recap](#group-sessions)), and `start` (seconds into a meeting, for a transcript) when they apply. The speaker is a person's id or `assistant`. `suggested` lists the ids of the proposals filed from the session. The body is the transcript rendered from the turns (each turn quoted, so nothing a person types can break the file's sections) followed by your own `## Notes`.

Turns are **append-only**. Items cite turns by number, so a turn's number and text must stay what they were: the validator compares a written file with the file on disk and refuses a change to an earlier turn, a gap in the numbering, a removed turn, or a `suggested` list that shrinks. A correction is a new turn. A session is a node of kind `session` in the index: `search` finds words from its turns, `get` on its id returns the turns and the status of each suggestion (`open`, `accepted` with the idea it became, or `dropped`), and `sessions` lists them.

A session is visible to every reader of the knowledge base. On a shared knowledge base `session new` says so. Private thinking belongs in a personal knowledge base that subscribes to the shared one.

### Seeding a session

A session can start with an opening context that costs nothing: `acadus-kb ideation session new --seed TEXT|@FILE|@-` (`@FILE` reads a file, `@-` stdin), the optional `seed` argument of the tool `session_new`, or `seed` in the body of `POST /sessions`. No model is called, so a client such as the Acadus plugin's "Discuss this result" can start a conversation about a recorded result and put the result in front of the model before anyone says anything. `--seed-source REF` (`seed_source` in the tool and the route) says where the text came from, for example a result id.

The seed is stored in the session's frontmatter as `seed: {text, source?, by, at}`, not as a turn. A turn has a number that items cite, a speaker, and usually a reply, and a seed has none of these: making it turn 1 would shift every number, put a person's words in the record that nobody said, and leave a turn with no reply for the machinery that pairs them (`reply_to`, the extraction, the recap). A field keeps the turn rules as they were, and a session without a seed has the same file, rendering, and prompt as before. The validator holds the seed fixed like the turns: it cannot change after the session is made. The text is trimmed and its line endings are normalized, like a turn's.

- **Limits.** The text is at most `[ideation] max_seed_chars` characters (default 8000), cannot be empty, and cannot contain a line that starts with `## `, as a statement cannot. The source is one line of at most 200 characters and needs a seed. A seed that breaks a rule is refused with the reason and no session is made. A transcript session has no seed.
- **Where it shows.** At the top of the session's transcript in the file, above the turns (quoted, like a turn), at the top of the session page, and as `frontmatter.seed` in `get` and `session show`. When an idea's trajectory names a seeded session, its `session` event has `seed_source`.
- **What the model sees.** Every reply prompt begins with the seed, whatever `context_turns` says, followed by the turns and the new turn. The extraction gets it as `session_context`, which says what the turns are about and is not citable. A seed may mention ids (results, ideas, claims) as plain text; nothing links them, and the assistant can look them up with its tools.
- **Group and shared sessions** take a seed the same way (`--group` with `--seed`), and the seed is visible to every reader, like the session.

### A turn

1. **Your turn is stored first**, under the writer lock and through the validation gate, and the lock is released before any model is called. A turn does not hold the lock for the length of a model call, and nothing you said is lost when a call fails.
2. **The reply** comes from the same engines as Ask (`claude -p`, `codex exec`, or the harness over an API provider, as `web.ask_engine` picks). The assistant reads the knowledge base with the read tools over every layer, upstreams included, and with `ideas` and `sessions`. Its instructions (`prompts/ideation/converse.md`, copied into the knowledge base so you can edit them) ask it to draw out the five kinds of item, to say whether the knowledge base supports, contests, or extends each point and cite the claim ids in the `[[...]]` style, to say plainly when the knowledge base has nothing, and to keep replies short. It receives the session's [seed](#seeding-a-session) if it has one, the session so far (the last `[ideation] context_turns` turns, most recent last), and your new turn. The reply is stored as an `assistant` turn in a second, short hold of the lock.
3. **The extraction** is a separate, structured call (`ideation.extract`): the model returns items `{type, label, statement, turns, grounding}` and code checks them (below). It sees your new turn, up to four turns before it, the reply, the ideas already recorded from this session, the suggestions still open, and a **fact pack**.
4. **Costs.** Both calls together are held to `[ideation] turn_budget_usd` (default `$0.50`) as far as each engine can enforce it. The harness (API providers) checks the spend after each model turn, so a final turn can overshoot the cap. `claude -p` gets the cap as `--max-budget-usd`. `codex exec` has no budget flag; it is limited only by `web.ask_max_turns` (tool calls) and `web.ask_timeout_s`, so its reply can cost more than the cap. Whatever the reply spent counts against the same cap: when it has reached it, or what is left cannot cover the extraction, the extraction is skipped and the result says so. Both calls are in a run log (`.acadus-kb/runs/`) with their cost, a failed reply included; the result reports the cost either way. On a hosted knowledge base the cap is also held to the server's `limits.ask_budget_usd`.

The fact pack does not depend on the engine and is built by code, never from what a model says it read: every record the reply cites with `[[...]]` (found in every layer and read with `get`), and the top 8 results of a search over the words of your turn, in every layer. Records are keyed by layer, kind, and target, so a slug that is both a concept and a challenge is two records, and the grounding that is filed carries its `target_kind`. A layer whose search fails is skipped with a note that names it. The extraction is also told which suggestions of this session you dropped, and code skips an item with the same type and statement. Each record comes with the texts a quote may come from: a claim's text and quote, and for a paper, concept, or challenge the same texts [grounding](#grounding) checks against.

**One turn at a time.** A second `say` in a session while a turn is running there is refused with "a turn is already in progress in this session" (a lock file per session under `.acadus-kb/ideation/locks/`, ignored when its process is gone). Other sessions are not affected. Each assistant turn records `reply_to`, the number of your turn it answers.

**A paid reply is not thrown away.** The reply is written under the lock, waiting up to `[ideation] reply_lock_wait_s` (default 120) for another writer to finish. If the lock is still held, the reply is kept in `.acadus-kb/ideation/pending/<session>.json` (derived state, outside git), returned with a note, and appended to the session, before anything else, by the next write to it (`say` or `session show`). A reply that ends with no text (the model stopped with nothing to say) is a failed reply: no assistant turn is stored and no extraction runs.

**Limits.** A turn is at most `[ideation] max_turn_chars` characters (default 8000); a longer one is refused with a message saying so, and meeting transcripts have their own path ([Meeting transcripts](#meeting-transcripts)). Line endings in a turn are normalized to `\n`. `get` on a session returns each turn once, the last `[ideation] get_turns` (default 40) with `truncated` and `total_turns` when there are more; the whole record is the resource `kb://sessions/<id>.md`.

Why two calls: the reply uses tools freely and streams; the extraction has to be a strict structured output that code can check. One call for both would weaken one of them.

### What is checked, and what you see

Code drops:

- a grounding entry whose target is not in the fact pack (a wrong layer is corrected when the target is in the pack in exactly one layer);
- a grounding entry whose quote the target does not hold (the same containment check as `ideation ground`: at least 4 words and 20 characters, no fuzzy match);
- a whole item that cites a turn that is not one of your turns in this session (the assistant's turns, or turns that do not exist), or cites none.

What survives is filed as an `ideation-suggest` proposal that names the session and turns, and its id is added to the session's `suggested`. The proposal machinery keeps a rejected proposal, so an item you dropped is not suggested again from the same turns, and one still open is not filed twice. An item with no surviving grounding is still suggested, and says "No grounding yet." once accepted. The result of `say` lists what was filed, and what was dropped and why, plus notes such as a skipped extraction. The session file does not record the drops; the web page keeps what was filed and what was dropped or skipped, with the reasons, for each turn in `.acadus-kb/ideation/turns/<session>.json` (derived state outside git, so a turn made on another machine has none). Notes and error text, which can carry a provider's or a layer's exception message, are in the result and the live stream only.

Failures never take the command down. If the reply fails, no assistant turn is stored and the error is returned; your turn stays. If the extraction fails, the reply is kept and a note says so.

`say --plan` prints the estimated cost and the size of the fact pack (the search part; the records the reply will cite are added after it), calls no model, and stores nothing.

### Sessions for agents

`session_say(session, text)` runs a whole turn for the acting user, so an agent can converse on a person's behalf when it holds a contributor token; `session_new(label, group?)` starts a session, and `session_recap(session, plan?)` writes a [recap](#group-sessions). `sessions(limit)` lists sessions and `get` on a session id returns its turns and the status of each suggestion. `session_say` is not offered to Ask, which is read-only.

### Re-checking when papers arrive

When a sync brings new papers, an `after_sync` hook looks for ideas they may bear on. It pairs each active or draft idea's statement with the claims of the new papers by words (an FTS5 match, at least two shared significant terms, at most 20 pairs per sync) and lists the pairs in the sync summary as `extensions.ideation.recheck_candidates`. That costs nothing.

With `[ideation] recheck = true`, the light model also judges each pair, in batches of up to 10 (`ideation.recheck`): supports, contests, extends, or none, with a quote from the claim. Code checks the quote against the claim and files an `ideation-ground` proposal (`created_by: "ideation-recheck"`) for each judgment that holds; you accept or drop those like any other. The re-check stops when it has spent `[ideation] recheck_budget_usd` (default `$0.25`) in one sync.

## Group sessions

A group session (`kind: group`) is a conversation a whole team has in one shared knowledge base, across days. `acadus-kb ideation session new --group` (or `kind: "group"` on `POST /sessions`, or `session_new` with `group`) makes one, and a personal knowledge base refuses it, since a group session needs a shared knowledge base (`acadus-kb kind set shared`).

![A group session with two speakers, a recap, and private notes](../../images/kb/ideation-group.png)

**Who may speak.** On a shared knowledge base, any contributor may speak in a group session, and only the person who started a chat session (and the maintainers) may speak in it; start a group session to think together. Readers read. The turns are stored under each person's own address, and the people who spoke decide the suggestions that came out of the conversation, as in [Sharing and roles](#sharing-and-roles).

**One turn at a time.** A turn holds the session's turn lock from the person's words to the end of the extraction, and so does a recap and a transcript extraction (`what: extract`). The lock is stale only when its process is gone or when it is older than the whole turn's time limit written into it: the Ask timeout, plus the extraction's `[ideation] extract_timeout_s` for each attempt of its call, plus a minute (a recap's is its own `recap_timeout_s`; an extraction's is that call once per batch). Only the holder whose token is in the lock file releases it, so a holder that was taken over never deletes the new holder's lock. A second turn, or a recap, in the same session is refused with "a turn is already in progress" until the first ends. While it runs, `GET /sessions/<id>` reports `in_progress: {by, since, what}` (`false` when nobody is speaking) and the page shows "Ada is speaking". A recap names no one (`what: recap`, `by: null`). `session show` says the same. Closing waits for a running turn: a turn either started before the close and finishes, or starts after it and is refused. In a shared knowledge base the reply of a turn runs with no user, so private notes and reading state never reach it, and so never reach the session record every reader sees.

**Polling.** Live streaming of other people's turns is not built. The session page asks `GET /sessions/<id>/state` (the number of turns, `in_progress`, `closed`, and a digest of the suggestions' states and the turns' recorded drops) every 15 seconds while it is open and the tab is visible, and every 3 seconds while someone is speaking (for the first two minutes of one turn, then every 15 again). It fetches the whole session only when those numbers differ from what it drew, and draws new turns, suggestion states, and who is speaking in place. The Say box and your private notes are never redrawn, never disabled (only the Say button is, with the reason beside it), and any redraw of the page keeps what you had typed in both. An open "Edit and accept" form holds the redraw of the thread until you close it. Leaving the page or hiding the tab stops the looking. An answer of 401, 403, or 404 stops it with the reason ("Your sign-in expired", "You no longer have access to this session", "This session no longer exists"); other errors slow it down. Nothing is pushed from the server.

**Recaps.** `acadus-kb ideation session recap SESSION [--plan] [--user EMAIL]`, the MCP tool `session_recap` (contributor), and the Recap button write a short "where we are": what the group has been working out, settled, left open, and said it would do next. One structured model call (`ideation.recap`) reads the last `[ideation] context_turns` turns (the last 20 when that is 0), the text of the last recap, and the ideas accepted from the session, and answers with text that cites turns as `[[turn:N]]`. Code keeps a citation only for a turn in the window the model was given (a combined `[[turn:3, 4]]` becomes one link per turn) and says how many it removed. A bad `recap_budget_usd` or `context_turns` is an error that names the key. A published transcript takes a recap like any session (and nothing else), and its publisher can close it. The text is stored as an assistant turn with `kind: "recap"`, so it is part of the record and the history. The page draws recap turns apart and links each `[[turn:N]]` to its turn.

A recap is never automatic. It costs one call, held to `[ideation] recap_budget_usd` (default `$0.10`, and on a hosted knowledge base to `limits.ask_budget_usd`); a call the budget cannot cover is not made, and nothing is stored. `--plan` (or `"plan": true`) prints what would be read and the estimate without calling a model. A closed session takes no recap.

**Private notes.** Each person can keep notes of their own on a session, in a shared knowledge base. They live in the per-person state the core keeps for papers (the overlay: `overlay/personal.sqlite` for a folder, the server's database on the org server), keyed by the session id, and never in the session file, the index, a snapshot, a git commit, an export, the audit log, or another person's view. `PUT /sessions/<id>/my-notes` with `{"text": ...}` sets them (any role that can read the knowledge base may keep their own; empty text clears them), and `GET /sessions/<id>`, `get` on the session id, and `session show` return the acting person's own as `my_notes`. The session's `## Notes` stays the group's. In a personal knowledge base the `## Notes` are already yours, so private notes are not offered there. `kind set shared` moves a session's `## Notes` into the owner's overlay (and `kind set personal --from-user` brings them back, byte for byte when the record's Notes are still empty, else appended under a line saying whose they were), through the extension hook `on_convert`; the result lists them under `extensions.ideation`.

**Closing.** `acadus-kb ideation session close SESSION` and `reopen` (and `POST /sessions/<id>/close` and `/reopen`) are for a maintainer, the person who started the session, whoever spoke first in it (an unnamed speaker of a transcript never counts), or a transcript's publisher. A closed session has `status: closed` in its record (the key is absent when open) and takes no new turns or recaps on any surface; its suggestions can still be accepted and dropped.

## Meeting transcripts

A recorded meeting can become a session, so what the group said is searchable, citable, and a source of suggestions like a conversation is. A transcript passes a person's review before it reaches the records.

### Where a transcript lives, and why

`acadus-kb ideation transcript import FILE` reads a WebVTT (Zoom and Teams style, with `<v Name>` voice tags or `Name:` prefixes), SRT, plain text (`Name: text` lines, optionally starting with a time stamp), or JSON (a list of `{speaker, text, start?, end?}`) file and writes `transcripts/<id>/raw.<ext>` and `transcripts/<id>/review.json`, with an id like `transcript-20261019-k3x9q2`. Consecutive cues of one speaker become one turn, and a turn keeps its start time when the format has one. The folder is a **private folder** of the extension: `extensions enable` adds `transcripts/` to `.gitignore`, git never tracks it (`validate` fails when it does), no index row, snapshot, git export, MCP resource, or core route holds it, and the importing command publishes nothing. Committing is publishing to every reader of the knowledge base and its history, so the commit comes after a person has read and cut the transcript.

Import a transcript into a personal knowledge base when only you were in the meeting, or when everyone who was agreed. Import it into a group's knowledge base only when the group agreed to keep its meetings there. `transcript discard` deletes the folder.

A knowledge base that enabled ideation before `transcripts/` was a private folder has no `.gitignore` line for it. `doctor` warns, `acadus-kb update-assets` adds the line, and `transcript import` adds it too before it writes anything (`transcripts`, `transcripts/`, `/transcripts`, and `/transcripts/` count as the same line), so a missing line never leaves a transcript where `git add -A` can reach it.

`[ideation] transcript_max_mb` (default `5`) caps the file and `transcript_max_turns` (default `5000`) caps the turns; a larger file is refused with the numbers. A run of cues by one speaker that is longer than `transcript_max_turn_chars` (default `20000`) becomes several turns of that speaker, cut after a sentence end or at whitespace.

What the import notes about the file, it says in its result: a start or end time that is not a number of at least 0 (or an end before its start) is left out of that turn, and a JSON speaker that is a number or a boolean (`0`, `1`, `true`) is read as the text "0", "1", "true". Only a missing or empty speaker is "(no speaker)". The title is "Meeting on `<date of import>`" unless `--title` gives one; it is never the file's name, which often names a person or a customer.

### Review

1. **Speakers.** Each label found in the file maps to a person (`transcript map ID LABEL EMAIL`, or a name you give), to `external`, or to `unknown`. On a shared knowledge base use the sign-in email, since that is how people are recognised. Publishing needs every label mapped and names the ones that are not.
2. **Redactions.** `transcript show ID` prints the title and the turns with their labels and the redactions applied as `[redacted]`, and the suggested redactions with ids. Suggestions are deterministic, computed over the title (turn 0) and every turn, and recomputed whenever the mapping changes. The kinds:
   - `email`: an email address;
   - `phone`: a number that starts with `+` (8 to 15 digits, or 9 to 15 written with no separators), starts with `0` (9 to 15 digits with no separators, 7 to 15 with them), or has a separator pattern typical of phones (`555 123 4567`, `(555) 123-4567`); dates, clock times, and plain digit runs without a leading `+` or `0` are left alone;
   - `iban`: an IBAN (two capital letters, two check digits, groups of four, and a valid mod 97 check), which takes the place of the phone number its digits would otherwise suggest;
   - `url`: a URL of any scheme that carries `user:password@`, or a query parameter whose name contains `token`, `key`, `secret`, `signature`, `sig`, `password`, `auth`, or `credential`;
   - `external-name`: the label of each speaker mapped to `external` without its parenthesised part, and each word of it of two letters or more; a word that is capitalized in the label matches only capitalized (so "Will" does not match "will"), and a generic label such as `Speaker 2` stands for nobody;
   - `external-org`: a name in parentheses in such a label, usually the organisation (`Jane Roe (Acme)`), and each word of it, with the same case rule.

   The patterns are linear in the length of the text (bounded quantifiers, and a bounded scan around each `@` for emails), so a long turn does not slow the page. Nothing is cut until you accept it, and **every suggestion has to be decided before publishing**: `transcript redact ID --accept SUGGESTION_ID` or `--ignore SUGGESTION_ID`, or `--accept-all-like SUGGESTION_ID` and `--ignore-all-like SUGGESTION_ID` for every pending suggestion with the same text and kind (all the occurrences of one name or address). Publishing refuses while any is pending and names the count and the first ids. You can also redact any span yourself, `--turn N --span START:END` (character offsets; the whole text without `--span`; turn 0 is the title), `--drop-turn N` (the turn leaves the session), and `--undo ID`. A suggestion counts as covered when the union of the accepted spans covers it. With `[ideation] transcript_redact_model = true`, `transcript suggest-redactions ID --model` also asks the light model (`ideation.redact`) for spans such as private remarks. It only adds suggestions, never applies one, and sends the transcript to the model provider with your accepted redactions applied and dropped turns left out (anything you have not redacted yet is sent), which is why it is off by default; `--plan` shows the batches and the estimated cost first.
3. **Publish.** `transcript publish ID --participants-agreed` writes the session, with the title as redacted. `--title` at publish sets a new title, which is then reviewed like the first. The flag says that the people in the meeting agreed to the transcript being kept in this knowledge base; the knowledge base cannot know, so the person publishing says so and the record keeps who did.

On a shared knowledge base, importing needs the contributor role, and only the person who imported a transcript and the maintainers can review, publish, or discard it. Readers see nothing of it. On a personal knowledge base its owner does everything.

### The published session

A session of `kind: transcript`, from the reviewed turns: redactions applied (a span becomes `[redacted]`), dropped turns removed and the rest numbered from 1, each turn with its `start` (seconds from the start of the recording) when known. Speakers come from the mapping: a person's id, `external-1`, `external-2`, and so on for labels mapped to `external` (numbered by first appearance among the turns that are not dropped, the same numbers the review page shows), and `unknown`. The original labels of external speakers are not recorded anywhere in the session. `participants` are the mapped people. Two more frontmatter fields say where it came from:

```yaml
consent:
  by: roham@example.org
  at: 2026-10-19T14:02:11Z
source:
  format: vtt
  imported_at: 2026-10-19T13:40:02Z
  imported_by: roham@example.org
  mapped_by: roham@example.org
  redactions: 6
  dropped_turns: 1
```

The speakers of a transcript are names the importer mapped, not people who took part here, so being named in one grants no say over what came out of it: the suggestions drawn from a published transcript are decided by the person who published it (`consent.by`) and the maintainers, and its notes are the maintainers'. A mapped speaker still becomes an author when a suggestion citing their turns is accepted, because attribution is the point; the mapping is the importer's statement, recorded as `source.mapped_by`. The raw folder is deleted after publishing unless you pass `--keep-raw`. A transcript session takes no new turns and `say` refuses it; its `## Notes` stay editable. The session page says "From a meeting transcript" with who agreed and when. External and unknown speakers can be cited by a suggestion, but they never become authors of an idea ([Authors](#authors)).

### Drawing ideas out of a transcript

Extraction takes the session's turn lock for the whole run: a turn or a recap in progress refuses it with "a turn is already in progress", and two extractions cannot both pay for the same batches. A closed session takes none. A recap stored in the transcript session is the assistant's summary and is never part of a batch.

`transcript extract SESSION` runs the extraction stage (`ideation.extract`) over batches of turns (`[ideation] transcript_batch_turns`, default `30`, each batch overlapping the one before by 3 turns), with no reply calls. Each batch gets a fact pack from a search over its own text, and what comes back goes through the same checks as a conversation turn: a quote the record does not hold is dropped, an item that cites no turn or a turn that does not exist is dropped, and a suggestion a person dropped earlier is never filed again. The survivors are `ideation-suggest` proposals that cite their turns and are listed on the session. Accepting one makes the speakers of the cited turns authors, except external and unknown ones. `--plan` uses the estimator the budget gate uses, so `fits_budget: true` means no batch is refused for budget when each costs what was estimated. The run is capped by `--budget-usd` (default `[ideation] transcript_budget_usd`, `$2`, and the server's ceiling on a hosted knowledge base); a batch the rest of the budget cannot cover is not started. `--plan` lists the batches and the estimated cost and calls nothing. Run the plan first to see the number of batches and the estimated cost.

An agent has two tools for this and no more. `transcripts` lists what waits for review (id, title, state, and counts, never text) and `transcript_extract` files suggestions from a published transcript. There is no tool to import, map, redact, or publish, and none returns raw transcript text: those steps put a person between a recording and everyone who can read the knowledge base, and an agent that read raw meeting text or decided who agreed would remove that person.

### In the web UI

**Meeting transcripts** (`#/x/ideation/transcripts`, linked from Sessions) lists the unpublished transcripts you may review and takes an upload (the `POST /api/x/ideation/transcripts` upload route, contributor role). The review page (`#/x/ideation/transcript/<id>`) has the speaker mapping controls, the suggested redactions with **Redact it** and **Keep it**, the turns (select text and press **Redact selection**, or redact or drop a whole turn; cut text is struck through and suggestions are highlighted), and the publish form with the agreement checkbox. The routes are in the [table below](#roles-in-the-web-ui); all are at the contributor role, and the importer-or-maintainer rule is enforced inside the operations.

![The review page of a meeting transcript](../../images/kb/ideation-transcript.png)

## Sharing and roles

A **personal** knowledge base holds one person's ideas, and that person does everything. A **shared** knowledge base (on the org server or in a shared folder) holds a group's ideas, and its roles decide who changes what. An ideation-only personal knowledge base can subscribe to a group's knowledge base as an upstream and read it through layers.

One function, `may(kb, actor, role, action, idea=None, proposal=None)` in `acadus_kb.ideation.sharing`, decides every write. The CLI, the MCP tools, and the web routes all ask it, and it returns whether the action is allowed and, if not, a reason in a sentence. Where the role comes from:

| Surface | Role |
|---|---|
| Org server, web routes and hosted MCP | The signed-in person's role on the knowledge base |
| Local web app (`serve web`) and the `acadus-kb` command line on a folder | None: the person acting may do everything, as on a personal knowledge base. A folder that several people share through git has no server to tell their roles apart, so each of them is treated as a maintainer; use the org server when roles matter |
| A turn started from the web | The signed-in person, checked before the turn starts |

On a shared knowledge base with a role:

| | reader | contributor | maintainer, owner |
|---|---|---|---|
| Read ideas, sessions, results, open proposals | yes | yes | yes |
| Create ideas, start sessions, speak in sessions, fork an idea | no | yes | yes |
| Record a result on an idea (`result add`, `result_record`) | no | yes, on any idea (the authors still decide the status it proposes) | yes |
| Edit a session's notes | no | people who spoke in it (nobody in a published transcript) | yes |
| `ideation authors map` | no | no | yes |
| Edit an idea (statement, type, title, status, links) | no | their own ideas; for others, an `ideation-edit` proposal is filed instead | yes |
| Add or remove grounding, edit notes | no | their own ideas only | yes |
| Contribute an idea to an upstream (`ideation contribute`, `idea_contribute`, the idea page) | no | their own ideas only | yes |
| Decide an `ideation-contribute` proposal (an idea another knowledge base sent) | no | no | yes |
| Accept or drop an `ideation-suggest` that its session lists | no | whoever spoke a person turn numbered at or before the last turn it cites (speaking later grants nothing); in a published transcript, only the person who published it | yes |
| Accept or drop an `ideation-suggest` with no session, or one its session does not list | no | no | yes |
| Accept or drop `ideation-ground`, `ideation-edit`, `ideation-status` | no | the idea's authors | yes |
| Drop (withdraw) your own `ideation-suggest` or `ideation-edit` | no | yes; the decision says "withdrawn by `<you>`" | yes |
| `proposals approve` and `reject`, and the Review page's Approve and Reject | no | no | yes (unchanged) |

"Their own ideas" means ideas where they are listed as an author. A person's `ideation-edit` proposal can be decided by an author or a maintainer, never by the person who filed it unless they are one. The assistant never counts as a speaker. A suggestion belongs to a session only when the session lists it in `suggested`; `idea_suggest` and `propose` with a `session` must cite turns the acting person spoke and then add the suggestion to that list, so nobody can attach a suggestion to a conversation they were not in. A personal knowledge base, or one with no role, allows everything to the person acting. Forking an idea creates a new idea that the forker authors and leaves the original untouched, so a contributor may fork any idea.

When a contributor edits, sets the status of, or links an idea they do not author, the web route refuses the direct change and files an `ideation-edit` proposal in its place (the CLI knows no role, so it never reaches this); the answer is `{"status": "filed", "proposal": ..., "note": ...}` and the note says so. Grounding and notes on someone else's idea are refused with the reason (an agent can still file `idea_ground`). The MCP tool `idea_edit` always files, whoever calls it, since an agent never changes an idea.

The `ideation-edit` patch is `{idea_id, base_version, base, changes}` where `base` holds the current value of every field the change touches (`statement`, `type`, `title`, `status`, `links`) and `changes` holds any of `statement`, `type`, `title`, `status`, `add_links` (`{idea, relation, version?}`), and `remove_links` (`{idea, relation?}`). The idea's page shows open ones under "Proposed changes" with Accept and Drop for those who may decide them, and the Review page shows them too. Accepting applies the changes through the same operations as a direct edit, so the version rules hold. Accepting is `obsolete`, with a note naming the fields, when any of those base values has changed since (for the statement and type that includes a later version), and the idea page marks such a proposal as out of date. Filing refuses what accepting would refuse: a link to a missing idea or to the idea itself, a link to remove that is not there, and a change that changes nothing. The proposer becomes an author (`how: edited`). A proposal whose filer is not a person (`mcp`, `ask`, `pipeline`, `ideation-extract`, `ideation-recheck`, or any name without `@` that the knowledge base does not know) never makes an author: the person who accepts becomes the version's `by` and an author, and the source is kept as `suggested_by` (suggestions) or `proposed_by` in the decision (edits).

### From a folder to the server

On a folder (the CLI, the local web app) no identity is checked, so every id recorded in a record is what its writer declared with `--user`, `ACADUS_USER`, or the repository's git email. Before hosting the folder on the org server, map each declared id to the person's sign-in email:

```sh
acadus-kb ideation authors map ada ada@example.org --plan   # counts what would change, writes nothing
acadus-kb ideation authors map ada ada@example.org
```

It rewrites, through the validation gate, every place a person is recorded, and prints how many records changed by kind:

- ideas: the `authors` entries (kept once when the new id is already there), the versions' `by`, `version_by`, `created_by`, `suggested_by`, `contributed_by`, and the `accepted_by` of grounding;
- sessions: the `participants` and the `speaker` of every turn, a transcript's `consent.by` (its publisher), and its `source.imported_by` and `source.mapped_by`;
- results: the `authors` and `created_by`;
- proposals, open and resolved: `created_by`, and a resolved proposal's `decision.by` when it has one (free text in a decision's note is left as written);
- pending transcripts in the private `transcripts/` folder: each `review.json`'s `imported_by`, the person ids in its speaker `mapping`, the `by` of each redaction, and `published.by`.

It matches the old id without regard to case. It changes only who is named: statements, versions, and what turns said are untouched, and the validator accepts a changed `by` or speaker for that reason. It is a maintainer's command (a folder counts as one).

### Authors

Every author carries `since` and `how`. The person who writes an idea down is `created`. Accepting a suggestion makes the acceptor an author (`accepted`) and also every person who spoke one of the turns the suggestion cites (`spoke`); a person who is both is listed once, as `spoke`. An accepted edit proposal adds its proposer (`edited`), and so does a direct change of the statement or type by someone who is not yet an author. An author who edits stays as they were. Each version entry keeps `by`, so who wrote each statement stays visible. The idea page lists the authors with how and when each became one, hides the controls a person may not use or disables them with the reason as a tooltip, and the session page shows Accept and Drop only to those who may decide a suggestion.

## Ids and links

A knowledge base that needs to be named from outside has an id, `[kb] id` in `acadus-kb.toml`: `kb-` and 26 characters of Crockford base32 from 128 random bits, for example `kb-01jb3k9x4q8m2r7t5v6w0y1z2a`. It names the knowledge base, never its folder, server, or slug, so it survives a move, a rename, and a clone.

- `acadus-kb extensions enable ideation` writes one when there is none. `init` does not, and a knowledge base that never enables ideation never gets one. `acadus-kb id` prints it (or `null` with a hint), `acadus-kb id --create` writes one anywhere, and nothing else in `acadus-kb.toml` changes. When the knowledge base is a git repository and `acadus-kb.toml` has no other uncommitted change, `id --create`, `id --reset`, and enabling ideation commit that file alone ("Give this knowledge base a stable id", or "... a new stable id" for a reset; enabling also commits the `[extensions]` line it just added). Otherwise they print that the file must be committed, because a mirror, the org server, and a clone read the id from the committed config. A config that declares `[kb]` in a form that cannot be edited safely (an inline table, dotted `kb.x` keys, a header with spaces or quotes) is left alone, and the message prints the id and says to add `id = "..."` under `[kb]` by hand. A file with CRLF line endings keeps them.
- A copy of a folder carries the same id. If the copy becomes its own knowledge base, run `acadus-kb id --reset` in it. `doctor` warns when this knowledge base and an upstream, or two upstreams, report the same id. A mirror carries its upstream's `acadus-kb.toml`, and the id is read from it when you ask. `acadus-kb upstreams` and `doctor` show an upstream's id only to a knowledge base that enables an extension or has an id of its own.

Two names cross systems:

| Name | Form | Short form |
|---|---|---|
| An idea version | `acadus-kb:<kb id>/<idea id>@<n>` | `<idea id>@<n>` inside one knowledge base |
| A plugin run | `acadus:<project>/<producer id>/<run id>` | none |

`<project>` is the name the plugin's project declares, `<producer id>` is the producer's id, and `<run id>` is the run record's file prefix, such as `calibration-2026-10-19T09-14-22-481`. Each side holds the other's name and never a copy of its record: the plugin stores which idea version a producer tests, and the knowledge base stores what a result means. `get` on an idea has `ref`, the long form of its current version when the knowledge base has an id and the short form when it has none.

## Contributing an idea

A group's ideas live in a shared knowledge base with ideation enabled. Your own ideas start in your personal knowledge base, which subscribes to the group's as an upstream ([federation.md](federation.md)). To put one of them into the group's knowledge base:

```sh
acadus-kb ideation contribute IDEA_ID --to hall --plan    # prints exactly what would be sent, sends nothing
acadus-kb ideation contribute IDEA_ID --to hall
acadus-kb contributions                                   # what you sent and what became of it
```

It goes the way a paper does ([teams.md](teams.md#contributing-and-reviewing-in-detail)): to a server (`url` upstream) as `POST <url>/api/contributions` with your token, or straight into a shared folder (`path` upstream) under its lock, as the person `--user EMAIL`, `ACADUS_USER`, or `git config user.email` names. The same action is the **Contribute** button on an idea's page (with "Show what would be sent"), `POST /api/x/ideation/ideas/ID/contribute` with `{to, plan?}`, and the MCP tool `idea_contribute` (contributor role; `plan` shows the payload). A hosted personal knowledge base contributes to a knowledge base on the same server through `POST /kb/<own>/api/contribute` with `kind: "idea"`, or from its idea page; the MCP tool says to use the web page there.

| Sent | Never sent |
|---|---|
| The type, title, and current statement, with its version, time, and author | Sessions, and the turn references in `sources` (a note says the idea was drawn from a conversation in your knowledge base) |
| Every earlier version: its number, type, statement, time, and author | Notes |
| The authors' ids | Suggested grounding that nobody accepted, and results |
| The accepted grounding on records of the upstream you send to, each becoming `local` there | Grounding on records of your own knowledge base or of a third one; `--plan` lists each with the reason |
| Where it came from: your knowledge base's id (when it has one), the idea's id, and its version | |

The core refuses the payload before ideation looks at it when it carries personal state (a key named `notes`, `reading`, and the like, or text with a `## Notes` heading) or is too large, the same rule as for papers. A statement that has a line starting with `## ` is refused as well, since a record's body is split on those headings. The receiving knowledge base accepts the kind only when it enables ideation; otherwise the contribution is refused with that reason.

At the other end it is an `ideation-contribute` proposal, filed only by the contribution path (an agent cannot file one through `propose`). Review shows its type, title, statement, versions, authors, and grounding. A maintainer approves or rejects it. Approving creates a **new** idea there, as a draft, with a fresh id and:

- the versions kept, so the new idea is at the version you sent and its history reads as yours;
- `contributed_by` (you), `contributed_at`, and `contributed_from` (`acadus-kb:<your kb id>/<idea id>@<n>`; without a knowledge base id the short form `<idea id>@<n>`, and a line in the notes says so);
- grounding checked again against the receiving knowledge base's own records with the same quote check as everywhere else: an entry that does not hold there is dropped and listed in the decision (`grounding_dropped`), and an entry that holds is accepted by the maintainer who approved;
- authors as sent, plus you.

Sending the same idea version again after it was approved is a no-op that names the idea it became; a newer version is a new contribution and a new idea.

After the approval and your next `acadus-kb pull`, your idea gets a link `{idea: <the new idea's id>, relation: contributed-as, layer: hall, version: <n>}`, once the mirror holds the new idea. The pull that does it is `acadus-kb pull`, the Pull button of the local web app (it runs the same command), or, on a hosted knowledge base, the Pull button, which links your idea from the upstream on the same server directly. An existing `contributed-as` link to that idea counts as the link (it gets the version when it has none), so the pull can run again safely. `acadus-kb ideation show` and the idea page show it with the upstream as its layer. Only a `contributed-as` link may name a layer (an upstream of your knowledge base); a link without one is local, as before, and any other relation with a layer is refused. `ideation link --layer UPSTREAM` writes one by hand, the validator checks that the layer is one of your upstreams, and an idea of an upstream is not checked for existence (the mirror may not hold it yet). Such a link is not an edge in the index, since the edge table has no layer.


## Reading a group's ideas

A snapshot carries the public record folders of every extension (`ideas/`, `sessions/`, and `results/` for ideation), and never a private one. A pull keeps those folders in the mirror only when the pulling knowledge base enables the extension, so a knowledge base that enables nothing stores, indexes, and refetches exactly what it did before. Enabling an extension after a pull changes what the mirror should keep, and the next pull fetches the snapshot again. The mirror is indexed with the extensions the pulling knowledge base enables, without editing the mirror's own `acadus-kb.toml`.

With upstreams, the ideas tool, `acadus-kb ideation list`, and the ideas list in the web UI read every layer unless told otherwise:

```sh
acadus-kb ideation list --layer hall        # only the group's ideas
acadus-kb ideation show IDEA_ID --layer hall
```

Each row carries its `layer`, the result says which `layers` it drew on, and the web list shows a layer badge and a layer filter. `get` on an upstream idea's id returns it with its `layer`, and `search`, `neighbors`, and `path` reach its node through the mirror's index. In an upstream idea, grounding on that upstream's own records shows that upstream as the layer (it is `local` inside the upstream). An idea of an upstream is read-only here. A personal knowledge base that holds no papers and enables only ideation lists the group's ideas this way, and its own next to them.

A mirror of a **personal** knowledge base holds none of its owner's private ideation content, the same rule as for paper notes: sessions are removed; an idea keeps its record with its `## Notes` emptied, its `sources` (the sessions and turns it came from) removed, and its suggested grounding removed; a result keeps its record with its `## Notes` emptied; and the resolved `ideation-suggest`, `ideation-edit`, and `ideation-ground` proposals, which quote conversations, are removed. A mirror of a shared knowledge base is kept as written. An extension sets this rule for its own folders and for its resolved proposals with `Extension.strip_personal(rel, text)`, which returns the text to keep or `None` to remove the file. A mirror also keeps an extension's folders only when the pulling knowledge base enables that extension, and reads of a layer never return the node kinds of an extension the reading knowledge base does not enable.

## Results

A result is what one or more runs showed about one version of an idea. It is `results/<id>.md`: frontmatter, a body rendered from it, and your `## Notes`.

```sh
acadus-kb ideation result add --tests idea-trust-calibration-probe-k3x5q2@2 --outcome supports \
    --statement "Calibration error fell by a third when uncertainty was shown." --run runs/calibration.json
acadus-kb ideation result list --idea idea-trust-calibration-probe-k3x5q2
acadus-kb ideation result show result-calibration-error-fell-by-third-nk2cvj
```

| Field | Meaning |
|---|---|
| `result_id` | `result-`, the first words of the statement, and six characters of a hash, fixed at creation |
| `tests` | `<idea id>@<n>`, the version of the idea that was tested. Required |
| `outcome` | `supports`, `contradicts`, `mixed`, or `inconclusive` |
| `statement` | What the result shows, in a person's words. A statement cannot start a line with `## ` |
| `runs` | One entry per cited run (below). At least one |
| `authors`, `created_at`, `created_by` | Who recorded it, and when |

Each run entry copies what makes the result checkable without the project:

| Field | Meaning |
|---|---|
| `ref` | `acadus:<project>/<producer id>/<run id>`. Required, and it must agree with the next three fields |
| `project`, `producer_id`, `run_id` | The parts of the reference. `producer_id` and `run_id` are required |
| `script`, `inputs` | What ran: the producer's script and its declared inputs, relative paths inside the project |
| `exit_code`, `at`, `duration_ms` | How and when the run ended |
| `timed_out`, `cancelled`, `failed` | Written only when true. `failed` is true exactly when the exit code is nonzero or the run timed out or was cancelled |
| `artifacts` | `{id, kind, path}` for each artifact the producer declares (`kind` is `figure` or `value`; `path` is relative, with no `..`) |
| `fingerprint` | `inputs_hash` (required), `outputs_hash` (artifact id to hash, kept here once; the body's table reads it, and every key must be a declared artifact), `produced_at_commit` (required, a full object id or null), `produced_at`, and `produced_dirty` |
| `env` | `python_version` and `deps_hash` of the run's environment, when the plugin recorded them |
| `in_git` | Written as `false` only for a project that is not under git |
| `runner`, `state` | From an `acadus-run/2` export, when present: `acadus-exp` or `built-in`, and the lifecycle state (`finished`, `failed`, or `cancelled`). `state` must agree with `failed` |
| `experiment_id`, `seed`, `params` | From an `acadus-run/2` export, when present: the experiment that started the run, its random seed, and its resolved parameters (written only when not empty, at most 20,000 characters as JSON) |
| `environment_identity` | From an `acadus-run/2` export, when present: `{kind, identity}`, for example `{kind: apptainer, identity: "image=sha256:..."}`. `kind` is `bare`, `venv`, `uv`, `conda`, `modules`, `docker`, `podman`, or `apptainer`, and `identity` is 1 to 1000 characters |
| `target` | From an `acadus-run/2` export, when present: the summary `{name, host: {kind}, scheduler: {kind}, environment: {kind}}`. It never holds an alias, host name, path, partition, or image |

A run entry from an `acadus-run/2` export also has two more keys in its `fingerprint`: `fingerprint_version` (`1` or `2`, which rules produced `inputs_hash`) and `patch_hash` (the hash of the uncommitted changes of a dirty run). All of these keys are written only when the export has them, so a result recorded from `acadus-run/1` exports has the same file as before.

With the fingerprint, anyone who holds the project at `produced_at_commit` can rerun the producer and compare the hashes. A run can be cited by several results, and a result can cite several runs (seeds, configurations).

**Reproducibility.** `get` and `result show` add a note to each run. A run from a clean tree at a recorded commit is reproducible from that commit. A run whose tree was dirty is allowed and says so ("produced with uncommitted changes on top of commit ..."). A run with no commit is marked "not reproducible from a commit". The commit is the full object id (40 hex characters, or 64 in a SHA-256 repository) and may be null only when `produced_dirty` is true or `in_git` is `false`; the validator refuses a null commit with neither, an abbreviated commit, and `in_git: false` together with a commit. For a run from an `acadus-run/2` export the note adds the environment identity, says for a dirty run that the patch hash identifies the uncommitted changes, and says which version of the fingerprint rules made the inputs hash. acadus-kb never recomputes an inputs hash (it copies the hashes the export carries), so a run with `fingerprint_version` 2 is never checked with the version 1 rules anywhere.

**Failed runs.** A run that exited with a nonzero code, timed out, or was cancelled is refused by `result add` and `result_record` unless you pass `--allow-failed-runs` (or `allow_failed_runs: true`). It is then stored with `failed: true` and shown as failed, and a result with any failed run files no status proposal. An `acadus-run/2` export also carries `run.state`. A `state` of `failed` or `cancelled` must go with a nonzero exit code, a timeout, or a cancellation, and any other state must not, so an export where they disagree is refused with a message that names `state` and `exit_code`, `timed_out`, and `cancelled`. `--allow-failed-runs` does not override that refusal.

**What is checked.** Every write through `acadus-kb` (the command, the `result_record` tool) checks the schema, that the outcome is one of the four, each run's reference against its parts, the fingerprint, a fresh render of the body, and the commit rule above. For a result that is new or changed against the file on disk it also checks that the idea exists and has that version, as the current version or in its `versions`. A result whose idea has gone since (a deleted file, a version a hand edit removed) is **orphaned** on read: `result list`, `result show`, `get`, and the idea's results list say `orphaned` with the reason, and nothing fails. This is the same rule as stale grounding.

**Which idea version.** `--tests` may be left out when the run exports name exactly one idea version in their `tests` list. When an export names an idea version, it must be the one `--tests` gives. When an export's `tests` names a knowledge base id, it must be this one's. An export that names only other knowledge bases is refused with a message naming both ids (this knowledge base's, or that it has none). When an export lists several knowledge bases, the entries for other knowledge bases are ignored.

**Status proposals.** Recording a result files an `ideation-status` proposal, with the result's id in its rationale, its evidence (`{paper_id: <result id>, kind: "result", quote}`), and its patch (`result`), and never sets the status itself:

| Idea status | Result outcome | Proposal |
|---|---|---|
| `draft` or `active` | any | `tested` |
| `tested` | `contradicts` | `revised` |
| anything else | any | none |

A person approves it with `ideation accept` (or `proposals approve`) or drops it. Because the result is in the patch, each result has its own proposal, and dropping one never suppresses the proposal of another result. Approving a proposal for a status the idea already has marks it obsolete. The evidence `kind` is owned by the extension (`Extension.evidence_kinds`): the validator looks up an evidence item without a kind, or with `paper`, as a paper, hands a `result` item to ideation's check (the result must exist), and refuses any other kind.

**In the index.** A result is a node of kind `result` (its label is the first line of the statement, its status the outcome, and `search` finds the statement), with an edge `tests` to its idea while that idea is in the index, so `neighbors` and `path` walk from an idea to its results. `get` on an idea lists its results (id, outcome, statement, version tested, run count, and the `orphaned` flag).

### The run export format

One JSON file per finished run, read by `acadus-kb ideation result add` and the tool `result_record`. There are two versions, told apart by `format`, and a result may cite runs of both.

| `format` | Schema | Written by |
|---|---|---|
| `acadus-run/1` | `schema/ideation/run-export.schema.json` | the Acadus plugin's built-in runner, before acadus-exp |
| `acadus-run/2` | `schema/ideation/run-export-2.schema.json` | acadus-exp and the plugin that conforms to it |

acadus-exp owns the format now. Its page `docs/run-format.md` specifies the run record, the fingerprint rules, and the `acadus-run/2` export, and its JSON Schema `acadus-run-2.schema.json` is the source of acadus-kb's copy (`run-export-2.schema.json`, whose `$comment` names the acadus-exp commit it was taken from). acadus-kb does not edit that copy; a change to the format arrives by replacing it. `acadus-run/2` is a superset of version 1: every v1 key keeps its name and meaning, and the new keys are described below.

Both schemas are copied into the knowledge base when ideation is enabled (and packaged in `acadus_kb/ideation/schema/`). Every export is validated against the schema its `format` names before it is mapped, and the error names the field (for example `producer.artifacts.1.kind: 'chart' is not one of ['figure', 'value']`). Any other `format` value is refused, and the message names the two values acadus-kb reads. A v2 export is checked with the rules of its own schema, which allows keys it does not name, so a later acadus-exp can add some.

The rest of this section shows an `acadus-run/1` export, which is also the base of version 2.

```json
{
  "format": "acadus-run/1",
  "project": "trust-study",
  "producer": {
    "id": "calibration",
    "script": "scripts/calibration.py",
    "inputs": ["data/sessions.csv"],
    "artifacts": [
      {"id": "calibration-error", "kind": "value", "path": "out/calibration.json", "selector": "$.error"},
      {"id": "calibration-plot", "kind": "figure", "path": "out/calibration.png"}
    ]
  },
  "run": {
    "run_id": "calibration-2026-10-19T09-14-22-481",
    "exit_code": 0,
    "timestamp": "2026-10-19T09:14:22.481Z",
    "duration_ms": 8120,
    "env_signature": {
      "python_version": "3.12.4",
      "interpreter_path": "/home/ana/.venv/bin/python",
      "deps_hash": "c0ffee11d00d"
    }
  },
  "fingerprint": {
    "producerId": "calibration",
    "inputsHash": "9f2b7c1e04a8d3f6",
    "outputsHash": {"calibration-error": "41d0a9c2b7e8f351", "calibration-plot": "77aa10be5c29d4e0"},
    "producedAtCommit": "3f1c9a7b52e04d8a6c1f90b3e7d2a4c58b6e0f19",
    "producedAtIso": "2026-10-19T09:14:30.002Z",
    "producedDirty": false
  },
  "tests": [
    {"kb": "kb-01jb3k9x4q8m2r7t5v6w0y1z2a", "idea": "idea-trust-calibration-probe-k3x5q2", "version": 2}
  ]
}
```

Names follow the plugin: the `producer` object uses the manifest's names, the `run` object uses `RunRecord`'s names unchanged (`run_id`, `exit_code`, `timestamp`, `duration_ms`, `env_signature`, `timed_out`, `cancelled`), and the `fingerprint` object uses `Fingerprint`'s camelCase names.

| Field | JSON type | Required | Null | If absent |
|---|---|---|---|---|
| `format` | string, exactly `acadus-run/1` | yes | no | refused |
| `project` | string | yes | no | refused |
| `producer.id` | string | yes | no | refused |
| `producer.script` | string, relative path | no | no | not recorded |
| `producer.inputs` | array of relative paths | no | no | none recorded |
| `producer.artifacts[]` | `{id, kind, path, selector?, format?}`; `kind` is `figure` or `value`; `path` is relative | no | no | no artifacts |
| `run.run_id` | string | yes | no | refused |
| `run.exit_code` | integer | no | no | 0 |
| `run.timestamp` | string (UTC, ISO 8601) | no | yes | not recorded |
| `run.duration_ms` | integer, 0 or more | no | yes | not recorded |
| `run.timed_out`, `run.cancelled` | boolean | no | no | false |
| `run.in_git` | boolean | no | no | true. `false` for a project that is not under git (then the commit is null) |
| `run.env_signature` | object `{python_version, interpreter_path, deps_hash}` | no | yes | not recorded. The interpreter path is never copied into a result |
| `fingerprint.producerId` | string, equal to `producer.id` | no | no | not checked |
| `fingerprint.inputsHash` | string | yes | no | refused |
| `fingerprint.outputsHash` | object from a declared artifact id to a hash | no | no | no output hashes. A key that is not a declared artifact is refused |
| `fingerprint.producedAtCommit` | the full commit id: 40 lower-case hex characters (64 for a SHA-256 repository) | yes | yes, only with `producedDirty: true` or `run.in_git: false` | refused. An abbreviated id is refused |
| `fingerprint.producedAtIso` | string | no | yes | not recorded |
| `fingerprint.producedDirty` | boolean | no | no | false |
| `tests[]` | `{kb?, idea, version}` | no | `kb` may be null | no idea version is named, and `--tests` says which |

A Kotlin serializer with `encodeDefaults = false` leaves out `exit_code` when it is 0, `producedDirty` when it is false, and `timed_out` and `cancelled` when they are false. That is allowed: an absent key means the default in the last column, which acadus-kb applies explicitly. Keys the schema does not name (the producer's `interpreter`, `args`, `env`, `cwd`, for instance) are allowed and ignored, so a later plugin can add some; a change to what the named keys mean is a new `format` value.

Limits and characters: a file is at most 1 MB (the exports of one `result_record` call together as well). `project`, `producer.id`, `producer.artifacts[].id`, and `run.run_id` are 1 to 128 characters of letters, digits, and `. _ : + -`, starting with a letter or digit (they go into the run reference `acadus:<project>/<producer id>/<run id>`, so no slash). A path is a relative path with forward slashes: no leading `/`, no drive letter, no backslash, and no `..` segment. There are at most 200 artifacts, 1000 inputs, and 100 `tests` entries.

acadus-kb maps these names to the result's in one function (`run_from_export`): `run_id`, `producer.id`, and `project` give the run `ref`; `producedAtCommit` becomes `produced_at_commit`, `inputsHash` becomes `inputs_hash`, `outputsHash` becomes `outputs_hash`, `producedAtIso` becomes `produced_at`, and `producedDirty` becomes `produced_dirty`. Each output hash is stored once, in the fingerprint, and the body renders the artifacts' hashes from it.

#### The acadus-run/2 additions

An `acadus-run/2` export has every key above (with `format` set to `acadus-run/2`) and these:

| Export key | Type | Becomes (in the run entry) |
|---|---|---|
| `run.runner` | `acadus-exp` or `built-in` | `runner` |
| `run.state` | `finished`, `failed`, or `cancelled` (`queued`, `running`, and `lost` runs are not exported) | `state`, checked against the failed rule (see Failed runs) |
| `run.experiment_id` | string, at most 128 characters | `experiment_id` |
| `run.environment_identity` | `{kind, identity}` | `environment_identity`, the same two keys |
| `run.target` | `{name, host: {kind}, scheduler: {kind}, environment: {kind}}` | `target`, the same summary |
| `run.params` | object | `params`, when not empty |
| `run.seed` | integer | `seed` |
| `fingerprint.fingerprintVersion` | `1` or `2` | `fingerprint.fingerprint_version` |
| `fingerprint.patchHash` | string, at most 256 characters | `fingerprint.patch_hash`, which a clean run must not have |
| `run.implementation` | `{id, plan, idea, base_commit, head_commit}` | `implementation`, the same five keys (see [The implementation behind a run](#the-implementation-behind-a-run)) |
| `run.repo` | relative path | not stored |

An export that came from a v1 record has `fingerprintVersion` 1, and acadus-kb keeps that value. An absent key stays absent in the entry. The result's body keeps its table as it was and adds one line under it for each run that has any of `experiment_id`, `environment_identity`, `target`, `params`, or `seed`, for example ``- `acadus:demo/train/train-2026-10-31T10-00-00-001`: experiment exp-lr-sweep; environment apptainer image=sha256:dddd...; target cluster (host ssh, scheduler slurm, environment apptainer); params {"lr":0.1}; seed 7``. Params are cut at 120 characters in the body; the frontmatter keeps them whole. `result show`, `get`, the web page of a result, and the trajectory's run entries show the same fields.

#### The implementation behind a run

An export may carry `run.implementation`, which acadus-exp adds when an implementation record of the project (`.acadus/implementations/<id>.json`, written by the Acadus plugin) stands behind the run's producer: the newest finished implementation that lists the producer and whose last commit is the run's commit or an ancestor of it. It has five keys, all required when it is present:

| Key | Meaning |
|---|---|
| `id` | `impl-<slug>-<6 characters>` |
| `plan` | The plan the implementation was built from (1 to 128 characters of letters, digits, and `. _ : + -`) |
| `idea` | `<idea id>@<n>`, or `acadus-kb:<kb id>/<idea id>@<n>`: the idea version the implementation was built for. It may differ from the version a result tests |
| `base_commit`, `head_commit` | Full commit ids (40 or 64 lower-case hexadecimal characters): the commit the work started from and its last commit |

acadus-kb stores the object in the run entry as `implementation`, checks the patterns above (a short commit id, an upper-case one, or an id that does not match is refused and the field is named), and never reads the project, so it cannot confirm that the commits exist. A run without it, and every `acadus-run/1` export, stores and renders as before. The body line of the run adds `implementation impl-... (plan ..., idea@n, <base>..<head>)` with the commits cut to 12 characters; `result show`, `get`, the web page of a result, and the trajectory show the same.

### Recording an experiment

`acadus-exp experiment export` writes one export per finished run and a bundle manifest, `bundle.json`, in the format `acadus-experiment-bundle/1` (acadus-exp owns it; `experiment-bundle.schema.json` is a copy with a `$comment` naming the source file and commit). It prints the command that records them as one result:

```sh
acadus-kb ideation result add --tests IDEA@N --outcome supports --statement "..." \
    --run exports/train-1.json --run exports/train-2.json --experiment exports/bundle.json
```

With `--experiment FILE` (and the optional `experiment` argument of `result_record`, the manifest's JSON object) the result gets an `experiment` block:

```yaml
experiment:
  id: lr-depth
  producer: train
  aggregate:
    metrics: [acc, loss]
    configurations:
      - {id: depth_2_lr_0_1, key: "depth=2,lr=0.1", params: {depth: 2, lr: 0.1}, run_ids: [train-1, train-2],
         metrics: {acc: {n: 2, mean: 3.5, std: 0.707, min: 3.0, max: 4.0}, loss: {...}}}
```

`std` is `null` for one value. `aggregate` is left out when the manifest has none, and the block then holds the id and the producer. The numbers are acadus-exp's; acadus-kb copies them and recomputes nothing. A configuration lists the ids of the runs it covers.

The manifest is checked against its schema, which names the field of the first problem, and these rules:

- Every cited run must carry `run.experiment_id` equal to the manifest's `experiment_id`. A run of another experiment, or with none, is refused.
- The runs cited must be exactly the runs the aggregate covers, so the numbers describe the runs the result cites. A bundle's `--run` list always meets this; citing fewer runs than the aggregate covers is refused.
- Limits: the manifest is at most 200,000 bytes, the aggregate at most 50 configurations and 50 metrics, and a configuration at most 50 runs (the limit of runs in a result). The tool refuses an `experiment` object over the same size.

The body of the result adds, under the runs table, the line `Experiment ``lr-depth``: aggregate over 8 runs in 4 configurations.` and a table with one row per configuration and metric (`Configuration`, `Metric`, `n`, `Mean`, `Std`, `Min`, `Max`; numbers to 6 significant digits). The table stops at 40 rows and says how many more the frontmatter holds. The validator checks that a stored block names the experiment of its runs and covers exactly them. A result recorded without `--experiment` has no block, whatever its runs' `experiment_id`.

## The trajectory

`acadus-kb ideation trajectory IDEA` and the tool `trajectory(idea)` list what an idea grew from and what became of it, in time order. They are read-only and cost nothing. Each event is `{at, kind, ...}`:

| `kind` | What it is |
|---|---|
| `version` | Each version of the idea with its type, statement, and author, at the time it was written |
| `grounding` | Each accepted grounding entry (target, layer, relation, evidence, and who accepted it), at its acceptance time |
| `session` | A conversation the idea came from, with the turns it cites (number, speaker, time), at the time of the first cited turn. `missing: true` when the session record is gone |
| `related-idea` | An idea it derives from (`direction: ancestor`) or that derives from it (`descendant`), following `derived-from`, `refines`, and `supersedes` in both directions to three steps (`depth`), at the time the other idea was created. Each idea appears once, whichever way it was reached, with every relation that connects it in `relations`. `depends-on` links are not followed |
| `code` | An implementation that stood behind runs of its results: its id, plan, the idea version it was built for (`idea_ref`), the base and head commits, the results that cite it, and the number of runs. One event per implementation (and commit range), from the `implementation` of the runs the idea's results cite, and none when no run has one. The project's git history is not available here, so the event is dated at the earliest `at` of those runs (the time of the result when none has a time), not at a commit time |
| `result` | A result that tests it, with its outcome, statement, the version tested, whether it is orphaned, its experiment (`{id, configurations, metrics}`, when the result has an `experiment` block), and its runs (reference, exit code, time, commit, dirty flag, whether it failed, and whether it is reproducible; for an `acadus-run/2` run also its experiment, environment, target, params, seed, patch hash, and implementation) |
| `status` | A status change that was proposed, from a resolved `ideation-status` proposal: its outcome (`approved` or `rejected`), the status proposed, the previous one, who proposed it, and the decision's note |

The events read as the idea's life: versions and grounding (literature and the idea), the `code` built for it, the runs and the `result` they gave, and the `status` it moved to. An idea with no accepted grounding adds the note `No grounding yet.`.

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

`ideation new`, `edit`, and `ground` apply at once. To file a proposal for a person to accept or drop, as an agent does through `idea_suggest`, `idea_edit`, and `idea_ground`, use the `suggest`, `propose-edit`, and `propose-ground` commands. They call the same code as the tools, so the validation, the patch, and the JSON result are the same, and they apply nothing:

```sh
acadus-kb ideation suggest --type hypothesis --title "Triage by risk" \
    --statement "Triage pull requests by estimated risk." --rationale "Two papers report it." \
    --grounding @grounding.json --user ada@example.org
acadus-kb ideation propose-edit IDEA_ID --rationale "Clearer." --statement "A clearer statement." \
    --add-link OTHER_IDEA_ID:refines
acadus-kb ideation propose-ground IDEA_ID CLAIM_ID --relation supports --evidence "A verbatim quote." \
    --rationale "The claim says so."
```

Each prints `Filed PROPOSAL_ID ...` and ends with the tool's JSON: `{"status": "success", "proposal": ID, "filed": true, "note": ...}`. `filed` is `false` when the same proposal was already decided, and `unverified_grounding` lists entries whose quote does not check today. `propose-edit` writes the proposal against the idea's current version and fills `base_version` and `base` itself. `--grounding` takes a JSON list of grounding entries, `@FILE`, or `@-` for stdin. The filer recorded on the proposal is the acting person (`--user`), so the person can withdraw it with `ideation drop`; the MCP tools record the source `mcp` instead. A command line has no role, so, as for the other writing commands, the person acting may file.

The commands are in [Commands](cli.md#ideation). `--user EMAIL` names who is acting; the default is `ACADUS_USER`, then the `user.email` of the knowledge base's git repository (never the placeholder `init` writes). With none of them the command asks for `--user` or `ACADUS_USER`; a login name is never recorded. Like `proposals approve`, the writing commands leave the git commit to you or to the next sync.

Four commands can call a model: `ideation say`, `ideation session recap`, `ideation transcript extract`, and `ideation transcript suggest-redactions --model`. Each has `--plan`, which prints the estimate and calls nothing. Every other `ideation` command, including `result add`, `trajectory`, and `check`, calls no model. The re-check after a sync is the one more place ideation spends on a model, and only when `[ideation] recheck` is on.

## In the web UI

`acadus-kb serve web` and the org server show an **Ideas** and a **Sessions** entry in the rail after the core ones, for a knowledge base that enables ideation. The views are one script, `ideation.js`, which the page loads only for such a knowledge base, with the core's own styles and a small stylesheet beside the script. Everything a role cannot do is left out of the page and refused by the server as well: readers read, and contributors write (see [Roles](#roles-in-the-web-ui)).

**Ideas** (`#/x/ideation/ideas`) lists every idea with its type, title, status, version, how many accepted grounding entries it has, and when it changed. An idea with none carries a red "no grounding" mark, and one with a stale entry a "stale" mark. The filters are type, status, author, and "stale only". **New idea** opens a form for a type, a title, and a statement.

![The ideas list](../../images/kb/ideation-ideas.png)

**An idea** (`#/x/ideation/idea/<id>`) shows the statement, the status control, and:

- the **grounding** as a table: the target linked to its record page in its layer (a claim opens its paper at the claim, a concept or challenge its own page), the relation, the quote with its location, who accepted it and when, and a **stale** or **unverified** mark with its reason. A layer badge appears as soon as one entry comes from an upstream. Suggested entries are listed dimmed. An idea with no accepted grounding says `No grounding yet.`, and one whose every entry is stale says `Every accepted grounding entry is stale.`;
- the **versions**, the current one first, each with its statement, type, author, and time;
- **links** to other ideas (a link whose idea has gone is marked missing) and **came from**, which links the session and each turn the idea was drawn from (`#/x/ideation/session/<id>?turn=n` highlights that turn);
- your **notes**, edited in place like the notes on a paper page.

![An idea with grounding and two versions](../../images/kb/ideation-idea.png)

![An idea whose grounding has gone stale](../../images/kb/ideation-idea-stale.png)

![An idea with no grounding](../../images/kb/ideation-idea-ungrounded.png)

**The trajectory** (`#/x/ideation/idea/<id>/trajectory`, the **Trajectory** button on an idea) lists what the [trajectory](#the-trajectory) returns as one time-ordered page: each version, the grounding that was accepted (a claim opens its paper at the claim), the conversation turns the idea came from, the ideas it derives from and led to (with their layer), each result with its outcome and runs (marked failed, dirty, or not reproducible), and the status changes that were proposed and decided. Every id is a link. Each result in an idea's **Results** section opens **a result** (`#/x/ideation/result/<id>`): the statement, the outcome, the version tested with its statement, and each run with its reproducibility note and its dirty or failed marks.

![The trajectory of an idea](../../images/kb/ideation-trajectory.png)

**Edit** changes the title, type, and statement. Before you save, the page says when the change makes a new version ("Changing the statement or the type makes version 3. Version 2 stays in the history below"); a new title alone keeps the version. **Fork** creates an idea with a `derived-from` link and no grounding. Adding grounding and links stays on the command line (`ideation ground`, `ideation link`) or comes from a conversation.

**Sessions** (`#/x/ideation/sessions`) lists conversations and starts one. **A session** (`#/x/ideation/session/<id>`) is the conversation: the turns in order, each person by name or id, and the assistant's replies with the same numbered citations as Ask (each `[[claim id]]` links to the claim, and the sources are listed under the reply). Under the person turn that produced them, the suggestions show the type, label, statement, and grounding with its quotes, and **Accept**, **Edit and accept** (an inline form for the type, label, and statement), and **Drop**. What the extraction dropped for a turn is listed under it with the reasons (grounding whose quote the target does not hold, a target the fact pack did not contain, an item dropped or accepted earlier). On a shared knowledge base the page says: "Every reader of this knowledge base can read this session and its suggestions." A suggestion whose grounding was dropped says so on its card.

![A conversation with suggestions under the turn that produced them](../../images/kb/ideation-session.png)

The input box sends a turn on **Say** (or cmd or ctrl and enter). The page shows your turn at once, then streams the reply with the tools it calls, and draws the session again when the turn ends, so the suggestions appear under your turn. The box is disabled, with the reason beside it, while a turn is in progress in the session and when your role cannot write.

Ideation suggestions are proposals, so they also appear on the core **Review** page, with a readable summary above the patch: the type, label, statement, grounding with quotes, and a link to the session and turn.

![An ideation suggestion on the Review page](../../images/kb/ideation-review.png)

### Roles in the web UI

The routes are under `/api/x/ideation` ([JSON API](web-ui.md#json-api)) and every write calls the function the command line calls, with the signed-in person as the actor. The extension has 35 routes. The role is the minimum the org server's gate asks for; the [sharing rules](#sharing-and-roles) inside each operation can narrow it. A route with no role answers 403 on the org server.

| Route | Role | What it does |
|---|---|---|
| `GET /ideas` | reader | The ideas, with filters `type`, `status`, `author`, `about`, `stale`, `layer`, and `limit` |
| `POST /ideas` | contributor | Creates an idea |
| `GET /ideas/<id>` | reader | One idea, with `can`, the open `proposed_changes`, and `layer` for an upstream's idea |
| `PUT /ideas/<id>` | contributor | Edits the title, type, or statement; the answer says whether the version moved. For someone who does not author the idea it files an `ideation-edit` proposal and answers `status: filed` |
| `PUT /ideas/<id>/status` | contributor | Sets the status (a proposal for someone who does not author the idea) |
| `POST /ideas/<id>/ground` | contributor | Adds grounding (`replace` is accepted) |
| `POST /ideas/<id>/unground` | contributor | Removes the grounding for a target |
| `POST /ideas/<id>/link` | contributor | Adds a link (`remove` unlinks) |
| `POST /ideas/<id>/fork` | contributor | Creates an idea that derives from this one |
| `POST /ideas/<id>/contribute` | contributor | Contributes the idea to an upstream (`to`, `plan`); its authors and the maintainers only |
| `PUT /ideas/<id>/notes` | contributor | Sets the idea's `## Notes`; its authors and the maintainers only |
| `GET /ideas/<id>/trajectory` | reader | The idea's [trajectory](#the-trajectory) |
| `GET /results` | reader | The results, with filters `idea` and `limit` |
| `GET /results/<id>` | reader | One result with each run's reproducibility note |
| `GET /sessions` | reader | The sessions, newest first |
| `POST /sessions` | contributor | Starts a session (`kind: "group"` for a group session) |
| `GET /sessions/<id>` | reader | All turns, each suggestion's state and decision, the drops recorded for each turn, `turn_records`, `in_progress`, `closed`, `my_notes`, and a digest |
| `GET /sessions/<id>/state` | reader | The number of turns, `closed`, `in_progress`, and the digest, for polling |
| `POST /sessions/<id>/say` | contributor | Starts a [turn](#a-turn) and answers `{"id": ...}` for the stream; calls a model |
| `PUT /sessions/<id>/notes` | contributor | Sets the session's `## Notes`; people who spoke in it and the maintainers only |
| `PUT /sessions/<id>/my-notes` | reader | Your own private notes on a session (empty text clears them) |
| `POST /sessions/<id>/recap` | contributor | Writes a recap (`plan: true` answers with the estimate); calls a model |
| `POST /sessions/<id>/close`, `POST /sessions/<id>/reopen` | contributor | Closes or reopens a session; a maintainer, or the person who started or first spoke in it |
| `GET /suggestions` | reader | The open ideation proposals, each with `can` |
| `POST /suggestions/<id>/accept` | contributor | Accepts a proposal (optional `label`, `statement`, `type`) |
| `POST /suggestions/<id>/drop` | contributor | Drops a proposal |
| `GET /transcripts` | contributor | The unpublished transcripts you may review |
| `POST /transcripts` | contributor | Uploads a transcript (an upload route taking `file`, `title`, `format`) |
| `GET /transcripts/<id>` | contributor | A transcript's turns, mapping, redactions, and suggestions |
| `PUT /transcripts/<id>/map` | contributor | Maps a speaker label |
| `POST /transcripts/<id>/redact` | contributor | One redaction step |
| `POST /transcripts/<id>/suggest` | contributor | The model redaction pass (`plan: true` answers with the estimate); calls a model and needs `transcript_redact_model = true` |
| `POST /transcripts/<id>/publish` | contributor | Publishes the transcript as a session |
| `POST /transcripts/<id>/discard` | contributor | Deletes the unpublished transcript |

The transcript routes are at the contributor role even for reading, since a transcript holds raw meeting text. The rule that only the importer and the maintainers may review one is enforced inside the operations, and a refusal answers 400 with the reason. There is no route that records a result or extracts ideas from a transcript: the CLI and the tools do those.

A write that an operation refuses answers 400 with its message, and so does a write the [roles](#sharing-and-roles) do not allow that person (the route's own role check answers 403 first). `GET /ideas/<id>`, `GET /sessions/<id>`, and `GET /suggestions` carry a `can` object (`{allowed, reason}` per action) that the page uses to hide and disable controls, and `GET /ideas/<id>` lists the open `proposed_changes`. On the org server, the change is committed to the knowledge base's repository like any other write made in the server, and the audit log records who and which record, never the text.

`POST /sessions/<id>/say` starts the turn in the background and answers `{"id": ...}`; the page reads `GET /api/stream/<id>`, the stream Ask uses. The events are the reply's `text` deltas, `tool_use`, `tool_result`, `notice`, and `final`, the reply's own end as `reply_result` (or `reply_error`), and then one `ideation` event with the turn's result (`status`, `reply`, `suggested`, `dropped`, `notes`, `cost_usd`), which ends the stream. On the org server only the person who started the turn can read the stream, a maintainer included, and the turn runs on the server's provider within `limits.ask_budget_usd` and `jobs.max_concurrent_asks`, as Ask does.

## From an agent

The MCP server and Ask add these tools for a knowledge base that enables ideation, and an instruction paragraph that explains ids, versions, statuses, grounding, sessions, results, and transcripts. The extension registers fourteen tools. Five are read-only and need the reader role, and Ask may call four of them (`transcripts` is not offered to Ask). The other nine need the contributor role. Three of them call a model and are marked paid: on the org server a paid tool needs the server's model key and takes one of the `jobs.max_concurrent_asks` slots, and its budget is held to `limits.ask_budget_usd`.

| Tool | Role | Ask may call | What it does |
|---|---|---|---|
| `ideas` | reader | yes | Lists ideas, newest change first. Filters: `type`, `status`, `author`, `about` (a concept slug), `stale`, and `limit` (default 50); with upstreams also `layer` |
| `sessions` | reader | yes | Lists conversation sessions, newest first, with participants and counts. `get` on a session id returns its turns and suggestion statuses |
| `results` | reader | yes | Lists results, newest first, with the idea and version each tests, its outcome, statement, run count, and `orphaned`. Filters: `idea` and `limit` (default 50). `get` on a result id returns it with each run's reproducibility note |
| `trajectory` | reader | yes | The time-ordered events of an idea: versions, grounding, sessions, related ideas, results, and decided status proposals |
| `transcripts` | reader | no | Lists the meeting transcripts waiting for review (id, title, state, counts, importer), never any text. A contributor sees only their own, a maintainer sees all |
| `idea_suggest` | contributor | no | Files an `ideation-suggest` proposal: `type`, `label` (the title), `statement`, `rationale`, and optionally `grounding` entries, `session`, and `turns`. The whole patch is checked before it is filed. The argument is `label` because the tool schema tidy drops a property named `title`. The result lists grounding entries whose quote does not check today |
| `idea_ground` | contributor | no | Files an `ideation-ground` proposal: `idea_id`, `target`, `relation`, `evidence`, `rationale`, and optionally `layer` (local or a configured upstream), `location`, and `target_kind` |
| `idea_edit` | contributor | no | Files an `ideation-edit` proposal for an author or a maintainer to accept: `idea_id`, `rationale`, and any of `label` (the title), `statement`, `type`, `status`, `add_links`, `remove_links`. It never changes the idea. A change to the statement or type is refused at acceptance when the idea has moved to a later version |
| `idea_contribute` | contributor | no | Contributes an idea to an upstream (`idea_id`, `to`, `plan`); see [Contributing an idea](#contributing-an-idea) |
| `session_new` | contributor | no | Starts a session titled `label` for the acting user; `group` true starts a [group session](#group-sessions) |
| `session_say` | contributor, paid | no | Runs a [conversation turn](#a-turn) for the acting user and returns the reply, the filed suggestions, what was dropped, and the cost |
| `session_recap` | contributor, paid | no | Writes a [recap](#group-sessions) of a session (`session`, `plan`); `plan` true returns the estimate and calls no model |
| `result_record` | contributor | no | Records a result from run exports: `tests` (`<idea id>@<n>`, or empty when the exports name exactly one), `outcome`, `statement`, and `runs`, a list of `acadus-run/1` or `acadus-run/2` objects; `allow_failed_runs` accepts failed runs. Files an `ideation-status` proposal when the result earns one and never changes a status. The result is `{status, result, status_proposal}`, or a failure with the reason |
| `transcript_extract` | contributor, paid | no | Files `ideation-suggest` proposals from a published transcript session (`session`, `plan`, `budget_usd`); see [Drawing ideas out of a transcript](#drawing-ideas-out-of-a-transcript) |

`get` is a core tool: on an idea id it returns the frontmatter, the current version, every earlier version, the `grounding` (accepted entries, each with the target's label, kind, and layer, and `stale` with a reason, or `verified: false` when the layer cannot be read), the `suggested_grounding`, the links with their titles (`missing: true` for one whose idea has gone), `grounded`, `ref` (the idea version's link, see [Ids and links](#ids-and-links)), and `results`. There is no separate `idea` tool.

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
