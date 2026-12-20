# Querying the index

`acadus-kb sql "<select ...>"` and the MCP `sql` tool run read-only SQL
against `.acadus-kb/index.sqlite`. Only `SELECT` and `WITH ... SELECT`
statements are accepted, one at a time, and results are capped at 200 rows.
The index is rebuilt from the files, so nothing here can change the
knowledge base.

## Schema

| Table | Columns | Notes |
|---|---|---|
| `nodes` | `id, kind, label, status, year, json` | `kind` is `paper`, `concept`, or `challenge`. For papers `status` is the reading status; for challenges it is the lifecycle status; stub concepts have `stub`. `json` is the record's frontmatter plus `path` (and, for papers, `venue_id`). |
| `edges` | `src, dst, relation, source_paper, evidence, location` | Every typed edge. `source_paper` is the paper whose record states the edge, or `''` for registry edges (`parent-of`, `related-to`, `about`, `redirects-to`). |
| `claims` | `id, paper_id, kind, text, strength, evidence, location, superseded` | One row per claim, including superseded ones (`superseded = 1`). |
| `authors`, `paper_authors` | `id, name`; `paper_id, author_id, position` | Author ids are slugs of the name as printed. |
| `venues` | `id, name` | Joined through `json_extract(nodes.json, '$.venue_id')`. |
| `external_refs` | `paper_id, ref_doi, ref_arxiv, ref_title, ref_year, relation, evidence, resolved_paper_id` | Cached reference lists (`relation = 'cites'`) and typed mentions of papers not in the knowledge base. |
| `chunks` | `id, paper_id, section, text` | Acquired full text cut at section headings, about 2,000 characters each. |
| `nodes_fts` | `id, kind, label, aliases, summary, claims, notes, discussion` | FTS5 over records; `kind` also covers `claim`. |
| `chunks_fts` | `text, section, paper_id` | FTS5 over `chunks`, when `index.fulltext = true`. |
| `meta` | `key, value` | `schema_version`, `files_hash`. |

Edge relations by pair:

- paper to concept: `introduces`, `evaluates`, `applies`, `critiques`, `assumes`, `surveys`
- paper to challenge: `raises`, `addresses`, `partially-addresses`, `reframes`, `evidences`
- paper to paper: `cites`, `builds-on`, `contradicts`, `replicates`, `extends`, `compares-against`
- claim to claim: `supports`, `contradicts`, `refines`
- concept to concept: `parent-of` (parent to child), `related-to`
- challenge to concept: `about`

Replace the slugs and ids below with your own.

## 1. All descendants of a concept, with paper counts

```sql
WITH RECURSIVE sub(slug, depth) AS (
  SELECT 'human-ai-interaction', 0
  UNION
  SELECT e.dst, sub.depth + 1 FROM edges e JOIN sub ON e.src = sub.slug WHERE e.relation = 'parent-of'
)
SELECT sub.slug, sub.depth, n.label, json_extract(n.json, '$.paper_count') AS papers
FROM sub JOIN nodes n ON n.id = sub.slug
ORDER BY sub.depth, papers DESC
```

## 2. Challenges raised in the last year with no addressing paper

```sql
SELECT id, label, json_extract(json, '$.raised_by_count') AS raised, json_extract(json, '$.first_raised') AS first_raised
FROM nodes
WHERE kind = 'challenge' AND status = 'open'
  AND json_extract(json, '$.first_raised') >= date('now', '-1 year')
ORDER BY raised DESC
```

## 3. Papers two hops from a given paper through builds-on

```sql
SELECT DISTINCT e2.dst AS paper, n.label AS title
FROM edges e1
JOIN edges e2 ON e2.src = e1.dst AND e2.relation = 'builds-on'
JOIN nodes n ON n.id = e2.dst
WHERE e1.src = 'grace2026firstreader-abcdef' AND e1.relation = 'builds-on'
```

## 4. Authors with the most contradicts edges among their papers

