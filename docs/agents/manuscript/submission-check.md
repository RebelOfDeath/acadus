---
title: Submission check
order: 185
description: Checking a manuscript against a venue's rules before submitting, with the venues, every check and its label, the report format and the command.
section: Manuscript
---

The submission check reads a manuscript and its compiled PDF and lists what breaks, or may break, the rules of a venue. Each finding names the rule with its link, shows where it was seen and has one of three labels.

| Label | Meaning |
|---|---|
| `wrong` | Measured exactly in the source or the PDF |
| `looks_wrong` | A sign of a problem that a person has to judge |
| `could_not_verify` | Not tested, with the reason |

The check never compiles and never changes the manuscript. It needs no model and no knowledge base. A report without findings means that these checks found nothing. It does not mean that the paper meets every rule of the venue.

## Venues

The rules are data files, one per venue and year, in `kb/src/acadus_kb/submitcheck/venues/`. Every rule carries the URL it was read from, and each file the date it was read (2026-12-24). The rules are those for a submission under review. Camera-ready rules are not checked.

| Id | Venue | Main text | Style file | Paper | Sources |
|---|---|---|---|---|---|
| `neurips-2026` (`neurips`) | NeurIPS 2026, main track | 9 pages | `neurips_2026.sty` | US letter | [Main Track Handbook](https://neurips.cc/Conferences/2026/MainTrackHandbook), [template](https://media.neurips.cc/Conferences/NeurIPS2026/Formatting_Instructions_For_NeurIPS_2026.zip) |
| `icml-2027` (`icml`) | ICML 2027, main track | 8 pages | `icml2027.sty` | US letter | [Author instructions](https://icml.cc/Conferences/2027/AuthorInstructions), [style files](https://media.icml.cc/Conferences/ICML2027/styles/icml2027.zip) |
| `iclr-2027` (`iclr`) | ICLR 2027 | 9 pages | `iclr2027_conference.sty` | US letter | [Author guide](https://iclr.cc/Conferences/2027/AuthorGuidelines), [style files](https://media.iclr.cc/Conferences/ICLR2027/iclr-2027-style-files.zip) |
| `acl-arr-2026` (`acl`) | ACL Rolling Review, long paper | 8 pages | `acl.sty` | A4 | [Call for papers](https://aclrollingreview.org/cfp), [formatting](https://acl-org.github.io/ACLPUB/formatting.html), [checklist](https://aclrollingreview.org/authorchecklist), [references](https://aclrollingreview.org/references) |
| `acl-arr-2026-short` (`acl-short`) | ACL Rolling Review, short paper | 4 pages | `acl.sty` | A4 | As above |

The short name in parentheses means the newest year of the venue in the installed version. Without `--venue`, the venue is guessed from the style package the manuscript loads, and `acl` means the long paper. When the year of a rule file is over, the report warns that the rules may be old.

## What is checked

| Check | `wrong` | `looks_wrong` | `could_not_verify` |
|---|---|---|---|
| Page limit, in the PDF | The main text ends after the limit, with at least three lines on the extra page | It runs onto the extra page by one or two lines | The end of the main text is not found, there is no PDF, or the PDF is older than the source |
| Page size and margins, in the PDF | A page size other than the venue's, text or an image more than 4 pt outside the text block on the left or right, a body font smaller than the venue's | Three or more lines above or below the text block, a larger body font | |
| Style file | Another style or year of the style is loaded | The project's style file differs from the official one (compared by SHA-256, with Windows line ends normalised) | The style file is not in the project |
| Layout in the source | | `geometry`, `fullpage`, `savetrees`, `titlesec`, changed page dimensions or line spacing, negative `\vspace` or `\vskip`, with the line | |
| Anonymity | A final, accepted or preprint option or command, author names or an e-mail address on page 1, an author's surname in the PDF metadata, a link to an account of the project's git remote, an acknowledgements section (NeurIPS, ICML) | "our previous work" and similar phrasing, other metadata authors, other links to repositories and file services, an acknowledgements section (ICLR, ACL) | |
| Leftovers | A `\todo`, TODO or FIXME that the PDF shows, white text on white | TODO in the source that the PDF does not confirm, placeholders such as `XX.X` or `[Author Name]`, text from a chat answer, `??` or `[?]` in the PDF, tiny or unpainted text | |
| References and labels | A missing label or citation key that the PDF shows as `??` or `[?]` | The same without a PDF to confirm it, an entry that differs from the record found | An entry that no lookup confirmed |
| Required sections | A missing section (NeurIPS paper checklist, ICML AI Disclosure and Impact Statement, ICLR AI use statement, ACL Limitations), unanswered NeurIPS checklist questions | The checklist's instruction block is still there | A `.tex` file that could not be read |

Comments, `verbatim`, `lstlisting`, `minted` and `\iffalse` blocks are not read as text. Which files belong to the manuscript follows `\input`, `\include`, `\subfile` and `\import` from the main file.

A cause that shows on several pages is one finding, which names the pages and points at the first one (margins, hidden text).

**Where the main text ends.** The check looks for the first heading in the PDF that starts the material the venue does not count: the references, the appendix, or a run of uncounted sections before the references (acknowledgements, ACL's Limitations and ethics, ICML's impact and AI disclosure statements, ICLR's AI use, ethics and reproducibility statements). The headings come from the source, so a section called Limitations in the middle of the paper still counts. When the PDF has no more pages than the limit, nothing needs to be found.

**References.** The entries that the manuscript cites are looked up as by [`acadus-kb cite-check`](../kb/citation-check.md). ACL Rolling Review publishes which reference errors it counts as severe and which as mild, and the finding says which one applies. NeurIPS, ICML and ICLR publish no such grading. A lookup that finds nothing means `could_not_verify`: the paper may be real and absent from Crossref, OpenAlex and arXiv. The findings for the other venues name what each says about who answers for references ([NeurIPS handbook](https://neurips.cc/Conferences/2026/MainTrackHandbook), [ICML policy for authors](https://icml.cc/Conferences/2027/UseOfGenerativeAIByAuthors), [ICLR AI policy](https://iclr.cc/Conferences/2027/AIPolicyForAuthors)).

**Never checked:** whether the claims and checklist answers are true, vector drawings outside the margins, supplementary files, the fields of the submission form, and camera-ready rules. The report lists these under `not_checked`.

## Command

```bash
acadus-kb submit-check paper/main.tex --venue icml
acadus-kb submit-check paper/main.tex --venues
```

| Option | Effect |
|---|---|
| `--venue ID` | A venue id or short name. Guessed from the style file when left out |
| `--venues` | Lists the venues, and the guess for the file if one is given |
| `--pdf FILE` | The compiled PDF. Default: the file next to the `.tex` file, or in `build/`, `out/` or `output/` |
| `--json` | The report as one JSON line. `-q` does the same |
| `--offline` | References are looked up in the cache of earlier lookups only |
| `--no-references` | References are not looked up |
| `--timeout S` | Seconds to wait for each request (default 20) |

Exit code 0 means no findings, 1 means findings of any label, and 2 a usage error (no such file, an unknown venue). The read-only MCP tool `submit_check` of [acadus-kb](../kb/mcp.md) runs the same check with `tex`, `venue`, `pdf` and `offline`.

## In the editors

**Check Before Submission** runs the same check from PyCharm (**Tools > Acadus**, or the manuscript folder's **Acadus** submenu) and VS Code (**Acadus: Check Before Submission**, or the manuscript folder's **Acadus** context menu).

1. Choose a venue. The one whose style the manuscript loads is marked and offered first.
2. When the PDF of the root document is missing or out of date, Acadus compiles it with the configured engine. A failed compile is named in the report, and the check still runs on what is there.
3. acadus-kb checks the files on disk, so open documents are saved first.
4. The report opens with a link for every place and every rule.

| | PyCharm | VS Code |
|---|---|---|
| Report | A window that stays open beside the editor | A panel beside the editor |
| In the editor | The lines of `.tex` files are marked until they are edited (needs TeXiFy, like the other Acadus inspections) | Every finding with a file and a line is in the Problems panel, `.bib` entries too |

The editors use the acadus-kb of this machine, found through **acadus-kb executable** (PyCharm) or `acadus.knowledgeBase.executablePath` (VS Code). An acadus-kb without the command gives `acadus-kb <version> has no submit-check command; Check Before Submission needs a newer acadus-kb. Upgrade with `uv tool upgrade acadus-kb`.`

### Results findings

acadus-kb does not know the project's graph, so the editors add these findings from the manifest. A folder without a manifest gets a note that the results were not checked.

| Finding | Label |
|---|---|
| The text shows a value that differs from the current result | `wrong` |
| A [text rule](text-rules.md) is broken | `wrong` |
| A result the paper shows is stale because an input or an output file changed | `looks_wrong` |
| A result the paper shows has no recorded run, a missing output file or a record with another fingerprint version | `could_not_verify` |
| A text rule cannot be tested or read, or waits for review | `could_not_verify` |

Stale results give one finding for each reason, which names the artifacts.

### Numbers typed by hand

The editors read the manuscript's `.tex` files (the report's `files`) and compare decimal numbers with the displayed values of the tracked results. Nothing is edited.

| Finding | Label |
|---|---|
| A number in the prose, a caption or a table that equals a tracked value, typed without `\acadusvalue` | `looks_wrong` |
| Decimal numbers in a table that equal no tracked value, one finding for each table with the count and the first three | `could_not_verify` |

A match counts when the number has at least two significant digits after the point (`0.953`, `12.05`), or is a percentage with at least one (`92.4\%`). Coarser numbers such as `0.9` or `0.05` and whole numbers are not compared, since they match by chance. Left out are comments, `verbatim` and `\iffalse` blocks, the preamble and macro definitions, display math, definitions and bounds in inline math (`$\alpha = 0.95$`), TikZ pictures, lengths and other command arguments, citations, references and links, versions and dates, the venue checklist, the bibliography, and files that a producer writes. A project without a tracked value gets neither finding.

### Agents and the CLI

The MCP tool [`acadus_submission_check`](../ide/mcp-tools.md#acadus_submission_check) returns the same report. `acadus submit-check [main.tex] [--venue ID] [--offline] [--no-compile] [--json]` of the [headless CLI](../integrations/headless-cli.md) prints it, and exits with 1 when there are findings or the check could not run.

## Report

```json
{
  "status": "issues",
  "venue": {"id": "icml-2027", "name": "ICML 2027, main track submission", "year": 2027, "read": "2026-12-24", "guide": "https://...", "old": false},
  "project": "/path/to/project",
  "tex": "paper/main.tex",
  "files": ["paper/main.tex"],
  "pdf": {"path": "paper/main.pdf", "pages": 9, "stale": false},
  "warnings": [],
  "findings": [
    {"check": "format", "code": "negative-space", "label": "looks_wrong", "message": "Negative vertical space.",
     "rule": {"text": "...", "url": "https://..."}, "file": "paper/main.tex", "line": 40, "page": null, "evidence": "\\vspace{-2mm}"}
  ],
  "notes": [],
  "not_checked": ["..."],
  "summary": {"wrong": 0, "looks_wrong": 1, "could_not_verify": 0}
}
```

`status` is `success` without findings, `issues` with them, and `failure` (with a `reason`) from the MCP tool when the check could not start. `check` is one of `pages`, `format`, `anonymity`, `sections`, `references`, `leftovers` or `results`. The editors add the `results` findings, which the Python package cannot know. `file` paths are relative to `project`.

## Untrusted input

The `.tex` files and the PDF are read as data. No TeX is run, git is not run, and nothing in the PDF is executed. Files of the manuscript are read only inside the project folder (the nearest folder with `.acadus/` or `.git`, else the folder of the main file), up to 200 files of 2 MB each. A PDF is read up to 100 MB, 300 pages and 90 seconds, and the report says when a bound was reached.
