# Spike: reading HOCON configuration in TypeScript

Status: spike result, 2026-11-26. Code: `spikes/hocon/`. Risk R2 (HOCON in TypeScript).

## Recommendation

Use **`@o3co/ts.hocon` 1.14.3**, pinned to the exact version, behind a small interface in `packages/core` (`parseLayer`, `withFallback`, `resolve`, typed reads) so an own parser can replace it later without touching callers.

Evidence:

- On 115 cases (the shipped `reference.conf`, the cases from `AcadusConfigLayeringTest` and `AgentRoleConfigFileTest`, the examples in `docs/ai-rewrites.md`, and edge cases for every HOCON feature in the brief) it matches Typesafe Config 1.4.3 on 107. Every Acadus case (13 of 13) and every layering, merge, `+=` and include case matches. The next best parser matches 94 (a WebAssembly build of libhocon, last released in 2021) and 70.
- On 4,500 random documents (three seeds of 1,500) it gives the same resolved config and the same error stage as Typesafe on 91.8 percent, and a different value on 11 documents (0.2 percent).
- It is the only npm parser with `withFallback` and a `resolve` that sees all layers, which `AcadusConfig.buildConfig` needs (`project.withFallback(user).withFallback(reference).resolve()`). Substitutions and `+=` in one layer can see keys of another layer, as in Typesafe.
- Apache-2.0, no runtime dependencies (zod is an optional peer), ESM and CJS, Node 22 or later (VS Code 1.146 runs Node 24.22.1; VS Code 1.101 runs Node 22). Bundled with esbuild it is 63 KB minified, imports in about 5 ms, and parses and resolves `reference.conf` in 0.07 ms.

Risks to accept and test:

1. **It is new and has one maintainer.** First release 2026-03-20, 27 releases since, last on 2026-10-16. Its README says it was written and reviewed by AI tools, and it ships a spec-compliance table and a cross-language conformance corpus. The evidence above is this spike's, not the README's. Pin the version, keep the differential harness (below) in the repository, and treat an upgrade as a change that must pass it.
2. **It accepts some input that Typesafe rejects.** `AcadusConfig` ignores a whole layer when Typesafe fails to parse it, so PyCharm ignores such a file and VS Code would use it. The cases found: an unquoted `:` or `=` inside a value (`base-url = https://openrouter.ai/api/v1` parses as `"https:"` in o3co, and is a parse error in Typesafe, which then drops the layer), and `a =` at the end of a line, where o3co turns the next line into the value (`a = "b = 1"`). Fix the documentation example habit (always quote URLs), have the VS Code manifest-style diagnostics warn about unquoted `:` in `acadus.conf`, and note the difference in `PORT_NOTES.md`. Rejecting valid input was rare (28 of 4,500 random documents); the causes seen are mostly values that a later line overrides (item 4), and one document overflowed the stack.
3. **One value bug in an idiom.** `a.b = "x"` followed by `a.b = ${?UNSET}` gives the fallback layer's `a.b` in o3co and `"x"` in Typesafe (the spec says an undefined optional substitution leaves the earlier value). It only happens for a nested key whose fallback layer defines the same key; a flat key is right. `acadus.ai.provider = "claude-cli"` then `acadus.ai.provider = ${?ACADUS_PROVIDER}` is a plausible user file, so keep the case (`optional-env-override-idiom-unset`) as a known failing test and report it upstream.
4. **Typesafe resolves lazily and o3co does not.** A substitution that cannot be resolved but sits in a value that a later line overrides fails in o3co and is ignored in Typesafe (overridden `+=` and unresolvable or circular substitutions made up most of the 28 of 4,500 random documents where o3co rejects what Typesafe accepts). The same document fails `resolve()` in both when the substitution is live.
5. **Typed reads differ at the edges.** `getDuration` returns fractions of a millisecond for `1us` (0.001; Typesafe truncates to 0), `getInt` refuses 2.5 (Typesafe truncates to 2), error classes have other names. Acadus reads no durations or sizes today (`request-timeout-seconds` is a plain integer), so this only matters if units are added.
6. **No `withoutPath`.** The api-key stripping for the project layer (`parsed.withoutPath("acadus.ai.http.api-key")`) needs a helper: resolve the layer with `allowUnresolved`, `toObject()`, delete the key, `fromMap()`. The spike adapter does this and matches Typesafe on both api-key cases.

An own subset parser is the alternative if the risks above are not acceptable. What it would have to cover is larger than what `AcadusConfig` reads today (about fifteen string and number paths under `acadus.ai`, `acadus.agents`, and `acadus.knowledge-base.path`), because the file is user-edited and PyCharm honours any HOCON in it: comments, quoted, triple-quoted and unquoted strings with Typesafe's forbidden characters, `=`, `:` and the missing separator before `{`, dotted keys, arrays and objects with commas or newlines, duplicate-key merging, null, concatenation, then substitutions with environment fallback, `+=`, `include`, and the fallback merge. Matching Typesafe's rejections exactly is the one thing an own parser can do better than o3co. The harness in `spikes/hocon/` would drive it from day one (it can already score any adapter), and it would be a few hundred lines to own while the library already passes 93 percent of the oracle cases. Revisit if risk 2 shows up in real user files.

