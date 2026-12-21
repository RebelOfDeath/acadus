---
title: Citation check
order: 425
description: Checking the entries of a BibTeX file against Crossref, arXiv and OpenAlex with acadus-kb cite-check and the cite_check MCP tool.
section: Literature
---

`acadus-kb cite-check` tests whether the entries of a `.bib` file are real papers whose title, year, authors and venue match what the entry says. Language models and copy-and-paste both produce references that look right and are not. The check needs no model and no knowledge base. Inside a knowledge base it also reports which entries are papers the knowledge base already holds.

## Command

```sh
acadus-kb cite-check FILE.bib [--json] [-q] [--offline] [--timeout S] [--only KEY [KEY ...]]
```

| Option | Meaning |
|---|---|
| `FILE` | The `.bib` file. Larger than 10 MB is refused. |
| `--json` | Print the full report as one JSON line instead of one line per problem. |
| `-q`, `--quiet` | Print only the final JSON line (same as `--json`). |
| `--offline` | Use only the knowledge base and the cache of earlier lookups. No network. An entry with no cached lookup and no match in the knowledge base is `not_found` with an "offline" reason. |
| `--timeout S` | Seconds to wait for each request. Default 20. |
| `--only KEY ...` | Check only the entries with these citation keys. An unknown key is a usage error. |

Exit codes: 0 when every entry is `verified` or `skipped`, 1 when at least one entry is a `mismatch` or `not_found`, 2 for a usage error (a missing file, an unknown key, no BibTeX entries in the file).

The knowledge base is found the usual way (see [Commands](cli.md)). When the working folder is not inside one, the check also looks at the folder that holds the `.bib` file.

## What it checks

Each entry is resolved in this order, and the first source that answers decides:

1. The DOI, in Crossref, then OpenAlex.
2. The arXiv id, in arXiv, then OpenAlex.
3. A conservative title search in OpenAlex, then Crossref, for entries with a title and an author list. A title search result counts only when the title is very close, the year is within one, and an author surname is shared.

An entry gets one status.

| Status | Meaning |
|---|---|
| `verified` | An identifier resolved, or title, author and year matched, and the record agrees with the entry. |
| `mismatch` | The paper was found, but the title, year, authors or venue differ, or the DOI or arXiv id points nowhere while the title found another record. `differences` lists each field with the entry's value and the found value. |
| `not_found` | Nothing matched, or the services could not be reached. `reason` says which. |
| `skipped` | Too little to look up: a web page, software, dataset, manual, patent, standard, unpublished or booklet entry with no identifier, or no author. |

Lookups run one at a time, are paced per host (arXiv one request every 3 seconds), are retried with backoff on HTTP 429, and a host that fails three times in a row is skipped for the rest of the run. Answers are cached on disk for 30 days (7 days for "not found"). The cache is `.acadus-kb/cache/citecheck/` inside a knowledge base, otherwise `$ACADUS_KB_CACHE_DIR`, otherwise `$XDG_CACHE_HOME/acadus-kb/citecheck` (default `~/.cache/acadus-kb/citecheck`).

Set `ACADUS_KB_MAILTO` (or `sources.email` in `acadus-kb.toml`) to send a contact address to Crossref and OpenAlex, which gives faster service from their polite pools. There is no default address.

## Output

Human form, one line per problem and a summary:

```
mismatch   smith2023probing: year: bib 2022, found 2023
not_found  doe2024ghost: DOI 10.1000/xyz does not resolve in Crossref or OpenAlex, and no record in OpenAlex or Crossref matches the title, an author, and the year
42 entries: 38 verified, 2 mismatch, 1 not found, 1 skipped; 30 in the knowledge base
```

JSON form (`--json`):

```json
{"status": "issues", "file": "refs.bib", "offline": false, "knowledge_base": "/path/to/kb",
 "summary": {"total": 42, "verified": 38, "mismatch": 2, "not_found": 1, "skipped": 1,
             "in_kb": 30, "lookup_errors": 0, "offline_misses": 0},
 "entries": [
   {"key": "smith2023probing", "type": "inproceedings", "status": "mismatch",
    "reason": "found by its DOI in Crossref, but the year differ",
    "matched_by": "doi", "source": "crossref",
    "bib": {"...": "the entry as parsed"}, "found": {"...": "the record found"},
    "differences": [{"field": "year", "bib": 2022, "found": 2023}], "notes": [],
    "kb": {"in_kb": true, "paper_id": "smith2023probing-ab12cd", "match": "doi"}}]}
```

`status` is `success` when no entry is a `mismatch` or `not_found`, otherwise `issues`. `summary.in_kb` is `null` without a knowledge base. `matched_by` is `doi`, `arxiv`, `title` or `kb`. `source` is `crossref`, `arxiv`, `openalex` or `knowledge base`. A `not_found` entry may carry `closest` (the nearest title seen, with `similarity`). `kb` is `null` without a knowledge base; with one it holds `in_kb`, `paper_id`, `match` (why it matched, for example `doi` or `title`), and `possible` (up to three weaker candidates) when there is no strong match. When the services cannot be reached but the knowledge base holds the paper, the entry is checked against the knowledge base's record instead and `source` is `knowledge base`.

## MCP tool

`cite_check` is a tool of the [acadus-kb MCP server](mcp.md). It is read-only.

| Argument | Type | Default | Meaning |
|---|---|---|---|
| `bib` | string | required | A path to a `.bib` file, or the BibTeX text itself. A path is looked up as given, then relative to the working folder, the knowledge base folder and its parent. |
| `offline` | boolean | false | As `--offline`. |
| `only` | list of strings | none | As `--only`. |
| `timeout` | number | 20 | As `--timeout`. |

The result is the report above. A wrong path, an unknown key or an empty file returns `{"status": "failure", "reason": "..."}`. A server hosted for several users accepts BibTeX text only, because it cannot read the caller's files.

## Use from the IDEs

Both IDEs run this check on the manuscript's bibliography, so a person does not need a terminal.

| | PyCharm | VS Code |
|---|---|---|
| Command | **Tools > Acadus > Check Citations** (action `Acadus.CheckCitations`) | **Acadus: Check Citations** (`acadus.checkCitations`) |
| Also in | The Acadus tool window's gear menu, the manuscript folder's **Acadus** submenu in the Project view, and the **Check citations** link of the Overview | The Overview's **Acadus** menu, the manuscript folder's **Acadus** context menu, and the **Check citations** link of the Overview |
| Result | A notification with the counts, and a list of the entries with problems. Choosing one opens the `.bib` file at that entry | The same, and the problems also appear in the Problems panel as warnings on the entry's line |
| MCP tool | `acadus_check_citations` | `acadus_check_citations` |

The IDE runs `acadus-kb cite-check FILE --json` with the local `acadus-kb` (PyCharm: **acadus-kb executable**; VS Code: `acadus.knowledgeBase.executablePath`), which must be version 3.0.0 or later. It checks the first `.bib` file the root document declares with `\bibliography{}` or `\addbibresource{}`, else the Zotero bibliography file. When the project's knowledge base is a local folder that holds a knowledge base, the IDE adds `--kb <folder>`, so entries also say whether the paper is in it. With a command or server connection the check runs without it. Details are in [Check Citations](../manuscript/references-and-zotero.md#check-citations) and the tool is described in [IDE MCP tools](../ide/mcp-tools.md#acadus_check_citations).

## Use from Claude Code

The `citations` skill of the `acadus` plugin runs this check before a submission or after references are added. It uses the `acadus_check_citations` tool of the `acadus` server, the `cite_check` tool or the command. See [the Claude Code plugin](../integrations/claude-code-plugin.md).
