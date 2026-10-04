# acadus-kb MCP tools

Every tool reads the same SQLite index and Markdown files the `acadus-kb`
command uses. Results are JSON.

| Tool | Arguments | Returns |
|---|---|---|
| `search` | `query`, `kind` (paper, concept, challenge, claim; optional), `limit` (20) | `results`: `id`, `kind`, `label`, `snippet` (matches in `[brackets]`), `score`, `section` for a full-text hit |
| `get` | `id` (paper id, slug, or claim id) | `kind`, `id`, `path`, `frontmatter`, `sections` (rendered body sections by heading), and for vocabulary the `registry` entry |
| `neighbors` | `id`, `relation` (optional), `direction` (out, in, both), `depth` (1 to 6) | `nodes` (`id`, `kind`, `label`, `depth`) and `edges` (`src`, `dst`, `relation`, `direction`, `depth`, `evidence`, `location`, `source_paper`) |
| `path` | `a`, `b`, `max_depth` (4) | `found`, `length`, `hops` (`from`, `to`, `relation`, `direction`, `evidence`, `source_paper`), and the `nodes` along the way |
| `challenges` | `status` (optional), `about` (a concept slug; includes sub-concepts) | `challenges`: `slug`, `label`, `status`, `raised_by_count`, `addressed_by_count`, `about`, `last_movement`, `last_moved_by` |
| `contradictions` | `about` (optional) | `contradictions`: both claim ids, texts, quotes, and locations, and the rationale |
| `timeline` | `slug` | `events`: dated paper edges into the concept or challenge, and approved proposals that changed it |
| `queue` | `n` (20) | `queue`: `id`, `title`, `year`, `score`, `why`, `in_kb`, and the score breakdown |
| `sql` | `query` (one SELECT or WITH statement) | `columns`, `rows` (at most 200), `truncated` |
| `mark` | `paper_id`, `status` | the paper's updated `reading` block |
| `propose` | `kind`, `patch`, `rationale`, `evidence` (list of `{paper_id, quote}`) | `proposal` id; nothing is applied |

## Proposal patches

| Kind | Patch |
|---|---|
| `merge-concepts`, `merge-challenges` | `{"from": slug, "into": slug}` |
| `split-concept` | `{"slug": slug, "children": [{"label", "definition", "papers": [paper_id]}]}` |
| `add-alias` | `{"kind": "concept" or "challenge", "pending_key": key, "slug": slug, "aliases": [label]}` |
| `reparent` | `{"slug": slug, "parents": [slug]}` |
| `challenge-status` | `{"slug": slug, "status": "addressed" or "contested" or "retired"}` |
| `dedupe-papers` | `{"keep": paper_id, "drop": paper_id}` |
| `retire-pending` | `{"kind": "concept" or "challenge", "key": pending_key}` |
| `promote-challenge` | `{"pending_key": key, "about": [concept slug], "statement": text}` |

## Resources

Every record is readable at `kb://<path>`: `kb://papers/<id>.md`,
`kb://concepts/<slug>.md`, `kb://challenges/<slug>.md`,
`kb://briefs/<date>.md`, and `kb://registry/concepts.json`,
`challenges.json`, `pending.json`. Paper records end with the user's
`## Notes`; concept and challenge records end with `## Discussion`.