## Typesafe Config as the oracle

`spikes/hocon/java/Dump.java` rebuilds what `AcadusConfig.buildConfig` does for one directory (`reference.conf`, `user.conf`, `project.conf`): parse each layer (a parse failure becomes an empty layer), drop `acadus.ai.http.api-key` from the project layer, `project.withFallback(user)` for the explicit-override view, `.withFallback(reference).resolve()` for the full view, and print both as JSON together with which layer failed. It also reads typed values (`getString`, `getInt`, `getDouble`, `getBoolean`, `getDuration`, `getBytes`, `hasPath`) listed in a `typed.txt`. It runs on Java 26 against `config-1.4.3.jar`, the version in `gradle/libs.versions.toml`, downloaded from Maven Central with a SHA-1 check (`npm run fetch-typesafe`); the jar is not committed. One difference to the plugin: `ConfigFactory.defaultReference()` also overlays JVM system properties (`-Dacadus.ai.provider=...`), which has no equivalent in the extension. The harness reads `reference.conf` as a file.

Typesafe's output for all 115 cases is saved in `spikes/hocon/snapshots/typesafe-1.4.3.json` with the input files, so tests in `packages/core` can run without Java. `npm run snapshot` regenerates it.

## Parsers found and tested

Searched npm for "hocon", "typesafe config", "lightbend config". Tested every package that parses HOCON text in JavaScript.

| Package | Version, last release | Licence | Notes |
|---|---|---|---|
| `@o3co/ts.hocon` | 1.14.3, 2026-10-16 | Apache-2.0 | `parse`, `parseFile`, `withFallback`, `resolve`, `getDuration`, `getBytes`, `toObject`, `+=`, includes, environment, deferred resolution. Sync API. 580 KB unpacked |
| `hocon-web` | 0.0.9, 2021 | ISC | libhocon (C++) as WebAssembly, async init, 2.3 MB unpacked, text only (no file includes), no fallback API |
| `@pushcorn/hocon-parser` | 1.3.1, 2024-06 | ISC | Async only, URL and dynamic includes (network capable), a non-spec include syntax. Run in strict mode, it returns `temperature = 0.2` as the string `"0.2"` |
| `ahocon` | 0.2.7, 2024-06 | UNLICENSED | A HOCON superset with its own grammar, not usable without a licence |
| `hocon-config` | 1.0.94, 2025-02 | MIT | Line-based regular expressions. Its `parse` merges `process.env` and CLI arguments into the result unless switched off. Crashed on three inputs |
| `hocon-parser` | 1.0.1, 2017 (republished 2022) | ISC | "Does almost no validation whatsoever" (its README). `hoconjs` is the same code and its Node entry exports nothing, so it was not scored |
| `@tkint/hocon-parser` | 0.0.0-alpha.0, 2021 | ISC | Alpha. No object merge, dotted keys are not expanded, substitutions partial |

Not parsers for this purpose: `hocon` 0.0.1 (empty stub), `@lotsa/lang-hocon` (a verdant-js plugin), `hoconfmt` (formatter), `@mrfentmen/hocon-mcp`.

The parsers other than o3co have no `withFallback`, so the adapter parses each layer alone and merges the plain objects. A substitution or `+=` that reaches into another layer therefore cannot work for them, which is a fair reading of what the API allows and not a bug in the adapter. For `hocon-web` the three include cases and most substitution cases fail for the same reason.

## Results

Cases passing (same resolved config, same failing layer, same api-key handling, same explicit-override view, same typed reads where the parser has typed reads). "Units" has no typed API outside o3co, so the other columns only show that the raw string matches.

| Group | Cases | o3co | hocon-web | pushcorn | ahocon | hocon-parser | hocon-config | tkint |
|---|---|---|---|---|---|---|---|---|
| acadus (reference.conf, layering tests, docs, KB path writer, api-key) | 13 | 13 | 13 | 0 | 12 | 12 | 10 | 0 |
| comments | 8 | 7 | 8 | 8 | 7 | 7 | 5 | 4 |
| scalars and unquoted strings | 13 | 12 | 10 | 11 | 6 | 7 | 6 | 4 |
| triple-quoted strings | 5 | 5 | 5 | 5 | 5 | 4 | 1 | 4 |
| structure | 11 | 11 | 11 | 10 | 9 | 9 | 7 | 2 |
| object merging and layering | 10 | 10 | 10 | 6 | 9 | 9 | 4 | 0 |
| substitutions and environment | 21 | 20 | 14 | 9 | 2 | 3 | 4 | 1 |
| `+=` | 6 | 6 | 4 | 2 | 0 | 0 | 0 | 0 |
| includes | 12 | 12 | 4 | 11 | 3 | 0 | 8 | 3 |
| units | 5 | 1 | 5 | 5 | 5 | 1 | 5 | 4 |
| broken input | 11 | 10 | 10 | 3 | 6 | 6 | 3 | 1 |
| **Total** | **115** | **107** | **94** | **70** | **64** | **58** | **53** | **23** |

