# Spike: Python parsing for artifact detection (D8)

## Recommendation

Use web-tree-sitter with the tree-sitter-python grammar (WASM), loaded lazily on first use. Keep the decision rules in one plain function (`fromRawCall` in `spikes/python-parse/src/rules.ts`) and keep the case table (`spikes/python-parse/test/cases.ts`), so the backend can be swapped for the regex one without touching the rules or the tests.

Measured, on 68 cases and a 5023-line file (details below):

| | tree-sitter | regex (lexer pass plus bracket counting) | naive single regex |
|---|---|---|---|
| Cases passed | 68 of 68 | 67 of 68 | 50 of 68 |
| Code and data shipped in the extension | 738 KB (171 KB zipped) | 4 KB (2 KB zipped) | under 1 KB |
| Cold load (module, WASM runtime, grammar) | about 7 ms | none | none |
| Parse and detect, 5023 lines, 177 KB | 33 ms median | 8 ms median | 56 ms median |
| Disagreements with tree-sitter on 12,464 stdlib files (4.6 M lines) | none | 1 file | not run |

Why tree-sitter, given that the regex backend is nearly as accurate:

- The Kotlin rule is "first argument of a call that is a string literal". That is a statement about the syntax tree. The tree-sitter backend states it as such (a `call` node, its `function` field, the first `string` or `concatenated_string` child of `arguments`). The regex backend reimplements enough of Python's lexing and bracket structure to approximate it, and one case already breaks it (Python 3.12 f-strings that reuse their own quote type). In the stdlib corpus, the single disagreement is a lexer desync earlier in a test file with deliberately odd string syntax, after which a real call was missed.
- Later improvements that the plan lists as open (resolving a variable that holds a path, following `Path(...) / "x.png"`, ranges for a code action on the call) need a tree. The regex backend would have to be replaced at that point.
- The cost is small and paid once: 171 KB zipped in the VSIX, 5 ms of WASM initialisation, about 8 MB of resident memory after load, no activation cost when loaded on first use.

Reasons to pick the regex backend instead: it is synchronous, 4x faster, has no WASM files to ship, and reaches 67 of 68 cases. If bundle size or load order becomes a problem, it is a safe fallback. Neither backend is slow enough to matter: 33 ms for a 5000-line file is below the debounce a save-triggered scan would use.

The plan's estimate of "about a megabyte" is high: the measured addition is 0.74 MB uncompressed.

## What the Kotlin does

`engine/PythonArtifactHeuristics.kt` (79 lines) is used by Declare Artifact (`DeclareArtifactIntention`, one call), Register Producer (`RegisterProducerAction`, whole file) and the MCP tool behind `detect_artifacts` (`ManifestToolset.kt`, whole file, then `distinctBy { it.path }`). There is no Kotlin test for it. The rules, read from the code:

1. Visit every `PyCallExpression` in the file, in document order (outer calls before inner ones; decorators count as calls).
2. The callee must be a reference expression: a bare name or a qualified name (`plt.savefig`, `figs[0].savefig`, `get().to_csv`). It is the last name that counts. Calls on subscripts or call results (`handlers["save"](...)`, `make()(...)`) are skipped.
3. Take the first positional argument that is a string literal (adjacent literals are one literal). Keyword arguments (`path_or_buf="a.csv"`) never match, and neither do concatenations, `%` formatting, `.format`, parenthesised literals or conditionals.
4. Skip the path if it starts with `/` or `..`.
5. The extension is the text after the last `.`, lower-cased. Kind: figure callee (`savefig`, `write_image`, `imsave`, `imwrite`, `save`) with a figure extension (`png`, `svg`, `pdf`, `jpg`, `jpeg`) is a figure; value callee (`dump`, `dumps`, `to_json`, `to_csv`, `write_text`, `write`, `savetxt`) with a value extension (`json`, `csv`, `tsv`, `txt`) is a value; otherwise any callee whose literal has a figure extension is a figure, and a value extension is a value; otherwise no candidate. The callee lists therefore only matter when a callee and an extension disagree.
6. The id is the file name without extension, with `fig_` prepended for figures. Only `/` splits the name (a backslash stays in the id).
7. The reported line is the line where the call expression starts, which is the line of the first name in a chain.

The task text mentioned `open(..., 'w')` and `with open(...)` blocks. The Kotlin has no rule for `open` or its mode. `open("results/summary.txt", "w")` is found because the first literal ends in a value extension. The mode literal `"w"` has no extension and is ignored.

## Behaviour that looks wrong in the Kotlin

