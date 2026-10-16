# Teams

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
  `hax`), a kind, and a list of grants.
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

## An example organization

Take a research organization shaped like JetBrains Research. The server's
groups mirror the organization chart:

```
research                      the whole research division
├── se-research               software engineering research
│   └── hax                   the HAX team
│       └── hax-copilot-study a project inside HAX
└── ml-research               machine learning research
    └── ml4se                 the ML4SE team
```

The people:

| Person | Direct member of |
|---|---|
| alice | `hax` (she also maintains the HAX knowledge base) |
| bob | `hax-copilot-study` |
| carol | `ml4se` |
| dave | `research` |
| erin | nothing (an email outside the allowed domain cannot sign in at all) |

The knowledge bases and their grants:

| Knowledge base | Kind | Grants |
|---|---|---|
| `research-commons` | shared | `org`: reader; alice: maintainer |
| `hax` | shared | group `hax`: contributor; alice: maintainer |
| `hax-copilot-study` | shared | group `hax-copilot-study`: contributor; group `se-research`: reader |
| `ml4se` | shared | group `ml4se`: maintainer |
| `u-alice` | personal | alice: owner |

What each person gets:

| | research-commons | hax | hax-copilot-study | ml4se | u-alice |
|---|---|---|---|---|---|
| alice | maintainer | maintainer | reader | none | owner |
| bob | reader | contributor | contributor | none | none |
| carol | reader | none | none | maintainer | none |
| dave | reader | none | none | none | none |

Why:

- Everyone who can sign in reads `research-commons` through the `org` grant.
- bob is in `hax-copilot-study`, which sits below `hax`, so the grant to the
  `hax` group reaches him: he contributes to `hax`.
- alice is in `hax`, which sits below `se-research`, so the `se-research`
  grant on `hax-copilot-study` makes her a reader there. The project's
  contributor grant is for the project group, and it does not reach up to
  her.
- dave is a member of `research` itself. Grants to groups below it (`hax`,
  `ml4se`) do not reach him, because grants only flow downward.
- A KB someone cannot read does not exist for them: its address answers
  "not found", exactly like a KB that was never created.

Setting this up with the admin CLI:

```sh
acadus-kb server group add research
acadus-kb server group add se-research --parent research
acadus-kb server group add hax --parent se-research
acadus-kb server group add hax-copilot-study --parent hax
acadus-kb server group add ml-research --parent research
acadus-kb server group add ml4se --parent ml-research

acadus-kb server group add-member hax alice@example.org
acadus-kb server group add-member hax-copilot-study bob@example.org
acadus-kb server group add-member ml4se carol@example.org
acadus-kb server group add-member research dave@example.org

acadus-kb server kb create research-commons --name "Research commons"
acadus-kb server grant add research-commons reader --org
acadus-kb server grant add research-commons maintainer --user alice@example.org

acadus-kb server kb create hax --name HAX --owner roham@example.org
acadus-kb server grant add hax contributor --group hax
acadus-kb server grant add hax maintainer --user alice@example.org

acadus-kb server kb create hax-copilot-study --name "HAX Copilot study"
acadus-kb server grant add hax-copilot-study contributor --group hax-copilot-study
acadus-kb server grant add hax-copilot-study reader --group se-research

acadus-kb server kb create ml4se --name ML4SE
acadus-kb server grant add ml4se maintainer --group ml4se

acadus-kb server kb create u-alice --kind personal --owner alice@example.org
```

Changes apply on the next request: when bob leaves the project
(`server group remove-member hax-copilot-study bob@example.org`), his next
request to `hax` and `hax-copilot-study` answers "not found"; he still reads
`research-commons`.

## Bringing an existing knowledge base

A person who has built a knowledge base on their laptop can have an admin
import it as the team's:

```sh
acadus-kb server kb create hax --from-folder /imports/alice-kb --owner alice@example.org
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

![The knowledge base switcher](images/server-switcher.png)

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

![A paper with team notes and my notes](images/paper-notes.png)

### Adding papers and running the pipeline

Contributors drop PDFs, DOIs, or arXiv ids on the Drop page; the server adds
them as a job, on the server's model key. Maintainers also retry papers
without full text, heal one paper with a PDF or a DOI, promote candidates,
and decide proposals in Review. Jobs on one knowledge base run one after
another; a second waits and the page says so.

### Reusing each other's cards

A card costs a model call, and the first person to card a paper pays. The
server keeps every card in one cache, so a paper that any team carded is not
paid for again by another. Take two teams with different vocabularies:

- alice, who maintains `hax`, adds a paper. The server-run job cards it, and
  publishes the card with alice as the producer.
- carol, who maintains `ml4se`, adds the same paper. The job finds the card in
  the cache, checks its quotes against the text carol's knowledge base fetched,
  and writes it with no model call.

Each knowledge base resolves the card against its own registry. `ml4se` has a
concept "Reliance calibration" that the card's "Trust calibration" resolves
to; `hax` has no such concept, so there the candidate waits in pending. The two
knowledge bases share nothing but the card. The ledger records that alice paid
and that carol saved the same amount.

When the second paper is another version of the first (an arXiv v3 of a v1, a
journal version of a preprint), the cache finds the first card as a near hit and
shows what differs: how many of its quotes are in the new text, how alike the
texts and titles are, who carded it and when. Decide on the Drop page before you
run the sync, on the paper's Source panel, or in Review: reuse the card, card
it fresh, or mark a different paper.

![A near hit on the Drop page](images/near-hit-drop.png)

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

![My tokens](images/tokens.png)

With a token, an agent reads a knowledge base over MCP at
`/kb/<slug>/mcp` and works as you: it sees your reading list and notes, and
proposals it files carry your name. See [server.md](server.md#mcp) for the
commands. Revoking a token, leaving a group, or losing a grant takes effect
on the next request.

### For admins

The admin pages mirror the admin CLI: users, groups with their parents and
members, hosted knowledge bases, grants, and the audit log.

![Groups](images/admin-groups.png)

![Grants on one knowledge base](images/admin-grants.png)
