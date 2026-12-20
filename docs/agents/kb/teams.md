---
title: Teams and organizations
order: 520
description: How groups, roles, and shared knowledge bases fit together on an org server, with an example organization.
section: Literature
---

A research organization can run one acadus-kb server (see
[The org server](server.md)) and keep knowledge bases there for the whole
organization, for each division and team, for a project, and for any
person who wants a hosted personal one. This page explains how people,
groups, knowledge bases, and roles fit together, with an example.

## The model in plain terms

- Everyone signs in with their work email. The server only lets in the
  email domains it is configured for.
- People belong to **groups**. A group can sit inside another group, so
  groups follow the organization chart: a division contains teams, a team
  contains projects. Membership is direct: being in a project group does not
  make you a member of the team above it.
- A **knowledge base** on the server has a short name (its slug, such as
  `hall`), a kind, and a list of grants.
- A **grant** gives a role on one knowledge base to a person, to a group, or
  to the whole organization (`org`).
- A grant to a group reaches everyone in that group **and everyone in the
  groups below it**. It never reaches upward: a grant to a project does not
  reach the rest of the team.
- When several grants apply to you, the highest role counts.

The four roles, from least to most:

| Role | In plain terms |
|---|---|
| reader | Can read, search, ask questions, and keep their own reading list and notes on it |
| contributor | Can also suggest additions: papers, concepts, proposals |
| maintainer | Can also accept or reject suggestions and run the pipeline (sync, re-card, heal) |
| owner | Can also decide who has access, where the knowledge base is backed up, and delete it |

Server admins can do everything everywhere.

## Vocabulary across knowledge bases

Each knowledge base keeps its own vocabulary. A team that subscribes to the
organization's knowledge base does not merge with it. It records, concept by
concept, whether its own entry is the same as, close to, broader than,
narrower than, or related to an entry of the organization's, and a maintainer
approves each suggested mapping. The shared knowledge base is the hub and each
team's is a spoke. See [Vocabulary across knowledge bases](vocabulary.md).

## What stays private

On a **shared** knowledge base, each person's reading status (unread,
skimmed, reading, read), priorities, personal notes, and focus concepts are
theirs alone. They are stored per person on the server and never written to
the knowledge base's files, so nobody else sees them through the web UI, a
search, an SQL query, a download, the git history, or the audit log. A
paper's `## Notes` section in a shared knowledge base holds **team notes**,
which every reader sees.

A **personal** knowledge base keeps that state in its files, as on your own
machine. A hosted personal knowledge base therefore has one person on it,
its owner.

## Ideation on a shared knowledge base

