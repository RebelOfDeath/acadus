# iris-classification

A knowledge base maintained by [acadus-kb](https://github.com/RebelOfDeath/acadus/tree/main/kb).

| Folder | What lives there | Who writes it |
|---|---|---|
| `papers/` | one Markdown record per paper | the pipeline, except each file's `## Notes` |
| `concepts/` | one record per promoted concept | the pipeline, except `## Discussion` (and `## What it is`, once written) |
| `challenges/` | one record per promoted open challenge | the pipeline, except `## Discussion` |
| `briefs/` | dated syntheses | generated once, then yours |
| `registry/` | the controlled vocabulary and the pending queue | the pipeline and approved proposals |
| `proposals/` | judgment calls awaiting your approval | `acadus-kb proposals` |
| `prompts/`, `schema/` | the literal model instructions and output schemas | you, deliberately |
| `inbox/` | drop PDFs and `.bib` files here | you; emptied by `acadus-kb sync` |

`.acadus-kb/` holds the derived SQLite index and caches. It is never
committed and `acadus-kb reindex` rebuilds it.

Open this folder as an Obsidian vault to browse it. Start with
`acadus-kb sync --plan`.