```sql
SELECT a.name, COUNT(*) AS contradictions
FROM edges e
JOIN paper_authors pa ON pa.paper_id = e.source_paper
JOIN authors a ON a.id = pa.author_id
WHERE e.relation = 'contradicts'
GROUP BY a.id
ORDER BY contradictions DESC
LIMIT 20
```

## 5. Claim-level contradictions, with both claims' text

```sql
SELECT e.src, c1.text AS claim, e.dst, c2.text AS contradicted_claim, e.evidence AS rationale
FROM edges e
JOIN claims c1 ON c1.id = e.src
JOIN claims c2 ON c2.id = e.dst
WHERE e.relation = 'contradicts'
```

## 6. Unread papers cited by the most read papers

```sql
SELECT n.id, n.label, COUNT(DISTINCT e.src) AS read_citers
FROM nodes n
JOIN edges e ON e.dst = n.id AND e.relation = 'cites'
JOIN nodes r ON r.id = e.src AND r.status = 'read'
WHERE n.kind = 'paper' AND n.status = 'unread'
GROUP BY n.id
ORDER BY read_citers DESC
```

## 7. Reported statistics about a concept and its sub-concepts

```sql
WITH RECURSIVE sub(slug) AS (
  SELECT 'trust-calibration' UNION SELECT e.dst FROM edges e JOIN sub ON e.src = sub.slug WHERE e.relation = 'parent-of'
)
SELECT DISTINCT c.id, c.text, c.evidence, c.location
FROM claims c
JOIN edges e ON e.src = c.paper_id AND e.dst IN (SELECT slug FROM sub)
WHERE c.strength = 'reported-statistic' AND c.superseded = 0
```

## 8. Venues publishing most on a concept subtree

```sql
WITH RECURSIVE sub(slug) AS (
  SELECT 'human-ai-interaction' UNION SELECT e.dst FROM edges e JOIN sub ON e.src = sub.slug WHERE e.relation = 'parent-of'
)
SELECT v.name, COUNT(DISTINCT p.id) AS papers
FROM nodes p
JOIN edges e ON e.src = p.id AND e.dst IN (SELECT slug FROM sub)
JOIN venues v ON v.id = json_extract(p.json, '$.venue_id')
WHERE p.kind = 'paper'
GROUP BY v.id
ORDER BY papers DESC
```

## 9. Challenges whose addressing papers have contradicted claims

```sql
SELECT DISTINCT ch.id AS challenge, e.src AS addressing_paper, cc.src AS contradicting_claim, cc.dst AS contradicted_claim
FROM nodes ch
JOIN edges e ON e.dst = ch.id AND e.relation IN ('addresses', 'partially-addresses')
JOIN claims c ON c.paper_id = e.src
JOIN edges cc ON cc.relation = 'contradicts' AND (cc.dst = c.id OR cc.src = c.id)
WHERE ch.kind = 'challenge'
```

## 10. The paper where someone measured X, with the section

```sql
SELECT c.paper_id, n.label, c.section, snippet(chunks_fts, 0, '[', ']', ' ... ', 16) AS snippet
FROM chunks_fts
JOIN chunks c ON c.id = chunks_fts.rowid
JOIN nodes n ON n.id = c.paper_id
WHERE chunks_fts MATCH '"professional testers"'
ORDER BY bm25(chunks_fts)
LIMIT 10
```

## 11. Papers per year for a concept, as a trend

```sql
SELECT n.year, COUNT(*) AS papers
FROM edges e JOIN nodes n ON n.id = e.src
WHERE e.dst = 'trust-calibration' AND n.kind = 'paper'
GROUP BY n.year
ORDER BY n.year
```

For anything SQL does not express comfortably, export the whole graph and
load it into a graph library:

```sh
acadus-kb graph export --format json --out graph.json   # or --format graphml
```

```python
import json, networkx as nx
g = nx.MultiDiGraph()
data = json.load(open("graph.json"))
g.add_nodes_from((n["id"], n) for n in data["nodes"])
g.add_edges_from((e["src"], e["dst"], e["relation"], e) for e in data["edges"])
```
