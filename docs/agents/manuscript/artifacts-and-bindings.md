---
title: Artifacts and bindings
order: 120
description: How artifacts are declared and how values and figures bind into LaTeX, covering selectors, formats, ids, the generated values file and acadus.sty.
section: Manuscript
---

An artifact is a file a producer writes. A binding is the place in a `.tex` file that uses it. This page gives the exact syntax for both sides, the selector and format rules for values, the generated values file, and `acadus.sty`. Manifest keys are in [manifest.md](manifest.md), and the model behind these terms is in [concepts.md](concepts.md).

## Value artifacts

A value artifact reads one number or string out of a JSON or CSV file.

```yaml
artifacts:
  - id: acc
    kind: value
    path: results/metrics.json
    selector: json:accuracy
    format: ".2%"
```

In the manuscript, `\acadusvalue{acc}` then prints the formatted value, for example `84.44%`.

### Ids

An id is one or more of `A-Z`, `a-z`, `0-9` and `_`. This is what the binding patterns match, and what the bundled manifest schema enforces. The manifest parser itself does not check the characters, so an id with a hyphen loads but never matches a binding. Ids are unique across the whole manifest, not per producer.

### Selectors

A selector names one cell or field in the artifact's file. The prefix picks the extractor, and the `csv:` prefix is required to select CSV. Anything else is read as a JSON selector.

| Selector | Form | Notes |
|---|---|---|
| JSON | `json:<path>` or `$<path>` | `<path>` is a chain of `.key` and `[index]` segments, for example `json:best.accuracy` or `json:runs[0].loss`. `$` alone selects the whole document. There are no wildcards or filters. A negative or out-of-range index finds nothing |
| CSV | `csv:col=<name or index>,row=<index or last>` | The first non-blank line is the header. Rows count from 0 below the header. `col` is a 0-based index when it is an integer and otherwise a header name, compared after trimming and ignoring case. Blank lines are skipped. A cell wrapped in double quotes is unquoted |

What the selector yields.

| Found | Text used |
|---|---|
| String | The text, unquoted |
| Number | The literal as written in the file (`0.50` stays `0.50`) |
| `true`, `false`, `null` | Those words |
| Object or array | Compact JSON |
| CSV cell | The cell, trimmed |