These are ported as they are (cases in the `quirks` and `paths` groups). They belong in `PORT_NOTES.md` for C2, following rule 5 of the brief.

- Reading is reported as an artifact: `pd.read_csv("data/in.csv")` and `open("data/raw.txt")` produce value candidates, because the extension fallback has no write check.
- Any call whose first string literal ends in a known extension matches, including `print("Saved to out.png")`, which yields a figure with the path `Saved to out.png` and the id `fig_Saved to out`.
- Paths built in code are missed: `Path("results") / "m.json"`, `os.path.join("results", "a.png")` and a variable holding a path find nothing. Two accidental hits follow from the fallback: `Path("results/m.json").write_text(s)` is found through the `Path(...)` call, and `os.path.join(OUT, "a.png")` is found through the inner `join` call.
- Keyword paths are never matched (`df.to_csv(path_or_buf="a.csv")`, `open("a.txt", mode="w")` is found only through the positional path).
- `np.save("a.npy", x)` and any path without a known extension (`.parquet`, `.pkl`, `.npy`, `.html`) are not found, although `save` is a figure callee.
- A Windows path in a raw string keeps its backslashes in the id.

## Assumptions about PSI that were not run

The cases marked `psiAssumption: true` rest on how PyCharm's `PyStringLiteralExpression.stringValue` behaves, which was read from memory of the platform code and not run. A short Kotlin test in acadus-plugin that feeds these sources to `candidatesInFile` would settle them. They are:

- f-strings: `stringValue` is assumed to keep the replacement field text (`figures/{name}.png`). The port reports such a path with the braces and an id like `fig_{name}`. If PSI drops the fields, the expected value changes in three cases; the rules do not change.
- A decorator (`@register("results/x.json")`) is assumed to be a `PyCallExpression`, so it is found.

All expected values come from reading the Kotlin, not from running it. "Accuracy" here means agreement with that reading. The one run that touches ground truth is the corpus comparison, which only compares the two backends with each other.

## Cases

`spikes/python-parse/test/cases.ts` has 68 cases in six groups: plugin rules (savefig, to_csv, json.dump, `with open`, aliased imports, case-insensitive extensions, absolute and parent paths, duplicates), strings (f-strings including nested same-type quotes, triple quotes, prefixes, adjacent literals, concatenation, `%` and `.format`, keyword arguments, unicode, `#` inside strings, escapes, raw strings), syntax (patterns in comments, strings and docstrings, multi-line calls, comments between arguments, chains over several lines, a syntax error elsewhere, CRLF, empty and blank files, definitions that look like calls, decorators, generators, unterminated triple quotes), paths built in code (pathlib, `os.path.join`, variables), quirks, and structure (calls in classes, comprehensions, lambdas, nested and same-line calls, tabs and backslash continuations).

Run them:

```bash
cd spikes/python-parse
npm install
npx vitest run                 # 204 tests: each backend against each case; known failures are pinned with it.fails
npx tsx scripts/accuracy.ts -v # per-backend pass counts and diffs
```

`test/detectors.test.ts` lists the known failures per backend. The check is exact: a fixed bug turns its `it.fails` red until the list is updated. Failures that were found:

- tree-sitter: none.
- regex: Python 3.12 f-string that reuses its quote (`f"{cfg["dir"]}/a.png"`). The lexer regex ends the string at the inner quote.
- naive regex (one regex over the raw text, first argument only): 18 failures. It reports calls inside comments, strings and docstrings, misses triple-quoted and adjacent-literal paths, treats `"a_%d.png" % i` and `"a.png" if x else "b.png"` as literals, matches `def` and `class` lines, and misses a literal that is not the first argument. Do not use it.

The regex backend's design: one regex pass blanks comments and string bodies while keeping offsets; a second finds `name(`, a bracket counter finds the closing parenthesis and splits top-level commas, and an argument counts when it consists only of string tokens. It needed three fixes to reach 67 of 68 (backslash-newline as whitespace, keyword filtering for `def` and `class`, walking back over the chain for the line number), which is the maintenance cost the tree backend avoids.

## Measurements

Machine: macOS, Node 24.22.1, web-tree-sitter 0.27.2, tree-sitter-python 0.25.0 (its npm package ships the prebuilt grammar, 447 KB). Both are MIT licensed. Numbers are from `scripts/bench.ts`, `scripts/coldstart-bundle.cjs`, `scripts/bundle.mjs`, `scripts/leak.ts` and `scripts/corpus.ts`; they vary a few percent between runs.

**Size** (esbuild, CommonJS, minified, Node target):

