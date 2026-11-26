# Acadus for VS Code: parity checklist index

Generated from the Kotlin plugin at commit d4e8d2c plus its working tree. Every item has an ID, the Kotlin files and tests behind it, the VS Code form, an acceptance check and one owning workstream (C1 to C8, E1 to E7). The area files are the definition of done for each workstream; `mcp-tools.json`, `actions.md` and `on-disk.md` are the machine-readable and cross-cutting specs.

Regenerate the counts and the action links with `node docs/parity/tools/parity-index.mjs counts|check|link docs/parity`, and `mcp-tools.json` with `node docs/parity/tools/extract-mcp-tools.mjs <acadus-plugin path> docs/parity/mcp-tools.json`.

## Counts
| Area | File | Items |
|---|---|---|
| setup | `setup.md` | 33 |
| provenance | `provenance.md` | 39 |
| running | `running.md` | 55 |
| manuscript | `manuscript.md` | 64 |
| rewrites | `rewrites.md` | 22 |
| references | `references.md` | 35 |
| overleaf | `overleaf.md` | 20 |
| knowledge-base | `knowledge-base.md` | 40 |
| ideation-experiments | `ideation-experiments.md` | 35 |
| implementation | `implementation.md` | 26 |
| agents | `agents.md` | 48 |
| settings | `settings.md` | 29 |
| cross-cutting | `cross-cutting.md` | 73 |
| actions | `actions.md` | 113 |
| on-disk | `on-disk.md` | 56 |
| Total | | 688 |

| Workstream | Items |
|---|---|
| C1 | 23 |
| C2 | 38 |
| C3 | 51 |
| C4 | 41 |
| C5 | 45 |
| C6 | 44 |
| C7 | 78 |
| C8 | 23 |
| E1 | 142 |
| E2 | 32 |
| E3 | 21 |
| E4 | 66 |
| E5 | 29 |
| E6 | 37 |
| E7 | 18 |

| Area | C1 | C2 | C3 | C4 | C5 | C6 | C7 | C8 | E1 | E2 | E3 | E4 | E5 | E6 | E7 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| setup |  |  |  |  |  |  | 24 |  | 4 |  |  |  | 5 |  |  |
| provenance | 4 | 24 |  |  |  |  |  |  | 2 | 3 |  | 4 | 2 |  |  |
| running | 13 | 3 | 3 |  | 20 |  |  |  | 8 | 2 |  | 5 | 1 |  |  |
| manuscript |  |  | 33 | 1 |  |  |  |  | 7 | 11 | 11 |  |  |  | 1 |
| rewrites |  |  | 4 | 11 |  |  |  |  | 2 |  |  |  | 4 |  | 1 |
| references |  |  |  |  |  |  | 21 |  | 4 |  |  | 8 | 1 |  | 1 |
| overleaf |  |  |  |  |  |  | 11 |  | 5 |  |  | 1 | 2 |  | 1 |
| knowledge-base |  |  |  |  |  | 23 |  |  | 12 |  |  | 1 |  | 3 | 1 |
| ideation-experiments |  | 3 |  |  | 9 | 8 |  |  |  | 2 |  | 6 | 3 | 4 |  |
| implementation |  |  |  |  |  |  |  | 16 | 1 |  |  |  | 1 | 8 |  |
| agents |  | 2 | 2 | 16 | 2 | 4 | 4 | 2 | 3 |  |  | 1 |  |  | 12 |
| settings |  |  | 1 | 6 | 2 | 5 | 4 | 1 | 9 |  |  |  |  |  | 1 |
| cross-cutting | 2 | 4 | 3 | 2 | 4 |  | 1 |  | 31 | 4 | 5 | 9 | 3 | 5 |  |
| actions |  |  |  |  |  |  |  |  | 44 | 9 | 5 | 31 | 7 | 17 |  |
| on-disk | 4 | 2 | 5 | 5 | 8 | 4 | 13 | 4 | 10 | 1 |  |  |  |  |  |

## Files outside the item counts
- `mcp-tools.json`: the 76 `acadus_*` tools (name, toolset, description, parameters, result, confirmation, brave mode, propose/apply pairs).
- `tools/`: `extract-mcp-tools.mjs` (Node, no dependencies) and `parity-index.mjs`.

## Unclear behaviour
Each area file ends with its own `## Unclear behaviour` section with one bullet per point (Kotlin file and what is ambiguous). Read these before implementing the area:
`setup.md`, `provenance.md`, `running.md`, `manuscript.md`, `rewrites.md`, `references.md`, `overleaf.md`, `knowledge-base.md`, `ideation-experiments.md`, `implementation.md`, `agents.md`, `settings.md`, `cross-cutting.md`, `actions.md`, `on-disk.md`.

Points that cut across areas:
- A fingerprint recorded at version 1 in PyCharm cannot be reproduced in VS Code (it contains the project SDK path and, in the legacy form, an IDE setting), so such a project shows INPUT_CHANGED until regenerated (provenance.md PRV-27).
- Project settings kept only in `.idea/acadus.xml` (Overleaf URL and last synced commit, manuscript root, paper template, runner override, knowledge base connection) are not read by VS Code per decision D1; the first Overleaf sync has no base (overleaf.md OVL-12).
- The Kotlin working tree has untracked build leftovers in `src/main/resources/templates/acm/`; bundle only git-tracked files (setup.md SUP-10).