A selector that finds nothing makes the value unavailable. A value with no available text is skipped when the values file is written, and shows `[acadus:<id>]` in the PDF if it was never written. The byte-exact selector rules are in [../exp/run-format.md](../exp/run-format.md#selectors).

### Formats

`format` turns a number into text. Text that is not a number passes through unchanged. The first rule that applies wins.

| Format | Result for `0.8765` |
|---|---|
| none | `0.8765` |
| starts with `%`, a printf pattern such as `%.3f` or `%8.1f` | `0.877` |
| ends with `%`, such as `.2%` or `.1%` | The value times 100 with that many decimals, then `%`: `87.65%`, `87.7%`. With a missing or non-numeric precision the default is 2 |
| ends with `f`, such as `.3f` | `0.877`. The precision defaults to 2 |
| anything else | Treated as a printf pattern. `0.00` contains no conversion, so it is literal text and the value is `0.00` |

Rules that matter for hashes.

- Formatting follows Java `String.format` under the root locale, so the decimal separator is always `.`, whatever the machine locale.
- Rounding is half-up on the shortest decimal digits of the number, so `1.005` with `.2f` gives `1.01`, `0.125` gives `0.13` and `2.5` with `.0f` gives `3`.
- The strictly specified set is literal text, `%%` and `%[flags][width][.precision]f` with the flags `-`, `+`, space, `0`, `,` and `(`. Only these formats produce an output hash that is compared in the fingerprint. The conversions `%e`, `%g`, `%s`, argument indexes and the `<` and `#` flags still render in the IDE, but they have no output hash, so `OUTPUT_DRIFTED` cannot be reported for those artifacts.
- When Java would throw on a pattern (`%d` on a decimal number, an unknown conversion, a lone `%`), the raw extracted text is the value.

## Figure artifacts

```yaml
artifacts:
  - id: fig_loss
    kind: figure
    path: figures/loss.pdf
```

A figure needs no selector. Its hash is the hash of the file bytes. The manuscript includes the file itself, and a rerun changes the file on disk, so a figure needs no values file entry.

## Bindings in LaTeX

Three forms bind a figure or value. All use the same ids.

| Form | Example |
|---|---|
| Value macro | `The test accuracy is \acadusvalue{acc}.` |
| Figure comment | `% acadus:figure id=fig_loss` on the line above `\includegraphics{figures/loss.pdf}` |
| Figure option | `\includegraphics[width=\linewidth,acadus=fig_loss]{figures/loss.pdf}` |

How each is found.

- `\acadusvalue{id}` matches `\\acadusvalue\s*\{([A-Za-z0-9_]+)\}`, so white space before the brace is accepted.
- A figure comment is `%\s*acadus:figure\s+id=<id>`. It binds the `\includegraphics` that follows it, with only white space between. A comment with other text or another macro between does not bind. When two binding sources apply, the nearest wins in VS Code. In the JetBrains plugin, the option-less `\includegraphics` form is tried first, so an option-less `\includegraphics` further down the file can take the comment's binding.
- The `acadus=<id>` option sits among the other `\includegraphics` options. It is ignored when the same id is already bound by a comment.
- Text inside `verbatim`, `lstlisting` and `minted` environments is blanked before matching, so examples that show these macros do not bind.
- LaTeX `%` comments are not stripped for the macro form. `% \acadusvalue{acc}` still counts as a binding to `acc`. Keep this in mind before commenting out a value you want unbound.
- A binding records the rendered text it last showed (read back from the values file). It is the reference for `VALUE_MISMATCH` (see [concepts.md](concepts.md#staleness)).

The same document can use one id any number of times. An id that no artifact declares is an unknown id and shows an error in the Issues view and a warning in the editor.

Create a figure binding from the editor with **Bind as Figure** (see [regeneration-and-propagation.md](regeneration-and-propagation.md#bind-as-figure)) or the agent tool `acadus_bind_figure`.

## The generated values file

Propagation writes every value artifact's formatted text into one file. The setting `acadus.latex.generatedValuesPath` (resource scope) sets the path, and the default is `acadus-values.tex`, resolved from the project root. With the default manuscript folder `paper/`, the style file finds it as `../acadus-values.tex`. Other settings of LaTeX are in [../ide/settings.md](../ide/settings.md).

```latex
%% Generated by Acadus, do not edit manually
%% Last updated: 2026-12-20T09:14:02.511Z

\expandafter\def\csname acadus@acc\endcsname{84.44\%}
\expandafter\def\csname acadus@n_train\endcsname{105}
```

| Rule | Detail |
|---|---|
| Content | One `\expandafter\def\csname acadus@<id>\endcsname{<escaped value>}` line per value artifact whose value can be read |
| Rewrite | The whole file is rebuilt from every producer's value artifacts on each write. A value that cannot be extracted is left out. Nothing is written when no value can be extracted |
| Edit | One undoable editor edit, followed by a save. Missing parent folders are created |
| When | After every successful regenerate or propagate. Before a compile, if the file is missing (`ensureValuesFileWritten`), which covers scripts that ran outside Acadus |
| Hand edits | Overwritten on the next write |

Characters escaped in values: `\ % $ # & _ { } ~ ^`.

| Character | Written as |
|---|---|
| `%`, `$`, `#`, `&`, `_`, `{`, `}` | `\%`, `\$`, `\#`, `\&`, `\_`, `\{`, `\}` |
| `~` | `\textasciitilde{}` |
| `^` | `\textasciicircum{}` |
| `\` | `\textbackslash ` (with a trailing space). Earlier plugin versions wrote `\textbackslash\{\}`, which printed `\{}`; both IDEs still read that form |

Reading is lenient in both IDEs, so a file written by either loads in the other. The VS Code reader also accepts the older `\newcommand{\acadusName}{...}` form, and the plugin reader accepts `\def` or `\newcommand` with either `\csname acadus@id` or `\acadusId`.

The rendered text that a binding remembers is read back from this file and unescaped.

If the path is not `acadus-values.tex`, `acadus.sty` does not find it. Add `\input{<path>}` to the document before the first use.

## acadus.sty

`acadus.sty` (version 0.1.4) is the LaTeX side. It is identical in both IDEs. Use it with `\usepackage{acadus}`.

| Part | Behavior |
|---|---|
| Values file | Loads `acadus-values.tex` from the document folder, or `../acadus-values.tex` when that does not exist. No other name is searched |
| `\acadusvalue{id}` | Prints the value stored under `acadus@<id>`. The underscore catcode is switched while the argument is read, so ids with `_` work. An id with no stored value prints `[acadus:<id>]` |
| `acadus=` key | A Graphics key that does nothing at compile time. It exists so `\includegraphics[..., acadus=id]` compiles |
| `\acadusfigure{id}` | A no-op marker macro |
| `acadus-values.sty` | A shim that loads `acadus`, kept for projects written for the older package name |

The compile service copies both style files into the working directory before compiling, and overwrites an outdated copy (the version line of the first ten lines decides). The scaffolder places `acadus.sty` in the manuscript root. A user needs only `\usepackage{acadus}`. Compile, root document and engine settings are in [latex-and-templates.md](latex-and-templates.md).

## Declaring artifacts from code

The editor can detect artifacts in Python, R, Julia, MATLAB/Octave and Stata scripts and write the manifest entry. The rest of this section describes the Python detection; [Detection in other languages](#detection-in-other-languages) follows it.

- **Heuristics.** A call qualifies if the callee is a plain or dotted name and the first string-literal argument is a project-relative path (not starting with `/` or `..`). Figure callees: `savefig`, `write_image`, `imsave`, `imwrite`, `save`, with the extensions png, svg, pdf, jpg and jpeg. Value callees: `dump`, `dumps`, `to_json`, `to_csv`, `write_text`, `write`, `savetxt`, with the extensions json, csv, tsv and txt. For other callees the extension decides. The suggested id is `fig_<stem>` for a figure and `<stem>` for a value. Sources over 2 MiB are not scanned.
- **PyCharm.** The intention **Acadus: Declare as artifact** (Alt+Enter on the call) and the action `Acadus.RegisterProducer`. The scan uses the Python PSI tree.
- **VS Code.** The quick fix and the command `acadus.declareArtifact` (**Declare as Artifact**), and `acadus.registerProducer`. The scan uses a bundled tree-sitter grammar.
- **Result.** The producer and artifact are written to `.acadus/manifest.yaml`. A colliding id gets a suffix (`_2`, `_3`). The default producer id is the script's file stem. The binding snippet is then copied to the clipboard and shown: `\acadusvalue{id}`, or a `% acadus:figure id=<id>` line above `\includegraphics{<path>}`.
- **Agent tools.** `acadus_detect_artifacts`, `acadus_declare_artifact`, `acadus_register_producer` (see [../ide/mcp-tools.md](../ide/mcp-tools.md)).

### Detection in other languages

The language comes from the file extension: `.R` and `.r` (R), `.jl` (Julia), `.m` (MATLAB or Octave), `.do` (Stata). Detection reads one line at a time. Comments are removed first (`#` in R and Julia, `%` in MATLAB and Octave, a line starting with `*` and `//` in Stata), and a comment marker inside a string literal does not start a comment. A call is detected when its path argument is one string literal, single or double quoted. A path built with `paste0`, `file.path`, `joinpath`, `fullfile`, a variable or a Stata macro (`$out`, `` `dir' ``) is not detected, and neither is a call whose arguments continue on the next line. Paths are returned as written. Nothing is run.

The kind is `figure` for the extensions `.pdf`, `.png`, `.svg`, `.jpg`, `.jpeg` and `.eps`, and `value` for `.json`, `.csv`, `.tsv`, `.txt` and `.tex`. A call with another extension, or none, is not detected. The suggested id is `fig_<stem>` for a figure and `<stem>` for a value, as for Python.

| Language | Calls (the path is the first string literal argument unless the position is given) |
|---|---|
| R | `ggsave("p")` or `ggsave(filename = "p")`, `pdf("p")`, `png("p")`, `svg("p")`, and with the path as the second argument `write.csv(x, "p")`, `write_csv(x, "p")`, `readr::write_csv(x, "p")`, `jsonlite::write_json(x, "p")`, `write_json(x, "p")`, `writeLines(x, "p")`. A `pkg::` qualifier is accepted on any of them |
| Julia | `savefig("p")` or `savefig(fig, "p")`, `save("p", ...)`, `CSV.write("p", ...)`, `JSON.print("p", ...)`, `JSON3.write("p", ...)`, `open("p", "w")` (a call without the `"w"` mode is not detected) |
| MATLAB and Octave | `saveas(fig, "p")`, `exportgraphics(fig, "p")`, `print(fig, "p", ...)` or `print("p", ...)`, `writetable(T, "p")`, `writematrix(M, "p")`, `fopen("p", "w")` (the file of a `jsonencode` written this way) |
| Stata | `graph export "p"` or `graph export p`, `export delimited [varlist] using "p"`, `outsheet [varlist] using "p"`, `esttab [names] using "p"`, `putexcel set "p"` |

In MATLAB and Octave a `'` after a name, a closing bracket or another `'` is the transpose operator, not the start of a string.

**Register as Producer** and `acadus_register_producer` write the producer as a `run:` block of the matching kind (`r`, `julia`, `matlab` or `octave`, `stata`) and raise the manifest to version 2. A `.m` script is registered as `matlab` unless the setting `acadus.languages.mPreference` is `octave` (see [../ide/settings.md](../ide/settings.md)). A new producer made by `acadus_declare_artifact` for one of these scripts gets the same block. **Declare as Artifact** at the caret and the Python intention work on Python files only. The producer id defaults to the file name without its extension.

The test cases for these rules are in `vscode/packages/core/test/fixtures/language-detection/cases.json`.

### The Python helper

A script can declare its own producer and artifacts at run time with the Python package `acadus_exp.artifact` (`run_context`, `figure`, `value`). The call writes the declaration into the run record, and Acadus merges it into the graph, so no manifest entry is needed. The API is in [../exp/artifacts.md](../exp/artifacts.md). Built-in runs set the environment variable `ACADUS_PROJECT_ROOT`. The helper needs Python 3.12 or later. It replaces the older `acadus-provenance` package, and the old `acadus` import still works as a shim.

## Runs outside the IDE

A script run by hand writes a new output but no fingerprint, so its artifact shows `OUTPUT_DRIFTED`, or `VALUE_MISMATCH` for a value whose number changed. **Propagate from Current Outputs** records the output as it is and updates the values file without running the script (see [regeneration-and-propagation.md](regeneration-and-propagation.md#propagate-from-current-outputs)).