| File | Size | Zipped |
|---|---|---|
| tree-sitter backend bundle (includes web-tree-sitter) | 85.1 KB | 21.4 KB |
| web-tree-sitter.wasm (runtime) | 205.8 KB | 81.7 KB |
| tree-sitter-python.wasm (grammar) | 447.2 KB | 67.8 KB |
| Total, tree-sitter | 738.0 KB | 171.0 KB |
| regex backend bundle | 4.2 KB | 2.0 KB |

**Load time** (five fresh processes, bundled build, WASM from disk): `require` of the bundle 2.5 ms, `Parser.init` plus `Language.load` 4.5 to 5.0 ms, first parse of a one-line file 2.2 ms, resident memory up 8.2 to 8.5 MB.

**Parse time**, synthetic 5023-line script (177,609 bytes, 772 candidates, built by `scripts/largeSource.ts` from a repeated block with figures, CSV and JSON writes, a docstring and a comment that contain decoy calls):

| Backend | First run | Median of 30 | Candidates |
|---|---|---|---|
| tree-sitter | 47.5 ms | 32.6 ms | 772 |
| regex | 10.5 ms | 7.7 ms | 772 |
| naive regex | 55.9 ms | 55.6 ms | 965 (decoys) |

The naive regex is slow because its line lookup is quadratic; it could be made faster, which does not matter given its accuracy. The tree-sitter time includes walking the nodes through the WASM boundary (`descendantsOfType('call')`, then field lookups and `text` per call), which is where most of it goes.

**Memory**: parsing the 5023-line file 820 times with `tree.delete()` after each parse, resident memory plateaus (148 MB after 20 parses, 246 MB after 420 and after 820, with a forced collection). The JS-side allocation per parse is large because every `Node` is a JS object; a typical script of a few hundred lines is an order of magnitude smaller.

**Real code**: both backends over every `.py` file under the Python 3.12 install (including the stdlib tests and pip's vendored packages): 12,464 files, 4,586,215 lines, 781 candidates from tree-sitter and 780 from the regex backend, identical output on 12,463 files. Total time 19.4 s versus 4.2 s. The stdlib has few artifact writers, so this checks robustness on odd syntax more than it checks detection.

## What C2 needs to know to use it

- Interface: `Detector { detect(source: string): Candidate[] }` with `Candidate { kind, path, suggestedId, line }`, shared `rules.ts`, backend in `treeSitterDetector.ts`. The Kotlin `ArtifactCandidate` also carries the PSI call element; the VS Code side needs a range, so extend `RawCall` with `startPosition` and `endPosition` (available as `node.startPosition` and `node.endPosition`).
- Bundling gotcha: esbuild picks the `import` condition and bundles `web-tree-sitter.js`, which reads `import.meta.url`; in a CommonJS bundle that is empty and `Parser.init` throws `ERR_INVALID_ARG_VALUE`. `scripts/bundle.mjs` aliases the package to `web-tree-sitter.cjs`, which works. If the extension is bundled as ESM, the default entry is fine.
- Ship both WASM files next to the bundle (copy in the build script) and pass their absolute paths: `Parser.init({ locateFile: () => runtimePath })` and `Language.load(grammarPath)`. Both accept a `Uint8Array` as well.
- Initialise once, lazily, and share the `Parser`. Call `tree.delete()` after each parse (the detector does); call `parser.delete()` on deactivate.
- `Parser.parse` is synchronous. For a 5000-line file the block is about 35 ms. Debounce calls from save events and skip files above a size limit (for example 2 MB).
- Syntax errors do not stop detection: the tree-sitter grammar recovers and the `a syntax error elsewhere does not hide a valid call` case passes.
- CRLF files work, and line numbers are 1-based rows of the call node's start.
- Grammar upgrades: tree-sitter-python 0.25.0 loaded under web-tree-sitter 0.27.2 without a version complaint. Pin both versions and upgrade them together, since a grammar built with a newer ABI than the runtime supports fails at `Language.load`.
- `@vscode/tree-sitter-wasm` (the grammars VS Code ships) was not evaluated; the extension cannot rely on VS Code's internal copy in any case.

## Open questions

1. Should the port keep the quirks above (reads reported as artifacts, `print("x.png")` matches)? The plan says port as is and add `PORT_NOTES.md` entries. The lead may prefer to fix them in both IDEs together.
2. A Kotlin test for `PythonArtifactHeuristics` that runs the 68 sources through `candidatesInFile` would turn the expected values from a reading into a measurement, and would settle the two PSI assumptions. It needs the plugin's test fixture for Python PSI; this spike did not touch the plugin.