When a shared knowledge base enables the ideation extension, contributors create ideas and sessions and edit the ideas they author, a change to someone else's idea goes to that idea's authors as a proposal, and maintainers do everything. See [Sharing and roles](ideation.md#sharing-and-roles) for the full table.

A group can also keep [group sessions](ideation.md#group-sessions), where any contributor may speak and one turn runs at a time, and publish [meeting transcripts](ideation.md#meeting-transcripts) as sessions after a review. A subscriber's mirror holds the group's `ideas/`, `sessions/`, and `results/` only when the subscribing knowledge base enables ideation as well ([What the mirror keeps](federation.md#what-the-mirror-keeps)). A personal knowledge base that others subscribe to publishes none of its sessions, notes, or suggested grounding.

## An example organization

Take a research organization with several groups. The server's
groups mirror the organization chart:

```
research                      the whole research division
├── se-research               software engineering research
│   └── hall                   the HALL team
│       └── hall-copilot-study a project inside HALL
└── ml-research               machine learning research
    └── ml4se                 the ML4SE team
```

The people:

| Person | Direct member of |
|---|---|
| alice | `hall` (she also maintains the HALL knowledge base) |
| bob | `hall-copilot-study` |
| carol | `ml4se` |
| dave | `research` |
| erin | nothing (an email outside the allowed domain cannot sign in at all) |

The knowledge bases and their grants:

| Knowledge base | Kind | Grants |
|---|---|---|
| `research-commons` | shared | `org`: reader; alice: maintainer |
| `hall` | shared | group `hall`: contributor; alice: maintainer |
| `hall-copilot-study` | shared | group `hall-copilot-study`: contributor; group `se-research`: reader |
| `ml4se` | shared | group `ml4se`: maintainer |
| `u-alice` | personal | alice: owner |

What each person gets:

| | research-commons | hall | hall-copilot-study | ml4se | u-alice |
|---|---|---|---|---|---|
| alice | maintainer | maintainer | reader | none | owner |
| bob | reader | contributor | contributor | none | none |
| carol | reader | none | none | maintainer | none |
| dave | reader | none | none | none | none |

Why:

- Everyone who can sign in reads `research-commons` through the `org` grant.
- bob is in `hall-copilot-study`, which sits below `hall`, so the grant to the
  `hall` group reaches him: he contributes to `hall`.
- alice is in `hall`, which sits below `se-research`, so the `se-research`
  grant on `hall-copilot-study` makes her a reader there. The project's
  contributor grant is for the project group, and it does not reach up to
  her.
- dave is a member of `research` itself. Grants to groups below it (`hall`,
  `ml4se`) do not reach him, because grants only flow downward.
- A KB someone cannot read does not exist for them: its address answers
  "not found", exactly like a KB that was never created.

Setting this up with the admin CLI:

```sh
acadus-kb server group add research
acadus-kb server group add se-research --parent research
acadus-kb server group add hall --parent se-research
acadus-kb server group add hall-copilot-study --parent hall
acadus-kb server group add ml-research --parent research
acadus-kb server group add ml4se --parent ml-research

acadus-kb server group add-member hall alice@example.org
acadus-kb server group add-member hall-copilot-study bob@example.org
acadus-kb server group add-member ml4se carol@example.org
acadus-kb server group add-member research dave@example.org

acadus-kb server kb create research-commons --name "Research commons"
acadus-kb server grant add research-commons reader --org
acadus-kb server grant add research-commons maintainer --user alice@example.org

acadus-kb server kb create hall --name HALL --owner roham@example.org
acadus-kb server grant add hall contributor --group hall
acadus-kb server grant add hall maintainer --user alice@example.org

acadus-kb server kb create hall-copilot-study --name "HALL Copilot study"
acadus-kb server grant add hall-copilot-study contributor --group hall-copilot-study
acadus-kb server grant add hall-copilot-study reader --group se-research

acadus-kb server kb create ml4se --name ML4SE
acadus-kb server grant add ml4se maintainer --group ml4se

acadus-kb server kb create u-alice --kind personal --owner alice@example.org
```

Changes apply on the next request: when bob leaves the project
(`server group remove-member hall-copilot-study bob@example.org`), his next
request to `hall` and `hall-copilot-study` answers "not found"; he still reads
`research-commons`.

## Bringing an existing knowledge base

A person who has built a knowledge base on their laptop can have an admin
import it as the team's:

```sh
acadus-kb server kb create hall --from-folder /imports/alice-kb --owner alice@example.org
```

The server clones the folder, converts it to a shared knowledge base, and
moves alice's reading status, notes, and focus concepts into her private
rows on the server, so the team sees the records and alice still sees her
own reading list. The folder on disk is left as it was.

The import starts the hosted knowledge base with a fresh git history, so
the commits that held alice's notes before the conversion never reach the
team or the git export.

## Day to day

### Opening a knowledge base

Sign in at the server's address. The first page lists the knowledge bases
you can open and your role on each; your reading list and notes stay yours
in all of them.

![The knowledge base switcher](../../images/kb/server-switcher.png)

A knowledge base opens in the same web UI as on your laptop
([web-ui.md](web-ui.md)). The rail shows who you are signed in as, your role
there, and a switcher to your other knowledge bases. Buttons your role
cannot use are not shown.

### Reading and notes

Marking a paper read, skimmed, or reading changes your own list only: bob
can be halfway through a paper alice has finished, and each sees their own
status in Papers, Today, and the reading queue.

A paper in a shared knowledge base has two notes sections. **Team notes**
are for everyone who reads the knowledge base, for example what the reading
group concluded; maintainers edit them. **My notes** are yours alone; no
other person, search, download, or log shows them.

![A paper with team notes and my notes](../../images/kb/paper-notes.png)

### Adding papers and running the pipeline

Contributors drop PDFs, DOIs, or arXiv ids on the Drop page; the server adds
them as a job, on the server's model key. Maintainers also retry papers
without full text, heal one paper with a PDF or a DOI, promote candidates,
and decide proposals in Review. Jobs on one knowledge base run one after
another; a second waits and the page says so.

### Contributing and reviewing

A contributor sends a paper, a concept, or a challenge from their own
knowledge base to a shared one; a maintainer of the shared knowledge base
approves or rejects it on the Review page. Nothing arrives without that
decision. Details and every flag are in
[Contributing and reviewing](#contributing-and-reviewing-in-detail) below.

### Reusing each other's cards

A card costs a model call, and the first person to card a paper pays. The
server keeps every card in one cache, so a paper that any team carded is not
paid for again by another. Take two teams with different vocabularies:

- alice, who maintains `hall`, adds a paper. The server-run job cards it, and
  publishes the card with alice as the producer.
- carol, who maintains `ml4se`, adds the same paper. The job finds the card in
  the cache, checks its quotes against the text carol's knowledge base fetched,
  and writes it with no model call.

Each knowledge base resolves the card against its own registry. `ml4se` has a
concept "Reliance calibration" that the card's "Trust calibration" resolves
to; `hall` has no such concept, so there the candidate waits in pending. The two
knowledge bases share nothing but the card. The ledger records that alice paid
and that carol saved the same amount.

When the second paper is another version of the first (an arXiv v3 of a v1, a
journal version of a preprint), the cache finds the first card as a near hit and
shows what differs: how many of its quotes are in the new text, how alike the
texts and titles are, who carded it and when. Decide on the Drop page before you
run the sync, on the paper's Source panel, or in Review: reuse the card, card
it fresh, or mark a different paper.

![A near hit on the Drop page](../../images/kb/near-hit-drop.png)

Everyone who signs in can see that a paper has been carded, its title and
authors, who paid, and with which model. A team whose papers must not be
listed turns publishing off for its knowledge base with `cache.publish = false`.
Reading status and notes are never part of a card. [paper-cache.md](paper-cache.md)
has the details and [server.md](server.md#the-ledger) the ledger.

### Asking questions

Ask answers from the knowledge base with the tools your role allows, on the
server's model. Your questions and answers are kept for you; others do not
see them.

### Tokens and agents

Tools that reach the server (the CLI, MCP clients such as Claude Code and
Codex, scripts) authenticate with a personal access token. Each person
creates their own on the "My tokens" page, optionally limited to one
knowledge base and to reading only, and every token expires. The token is
shown once.

![My tokens](../../images/kb/tokens.png)

With a token, an agent reads a knowledge base over MCP at
`/kb/<slug>/mcp` and works as you: it sees your reading list and notes, and
proposals it files carry your name. See [server.md](server.md#mcp) for the
commands. Revoking a token, leaving a group, or losing a grant takes effect
on the next request.

### For admins

The admin pages mirror the admin CLI: users, groups with their parents and
members, hosted knowledge bases, grants, and the audit log.

![Groups](../../images/kb/admin-groups.png)

![Grants on one knowledge base](../../images/kb/admin-grants.png)

## Contributing and reviewing in detail

### Sending

Your knowledge base subscribes to the shared one first
([federation.md](federation.md)): an `[[upstreams]]` entry with the server's
address and the variable that holds your personal access token, or with the
path of a shared folder. Then:

```sh
acadus-kb contribute paper pan2024losttranslation-crf7kd --to hall --plan   # prints what would be sent, sends nothing
acadus-kb contribute paper pan2024losttranslation-crf7kd --to hall
acadus-kb contribute paper pan2024losttranslation-crf7kd --to hall --team-notes --pdf ~/papers/pan2024.pdf
acadus-kb contribute concept calibrated-trust --to hall
acadus-kb contribute challenge over-reliance-on-assistants --to hall
acadus-kb contributions                     # what you sent and what became of it; --to hall for one upstream
acadus-kb ideation contribute IDEA_ID --to hall --plan   # an idea, when the extension is enabled in both knowledge bases
```

To a server (`url` upstream) the contribution goes to
`POST <url>/api/contributions` with your token, and the server files it as
you; you need the contributor role there. To a shared folder (`path`
upstream) it is filed straight into that folder under its lock, as the
person `--user EMAIL`, `ACADUS_USER`, or `git config user.email` names. A
hosted personal knowledge base contributes from the server itself
(`POST /kb/<own>/api/contribute`), to a shared knowledge base on the same
server where its owner has the contributor role.

What a paper contribution carries, and nothing else:

| Sent | Kept in your knowledge base |
|---|---|
| The work ids (DOI, arXiv, OpenAlex, Semantic Scholar, URL), title, authors, year, venue, link, and abstract | Your reading status, priority, and the dates in your `reading` block |
| The card: summary, method, limitations, conclusions, claims, and the concept, challenge, and related-work candidates, each with its quote and location, plus the text hash, card version, and model it was made with | Your notes, unless you pass `--team-notes` |
| Your notes on the paper, only with `--team-notes`; they become the paper's team notes there, which every reader sees | Your focus concepts |
| Your PDF, only with `--pdf FILE` | Tags, the Zotero item key, and the PDF's file hash, which belong to your library |
| | The links, claim links, and "What's new here" your knowledge base computed |

An idea is the one kind that an extension adds (`ideation`, enabled in both
knowledge bases):

| Kind | Sent | Kept in your knowledge base | Becomes |
|---|---|---|---|
| `paper` | Metadata and card, notes with `--team-notes`, a PDF with `--pdf` | Reading state, notes, tags, links | A paper, through intake |
| `concept`, `challenge` | Label, aliases, definition, parents or scope | Links made in your knowledge base | A registry entry; your next pull maps it |
| `idea` | Type, title, current and earlier statements with versions, authors, accepted grounding on the upstream's own records | Sessions and turn text, notes, suggested grounding, results, grounding on other records | A new draft idea with `contributed_by`, `contributed_at`, `contributed_from`; your next pull links yours to it |

The receiving knowledge base accepts an idea only when it enables ideation, and
refuses a payload with personal state before ideation reads it. See
[Contributing an idea](ideation.md#contributing-an-idea).

When a paper cache is configured ([paper-cache.md](paper-cache.md)), the card
is published to it before it is sent, so the shared knowledge base and
everyone else can reuse it. A concept or challenge carries its label,
aliases, definition, and its parents (for a challenge, the concepts it is
about), each by label and, when one of your `exactMatch` mappings names it,
by the shared knowledge base's slug.

Sending the same paper again while your first contribution waits is a no-op
that names the open proposal. A contribution that was rejected is not filed
again unchanged; change it (for example add `--team-notes`) and it is a new
one.

### Reviewing

Review lists each contribution with who sent it, the record (title,
authors, ids, the model that made the card), its claims with their quotes,
the concepts and challenges it links, the team notes it shares, and what
approving does about the card:

| Tag | What approving does |
|---|---|
| card reused, quotes checked | The contributor sent the PDF. Its text becomes this knowledge base's own, every quote is checked against it, and the card is reused for no model call; a card whose quotes are mostly missing is not reused, and the next sync cards the paper |
| card reused, quotes as sent | This knowledge base has no text of the paper yet. The card is reused with the contributor's quotes, and the record says so: `extraction.text_source: contributed` and `reused.trusted_quotes: true` on the card's stage record. The next sync fetches the text through the usual ladder; once it has it, the quotes are checked against it, and a different text goes through the check for a changed text that `card.on_text_change` sets ([paper-cache.md](paper-cache.md#your-own-card-when-the-text-changes)) |
| card to pay for, about $X | The card was made with another card prompt or schema, or there is none. The paper is added without a card and the next sync cards it, at about the cost shown |
| keeps its own card | The paper is already here (same DOI, arXiv id, OpenAlex or Semantic Scholar id, or the same title, first author, and year). Approving adds the ids it lacks and appends the shared team notes, marked with who sent them and when; it never makes a second record |

![A contributed paper on the Review page](../../images/kb/review-contribution.png)

Approving a paper runs it through intake (a likely duplicate becomes a
`dedupe-papers` proposal, as for any new paper), resolves its concept and
challenge candidates against this knowledge base's vocabulary, and passes
the validation gate. Approving a concept or challenge adds it to the
registry with the contributor's definition, under the parents that exist
here; when none of them does, the maintainer picks one (`acadus-kb proposals
approve ID --target SLUG`, or the picker on the Review page). Approving
never calls a model or the network. On the org server, taking a contributor's
card is a reuse in the server's [ledger](paper-cache.md#the-servers-ledger):
a `reused` row for the maintainer who approved, in the approving knowledge
base, with the saving and the contributor as the card's producer.

A record that arrived by contribution carries `contributed_by` and
`contributed_at`, and its page says so:

![A paper's page with its attribution](../../images/kb/paper-attribution.png)

### Following up

`acadus-kb contributions` asks each upstream for the status of what you sent
(`queued`, `open`, `approved`, `rejected`, `obsolete`), with what an approved
one became and the maintainer's note. On the server, Review shows the same
list as "My contributions":

![My contributions on the Review page](../../images/kb/my-contributions.png)

When a concept or challenge of yours is
accepted, your next `acadus-kb pull` writes an `exactMatch` mapping from your
entry to the new one ([vocabulary.md](vocabulary.md)), with
`semapv:ManualMappingCuration` and you as its author; on a hosted knowledge
base the Pull button does the same. An approved idea links your idea to the
new one after your next pull, from `acadus-kb pull` or the web Pull button, on a hosted knowledge base too
(a `contributed-as` link with the upstream as its layer, shown on your idea's page).

A contribution that reaches the server while a job runs on that knowledge
base waits as `queued` and is filed when the job ends, or when the server
starts again after a restart.

### What stays private, precisely

- A contribution is built from your record after the reading block,
  `added_at`, and the notes are removed (`personal.strip_personal`), and
  only the fields in the table above are copied out of it. Your notes are
  sent only with `--team-notes`, and `--plan --team-notes` prints their
  exact text first.
- Every payload is checked again where it arrives, by the same code on a
  server and in a shared folder. A payload with a key named `reading`,
  `read_at`, `priority`, `added_at`, `notes`, `personal_notes`, `my_notes`,
  `overlay`, `focus`, or `focus_concepts` at any depth, with text that holds a
  YAML `reading:` block or a `## Notes` heading, with a field the format
  does not name, or above the size caps is refused (400 or 413) and nothing
  of it is stored.
- The server keeps the checked payload only while it waits for a running
  job. Once filed, the proposal in the shared knowledge base is the one copy,
  and like every proposal it is in that knowledge base's git history, its
  snapshot, and its export.
- The audit log records each contribution as ids and a kind (received,
  filed, approved, rejected, refused); never a record, a card, a title, or
  notes.
- What every reader of the shared knowledge base can see: your email as the
  contributor, on the proposal and on the record, and the team notes you
  chose to share.
- `tests/test_server_contributions.py::test_full_leak_audit_contribution_without_team_notes`
  contributes a paper with notes and a reading block over HTTP and checks
  that neither appears in any table of the server's database, the shared
  knowledge base's folder, its git history, the snapshot, the git export,
  the audit log, or the job logs.

## Tested scenario

`tests/test_org_scenario.py` runs this page's example organization end to end,
on SQLite and on Postgres, every time the test suite runs. It starts
`acadus-kb serve server` as a separate process in `oidc` mode against a local
OpenID Connect issuer, so people sign in through the real redirect and callback
flow, and every model call goes to a scripted OpenAI-compatible endpoint on a
local port. The org differs from the example above in a few grants:

| Knowledge base | Grants in the test |
|---|---|
| `research-commons` | `org`: reader; group `research`: contributor; alice and carol: maintainer. It reads `hall` in place as an upstream |
| `hall` | group `hall`: contributor; alice: maintainer |
| `ml4se` | group `ml4se`: maintainer |
| `hall-copilot-study` | group `hall-copilot-study`: contributor; group `se-research`: reader |
| `u-alice` | personal, alice: owner |

bob is a member of both `hall` and `hall-copilot-study`, and he also keeps a
knowledge base on his laptop (a folder) that subscribes to `hall` and
`research-commons` with his token.

What the test checks, in order:

1. alice, bob, carol, and dave sign in and see the roles the nesting gives
   them; erin (another domain) is refused and gets no account. Removing carol
   from `ml4se` and bob from `hall-copilot-study` changes their access on the
   next request.
2. alice drops three PDFs on `hall`; the sync job cards them on the server's key,
   pushes to the export remote, and publishes the cards with alice as producer.
3. carol adds one of them to `ml4se`: an exact cache hit, no card call, and
   the ledger credits the saving to carol and the card to alice.
4. dave adds the arXiv v2 of a `hall` paper to `research-commons` (`verify`): an
   `arxiv-version` near hit whose quotes all survive, reused with no model call.
   A journal version with a DOI is a `preprint-published` near hit that waits as
   a `reuse-card` proposal, which carol approves. The same v2 in
   `hall-copilot-study` (`ask`) waits for a decision.
5. On his laptop, bob cards two papers, pulls, marks upstream papers read,
   writes notes on an upstream and a local paper, runs `mappings suggest`,
   approves a `map-concept`, finds an upstream concept through the mapping,
   copies a paper with its card from the mirror, and asks a question that reads
   both layers.
6. bob contributes a paper (without `--team-notes`) and a concept to `hall`; he
   cannot approve them, alice does, and his next pull writes the `exactMatch`.
7. alice and bob mark the same `hall` paper differently and write notes, and ask
   a question each. Every GET route of the hosted API, the MCP tools `get`,
   `queue`, `mark`, `sql`, and `search`, search, Ask history, and the snapshot
   show each person only their own state.
8. A grant to dave works at once and its removal makes `hall` "not found" for him
   on the page, the API, MCP, and the snapshot. A token limited to `hall` does
   not reach `ml4se`, a read-only token cannot mark, revoked tokens fail on the
   next request, and `research-commons` shows its `hall` layer to alice and not
   to dave.
9. The server is stopped (SIGTERM) while a sync waits on the model: the job reads
   `interrupted`, a contribution sent meanwhile is filed after the restart,
   `validate` passes, and the next sync cards the paper.
10. A leak audit searches every note and the reading values that only one
    person's overlay holds in every table of the database, every hosted folder
    and its full git history, every snapshot, every export remote, the audit
    log, the job logs, the server's log, the paper cache, the requests the
    server's model key sent, and bob's contribution as filed. A note may appear
    only in its author's own rows (and alice's personal notes in `u-alice`).
11. A JSON backup restored into a fresh database answers a sample of routes,
    each person's state included, exactly as before, and takes new writes.

The test covers the paths listed here with scripted model answers and
synthetic PDFs. It does not reach Google, a real model, or the metadata
services, and it runs on one machine.
