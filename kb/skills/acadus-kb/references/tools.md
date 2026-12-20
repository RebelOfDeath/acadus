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

## The `layer` argument

With `[[upstreams]]` configured, every tool above except `propose` also takes
`layer`: `local`, an upstream's name, a comma list, or `all` (the default).
Without upstreams the argument does not exist and every result is as shown in
the table. With them:

- Each row of `results`, `queue`, `challenges`, `contradictions`, `events`,
  `nodes`, and `edges` has a `layer`, and so do `get` and `mark` results.
- `search` and `queue` list a paper that several layers hold once, from the
  first layer in order (`local`, then upstreams as configured), with `also_in`:
  `[{"layer", "id"}]` for the other layers (matched by DOI, arXiv id, OpenAlex id,
  or Semantic Scholar id, since ids differ between versions). Concepts and
  challenges with one slug in two layers are two rows.
- A result lists the `layers` it drew on (`{layer, pulled_at, stale}`) and, when
  something needs saying, `warnings`: an upstream that was never pulled, or whose
  access was lost (its mirror is shown as last pulled).
- `get` returns the first layer that has the id; pass `layer` to choose. For an
  upstream's paper the frontmatter's `reading` block and `personal_notes` are the
  user's own, from their overlay, and `sections.Notes` is the upstream's.
- `neighbors`, `path`, `timeline`: each layer is its own graph, so a path joins
  two nodes of one layer.
- `sql`: the local index is `main`, each pulled upstream is attached read-only as
  `up_<name>`, and the result has `attached`.
- `mark` marks this knowledge base's paper of that id, else the first upstream
  that has it; `layer` names the upstream.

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