pushcorn scores 0 on the Acadus group because of the string `"0.2"` for `temperature`. Several parsers match on the Acadus cases that only use plain objects (`ahocon`, `hocon-parser`, `hocon-config`), then fail on anything past that.

The eight cases where o3co differs from Typesafe:

| Case | Difference |
|---|---|
| `unquoted-url-with-slashes` | Typesafe rejects `https://...` unquoted; o3co reads `"https:"` |
| `missing-value` | `a =` newline `b = 1`: Typesafe rejects; o3co makes `a = "b = 1"` |
| `optional-env-override-idiom-unset` | the bug in risk 3 |
| `numbers-as-text` | `100000000000000000000`: Typesafe renders a string in JSON, o3co a number |
| `durations`, `durations-invalid`, `byte-sizes-invalid`, `typed-accessors-on-numbers` | the typed-read edges in risk 5 (the values for all ordinary units match: `10s`, `"10 seconds"`, `500ms`, `2m`, `1.5h`, `3d`, `512M`, `"1 GiB"`, `10kB`, `1.5K`, `64KiB`, `2 megabytes`) |

Behaviours verified to match Typesafe (each a case): `#` and `//` comments including inside quoted and triple-quoted strings, an unquoted `x/y`, CRLF, a UTF-8 BOM, tabs, unicode keys and values, `=` and `:` and no separator before `{`, braces around the root, plain JSON, trailing commas, newline-separated arrays, array and object concatenation, duplicate objects merging, scalar replacing an object and back, `null` erasing, dotted paths, quoted dotted keys, a project layer's `null` hiding a user value, forward and path substitutions, optional `${?X}`, `${ENV}` from the environment with config keys taking precedence, a substitution that reaches a key only the reference layer defines, self-reference (`path = ${path}":/b"`) inside a layer and across layers, cycles and missing required substitutions failing, `+=` on a new key, an existing array, a nested path and across layers, `+=` on a scalar failing, `include "x"`, `include file("x")`, include order, an include inside an object, a missing include being ignored, `required()` failing, relative includes from a subdirectory, spaces in include paths, a JSON include, include cycles, a `url()` include that is not fetched. Invalid escapes such as `"C:\Program Files"` fail in both, so a Windows path with single backslashes drops the layer in both IDEs.

## Findings for the port that do not depend on the parser

Candidates for `PORT_NOTES.md` (Kotlin behaviour to port as it is):

- `AcadusConfig.buildConfig` calls `.resolve()` outside its `runCatching`. A layer with an unresolvable required substitution (`a = ${NOPE}`) therefore throws out of every config accessor, while a layer with a syntax error is dropped silently. Verified in `required-missing-is-an-error` (Typesafe reports a failure at `resolve`).
- A layer that fails to parse is ignored with no message to the user. VS Code can show it as a diagnostic on the file.
- `explicitString` and `layered` read the override view without resolving it. A key whose value is a substitution makes `getString` throw there and the accessor returns null (the Kotlin code catches it with `runCatching`). The TypeScript wrapper has to give the same answer; add a test.
- The plugin's `withKnowledgeBasePath` edits `acadus.conf` with a regular expression and appends a dotted line, which relies on "later key wins". The case `kb-path-appended-dotted-line-wins` and `kb-path-replaced-in-place` confirm the merged result for both a nested block and a dotted line. The port should reuse the same text edit so the file stays byte-compatible.
- `${VAR}` falls back to environment variables. VS Code started from the Dock on macOS may not have the shell's variables (risk R6), so a substitution that works in PyCharm started from a terminal can resolve differently. The reference file and the documentation use none.

## Reproduce

```
cd spikes/hocon && npm install
npm run fetch-typesafe          # downloads config-1.4.3.jar, checks SHA-1
npm run compare                 # matrix over 115 cases (needs java)
npm run compare:details         # the differing values per case and parser
npm run snapshot                # refresh snapshots/typesafe-1.4.3.json
node scripts/fuzz.mjs o3co 1500 1 --causes --show 5
npm run bench
```

Every case lives in `scripts/cases.mjs`; the directories under `cases/` are generated and ignored by git. `scripts/adapters.mjs` holds one adapter per parser and shows how each is driven.
