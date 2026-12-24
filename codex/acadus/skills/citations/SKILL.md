---
name: citations
description: Check that the entries of a BibTeX file are real papers with the right title, authors, year and venue, and say whether each paper is in the user's knowledge base. Use before submitting a manuscript, after adding references, when a citation looks invented or wrong, or when the user asks to verify a .bib file.
---

# Checking citations

Language models invent references. A title that sounds right, a plausible author list and a DOI that points
somewhere else are common. This skill checks every entry of a `.bib` file against Crossref, OpenAlex and arXiv
and reports what does not match.

The check comes from acadus-kb, so the `acadus-kb` program must be installed, version 3.0.0 or later
(`uv tool install acadus-kb`). Three routes give the same report.

- The MCP tool `acadus_check_citations` of the `acadus` server, when the project has a manuscript. It is read-only
  and starts no model. With no input it checks the first `.bib` file the manuscript's root document declares.
  Optional inputs are `bibPath` (the `.bib` file, relative to the project), `only` (a list of citation keys) and
  `offline`. It returns the acadus-kb JSON report, with the same fields as below, and it can take a minute for a
  long bibliography. Its errors are plain text: acadus-kb is not installed or too old, or no bibliography is
  declared. Pass `bibPath` in the second case.
- The MCP tool `cite_check` of the `acadus-kb` plugin. It is read-only. Its input is `bib` (a path to the file, or
  the BibTeX text), and optionally `only` (a list of citation keys), `offline` and `timeout`. It returns JSON.
- The command `acadus-kb cite-check path/to/references.bib`, with `--json` for one JSON line, `-q` to print only
  that line, `--only KEY ...` to check some keys (put the file first), `--offline` and `--timeout S`. The exit
  code is 0 when every entry is verified or skipped, 1 when one is a mismatch or not found, and 2 for a usage
  error.

Prefer `acadus_check_citations` when the tool is available, because it finds the `.bib` file and the project's
knowledge base for you. Use `cite_check` or the command for a `.bib` file outside a manuscript project, or when the
BibTeX is only text. The person can also run the same check in the editor with **Check Citations** (VS Code and
PyCharm), which lists the problem entries.

The lookups go over the network, so they need a connection and take a few seconds per entry. Results are cached,
so a second run is quick. `offline` uses only the knowledge base and the cache, which gives a fast pass over
papers the person already has and marks everything else `not_found` because nothing was looked up. Do not treat an
offline `not_found` as a verdict. Setting `ACADUS_KB_MAILTO` sends a contact address to the services.

In Codex, pass `projectPath`, the absolute path of the folder you work in, on every `acadus_*` call. The plugin's server starts in the plugin's own folder and does not know the project.

## Reading the result

The report has `status` (`success` or `issues`), a `summary` (`total`, `verified`, `mismatch`, `not_found`,
`skipped`, `in_kb`, `lookup_errors`) and one item per entry in `entries`. Each entry has its `key`, a `status`, a
`reason`, the `bib` fields, the `found` record, a list of `differences` (each with `field`, `bib` and `found`), a
`kb` block (`in_kb`, `paper_id`) and sometimes a `closest` candidate.

| Status | Meaning | What to do |
|---|---|---|
| `verified` | An identifier resolved, or title, authors and year matched, and the record agrees with the entry. | Nothing. |
| `mismatch` | The paper exists, but a field differs. | Show the person each difference (entry value against `found` value). Fix the entry from `found` when the record is clearly right, for example a typo in the title, a wrong year or a missing author. Ask when you cannot tell which side is right. |
| `not_found` | Nothing matched, or the services could not be reached. | The reference may be invented or wrong. Check `lookup_errors` in the summary first: when it is above zero, rerun later. Otherwise search for the real paper (title words, authors, the claim it is cited for), look at `closest` when present, and ask the person which paper they meant. |
| `skipped` | Too little to look up, such as a web page or software without an author. | Check these by hand. |

With a knowledge base attached, `kb.in_kb` says whether the paper is in it and `kb.paper_id` gives its id.
Mention papers that are cited but missing from the knowledge base, since the person may want to add them.

## Before submitting

For a whole check against a venue's rules (page limit, anonymity, required sections, leftovers and these
references), use the MCP tool `acadus_submission_check` of this plugin. It needs an acadus-kb with
`submit-check`. A `could_not_verify` finding was not tested, so do not report it as an error.

## Rules

- Never delete a bibliography entry or a `\cite` on your own. A reference you cannot verify stays in the file
  until the person decides.
- Never invent a missing field. Take values from `found` only.
- Edit the `.bib` file only for mismatches you showed the person. Keep the citation key unchanged so the
  manuscript still resolves.
- Report the counts, then each mismatch and each `not_found` entry with its key and the differing fields. Keep the
  report short when everything verified.
