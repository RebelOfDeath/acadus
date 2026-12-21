---
name: acadus-kb
description: Answer questions from the user's research paper knowledge base (acadus-kb MCP server) with cited claims and quotes. Use when the user asks what their papers say, which challenges are open, where papers disagree, how two ideas or papers connect, what to read next, or asks to mark a paper read or file a vocabulary proposal. Skip for general knowledge questions that are not about the user's own collected papers.
---

# Working with an acadus-kb knowledge base

acadus-kb turns the papers a researcher collects into a knowledge graph:
papers, the concepts they touch, the claims they make, the open challenges
they raise or address, and typed links among all of these. Every extracted
link carries a verbatim quote from the paper and the section it came from.
The MCP server (usually named `acadus-kb`) exposes it read-mostly.

## Setup in Codex

The Codex plugin carries this skill only. A plugin cannot tell a server which knowledge base to open, so the
person registers the server once, with the folder that holds `acadus-kb.toml`:

```sh
codex mcp add acadus-kb -- acadus-kb --kb /path/to/knowledge-base serve mcp
```

If the tools below are missing, show the person that command and stop. They take effect in a new session.

## Ids

- Papers: `<surname><year><word>-<hash>`, for example `lovelace2024trust-5nqmw5`.
- Concepts and challenges: kebab-case slugs, for example `trust-calibration`.
- Claims: `<paper_id>#c<N>`, for example `lovelace2024trust-5nqmw5#c3`.

Use ids exactly as the tools return them; never construct one by hand.

## Which tool answers what

| Question | Start with |
|---|---|
| "What do my papers say about X?" | `search`, then `get` the top papers and concepts |
| "What is still open in X?" | `challenges` with `status` open or active and `about` a concept slug |
| "Where do papers disagree about X?" | `contradictions` with `about` |
| "How has X changed over time?" | `timeline` on the concept or challenge |
| "How are A and B connected?" | `path`, then `neighbors` on the hops |
| "What builds on, extends, or replicates P?" | `neighbors` on P with `relation` and `direction: in` |
| "What should I read next?" | `queue` |
| Counts, trends, anything relational | `sql` (read-only; see references/sql.md) |
| The full text of a record, including the user's own notes | `get`, or the resource `kb://papers/<id>.md` |

`search` is lexical (FTS5) with the vocabulary's aliases expanded. If it
finds nothing, try the field's other common wordings before concluding the
knowledge base is silent. For semantic search over the PDFs themselves, use
zotero-mcp when it is attached; a paper's `source_ids.zotero` is its item key.

## Answering

- Answer only from what the tools return. When the knowledge base has
  nothing on a question, say so and suggest which papers to add; do not
  fill the gap from general knowledge.
- Cite every factual sentence with the id it rests on, in double brackets:
  `[[<paper_id>#c3]]` for a claim, `[[<paper_id>]]` for a paper,
  `[[concepts/<slug>|Label]]` and `[[challenges/<slug>|Label]]` for
  vocabulary. Prefer claims over whole papers; a claim carries its quote.
- When a paper's `extraction.status` is `abstract-only`, its card was built
  from the abstract alone. Say that its evidence is thin. `failed` papers
  have no extracted content at all.
- When papers disagree, report what each side found and under which
  conditions; do not pick a winner the papers do not pick.
- Challenge status (`open`, `active`, `addressed`, `contested`, `retired`):
  open and active are computed from the papers; the other three were set
  by a human approving a proposal.

## Several knowledge bases (upstreams)

When the knowledge base subscribes to others (an `[[upstreams]]` table in its
config), the read tools take a `layer` argument (`local`, an upstream's name,
or `all`, the default) and every row says which `layer` it came from. A paper
that is in two layers is shown once, with `also_in` naming the other copy;
cite the id of the layer you read it from, and mention the layer when it is not
`local`. The `sql` tool has your own index as `main` and each upstream as
`up_<name>` (references/sql.md has recipes). `mark` also works on an
upstream's paper; the state goes to the user's own overlay. Results can carry
`warnings`, for example an upstream that was never pulled or whose access was
lost: pass them on. Pulling is the user's command (`acadus-kb pull`); suggest it
when a layer is missing or stale. `acadus-kb copy <upstream>:<paper id>` imports
a paper into the user's knowledge base, and is also theirs to run.

A concept or challenge can carry `mappings` to an upstream's entries (`get`
lists them, in both directions, with the predicate in `words`: "same as",
"close to", "broader than", "narrower than", "related to" for how the other
entry relates to this one). Mappings are relations between vocabularies and
leave both alone: treat "same as" and "close to" as a reason to read the
upstream's entry too, and name the layer when you cite it. A result with
`via_mapping` was found through a mapping. Approving suggested mappings is the
user's decision (`acadus-kb proposals`).

## Writing

Two tools write, and both are deliberately narrow:

- `mark` sets a paper's reading status (`unread`, `skimmed`, `reading`,
  `read`). Use it when the user asks.
- `propose` files a proposal for the user to review: merge or split
  concepts, add an alias, reparent, change a challenge's status, merge
  duplicate papers, retire a pending candidate, promote a challenge. It never
  applies anything. Give a rationale and evidence quotes from the papers.

Never edit files in the knowledge base directly. Each record's `## Notes`
(papers) and `## Discussion` (concepts, challenges) belong to the user.
Everything else is regenerated by the pipeline, so a direct edit is lost
or fails validation. Adding papers, healing ones without full text, and
running syncs are the user's commands (`acadus-kb add`, `heal`, `sync`); suggest
them, do not run them unless asked.

## Workflows

**Literature question.** `search` the topic, `get` the two to five most
relevant papers and concepts, read the concept's "State of the concept"
section if it has one, then answer with claim citations.

**Open problems in an area.** `challenges` with `about` set to the concept
slug. For each open one, `timeline` shows who raised it and who has tried to
address it. Report the gap and the most recent movement.

**Contradictions.** `contradictions` with `about`. For each pair, `get` both
papers to see the conditions (sample, task, setting) behind each claim.

**What to read next.** `queue` gives a ranked list with a plain-language
reason for each entry. Entries prefixed `ext:` are cited by the user's read
papers but are not in the knowledge base yet.

## References

- [references/tools.md](references/tools.md): every tool's arguments and result shape, and the `layer` argument.
- [references/sql.md](references/sql.md): the index schema and query recipes.
