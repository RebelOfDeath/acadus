# The MCP server

`acadus-kb serve mcp` runs a Model Context Protocol server on stdio over one
knowledge base. Every tool is a thin wrapper around the same library the
CLI uses, so an agent and a person see the same answers. The server writes
only through two narrow tools: `mark` and `propose`.

## Connecting a client

The fastest way for Claude Code and Codex is `acadus-kb agent install`,
which also installs the skill ([agents.md](agents.md)). By hand:

```sh
# Claude Code
claude mcp add --scope user acadus-kb -- acadus-kb --kb ~/research/my-kb serve mcp

# Codex
codex mcp add acadus-kb -- acadus-kb --kb ~/research/my-kb serve mcp

# A knowledge base running in a container
claude mcp add --scope user acadus-kb -- docker exec -i my-kb acadus-kb --kb /kb serve mcp
```

For any other client, the server entry is the command
`acadus-kb --kb /path/to/my-kb serve mcp` with no arguments of its own. Give
each knowledge base its own server name to attach more than one.

## Tools

| Tool | Arguments | Use it for |
|---|---|---|
| `search` | `query`, `kind`, `limit` | Finding papers, concepts, challenges, claims, and full-text passages. Lexical (FTS5) with registry aliases expanded |
| `get` | `id` | The full record: frontmatter, rendered sections, and the human-owned notes. In a shared knowledge base the frontmatter carries the server's user's `reading` block and `personal_notes` holds their notes; `sections.Notes` is the team's |
| `neighbors` | `id`, `relation`, `direction`, `depth` | Typed traversal with the quote behind each edge |
| `path` | `a`, `b`, `max_depth` | The shortest connection between two nodes |
| `challenges` | `status`, `about` | Open problems in an area, with counts and the latest movement |
| `contradictions` | `about` | Claim pairs that contradict each other, with both quotes |
| `timeline` | `slug` | How a concept or challenge developed, paper by paper |
| `queue` | `n` | What to read next, with reasons (ranked for the server's user in a shared knowledge base) |
| `sql` | `query` | Read-only SQL against the index, capped at 200 rows ([queries.md](queries.md)) |
| `mark` | `paper_id`, `status` | Setting a reading status. In a shared knowledge base it sets the status of the user the server was started for (`serve mcp --user EMAIL`) and fails without one |
| `propose` | `kind`, `patch`, `rationale`, `evidence` | Filing a proposal for the user to review; nothing is applied |

The skill's [tool reference](../skills/acadus-kb/references/tools.md) lists
every result shape and every proposal patch.

## Resources

Every record is a resource at `kb://<path>`: `kb://papers/<id>.md`,
`kb://concepts/<slug>.md`, `kb://challenges/<slug>.md`, `kb://briefs/<date>.md`,
and the registry files at `kb://registry/concepts.json`, `challenges.json`,
and `pending.json`. A template resource `kb://{+path}` reads any of them.

## Ids and citations

Papers have ids like `pan2024losttranslation-crf7kd`, concepts and
challenges have slugs, and claims are `<paper_id>#c<N>`. Claim ids are stable
across re-extraction, so an answer that cites `[[pan2024losttranslation-crf7kd#c3]]`
keeps pointing at the same claim. The web UI and Obsidian both resolve these
wikilinks.

## Semantic search

acadus-kb has no embeddings. Attach
[zotero-mcp](https://github.com/54yyyu/zotero-mcp) next to it for semantic
search over the PDFs themselves: each paper's `source_ids.zotero` is its
item key there, so an agent can move between the two.

## Concurrency

Before each read the server brings the index up to date with the files,
and it takes the writer lock only for `mark` and `propose`. It can run while
a sync runs; reads then see the index as it was before the sync, and the
sync brings it up to date when it finishes. Inside Docker, run the server with `docker exec` in the container
that also runs the sync, not as a second process on the host against the
same folder: SQLite locking does not hold across Docker Desktop's file
sharing.
