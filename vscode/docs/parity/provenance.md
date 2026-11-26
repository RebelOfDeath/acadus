# Parity checklist: provenance and staleness

Area prefix `PRV`. Covers the manifest (parsing, writing, completion, validation), the declaration flows (Register Producer, Declare Artifact), selectors and formats, the provenance graph and its `graph.json` cache, fingerprints, staleness, Explain Freshness, and the Overview, Provenance and Issues views. Binding parsing, propagation and the LaTeX editor features are in `manuscript.md`. Run records, the run-format rules in full (canonical JSON, the output of runs) and the runners are in `running.md`; the items here cite them where staleness depends on them.

Kotlin paths are relative to `acadus-plugin/src/main/kotlin/com/jetbrains/acadus/`.

### PRV-01 Manifest file discovery and version check
- **Feature:** The manifest is `.acadus/manifest.yaml` under the project directory, read as UTF-8 and parsed with SnakeYAML's default loader. A missing file gives no producers and no problems. A read or YAML error gives no producers and one problem "Failed to read manifest: <message>" with the file path. An empty document gives no producers. `version` must be the integer 1 or 2 (a float such as `2.0` is accepted when it is integral); anything else adds the problem "Unsupported manifest version: <value>" and the file is parsed as version 2. A document without a `producers` list yields no producers.
- **Kotlin:** `engine/ArtifactManifestParser.kt` (`parseManifestFile`, `parseYamlContent`), `model/ManifestProblem.kt`
- **Tests:** `ManifestParserTest.testMissingManifestReturnsEmpty`, `testParseBasicManifest`, `testYamlParsingDirectly`; `ManifestV2Test.testAnUnsupportedVersionIsReportedAndParsedAsVersionTwo`, `testAVersionTwoManifestWithAFloatLikeVersionIsStillRead`
- **Strings:** literals "Failed to read manifest: {0}", "Unsupported manifest version: {0}" in `engine/ArtifactManifestParser.kt`
- **VS Code:** Core `parseManifest(text, path)` using a YAML 1.1 compatible parser (SnakeYAML is 1.1; check how `yes`, `no`, `on`, octal-looking and date-looking scalars load, because the Kotlin code reads values as `String`, `Number`, `List`, `Map` only). Reads go through `ProjectTree`.
- **Acceptance:** Feed the fixtures of `ManifestParserTest` and `ManifestV2Test` (ported as vitest); a manifest with `version: 3` yields the unsupported-version problem and its producers are still listed. `version: 2.0` yields no problem.
- **Owner:** C2
- **Plan status:** Same

### PRV-02 Producer fields
- **Feature:** Each entry of `producers` must be a map with a string `id` (else problems "Producer at index N is not a map" and "Producer at index N missing 'id'", entry skipped). Version 1 reads `script` (required string, else "Producer '<id>' missing 'script'" and the producer is skipped), `interpreter` (default `project`), `inputs` (list of strings, or one string; non-string items dropped), `args` (same), `env` (map, keys and values converted with `toString()`), `cwd`, and `artifacts` (PRV-03) plus the `values` block (PRV-04). Unknown keys are ignored.
- **Kotlin:** `engine/ArtifactManifestParser.kt`, `model/ProvenanceModel.kt` (`Producer`)
- **Tests:** `ManifestParserTest.testParseBasicManifest`, `testYamlParsingDirectly`, `testAcceptanceProjectManifest`
- **Strings:** the problem literals above
- **VS Code:** Core model `Producer` with the same fields; a zod schema for the stored form (`graph.json` producers).
- **Acceptance:** A producer with `inputs: data/a.csv` (a bare string) yields `inputs == ["data/a.csv"]`; with `env: {SEED: 42}` yields `{SEED: "42"}`; without `script` it yields the missing-script problem and no producer.
- **Owner:** C2
- **Plan status:** Same

### PRV-03 Artifact entries
- **Feature:** Each entry of `artifacts` that is a map is read: `kind` (case-insensitive `figure` or `value`, else the problem "Artifact '<id>' has invalid kind: <raw>" and the entry is skipped), `id` (string, else "Artifact in producer '<p>' missing 'id'"), `path` (string, else "Artifact '<id>' missing 'path'"), `selector` and `format` (strings or absent). Entries that are not maps are skipped silently. No pattern check is made on ids (the JSON schema checks `^[A-Za-z0-9_]+$`). A value artifact without a selector is accepted.
- **Kotlin:** `engine/ArtifactManifestParser.kt` (`parseArtifacts`), `model/ProvenanceModel.kt` (`ArtifactDecl`, `ArtifactKind`)
- **Tests:** `ManifestParserTest.testParseBasicManifest`, `testYamlParsingDirectly`
- **Strings:** literals above
- **VS Code:** Same parser rules.
- **Acceptance:** `kind: Figure` loads as a figure; `kind: image` gives the invalid-kind problem naming the artifact.
- **Owner:** C2
- **Plan status:** Same

### PRV-04 `values` shorthands
- **Feature:** Two ways to declare several values from one file. (a) An `artifacts` entry with `kind: values` (case-insensitive) needs `path` (else "'values' shorthand in producer '<p>' missing 'path'") and an `entries` map (else "... missing 'entries'"); it expands to one value artifact per entry with id `<prefix><key>` (prefix optional), the entry's `selector` and `format`; entries that are not maps are dropped. (b) A producer-level `values: {path, artifacts: [{id, selector, format}]}` block (missing `path` gives "'values' block in producer '<p>' missing 'path'"; a missing entry id gives "Artifact in 'values' block of producer '<p>' missing 'id'"; no `artifacts` list gives nothing). The block's artifacts follow the `artifacts` list in order.
- **Kotlin:** `engine/ArtifactManifestParser.kt` (`parseValuesShorthand`, `parseValuesBlock`)
- **Tests:** `ManifestParserTest.testValuesShorthandBlock`
- **Strings:** literals above
- **VS Code:** Same expansion rules and order (YAML map order is preserved by SnakeYAML's LinkedHashMap; the TS parser must keep insertion order).
- **Acceptance:** `kind: values`, `prefix: m_`, entries `acc` and `f1` give artifacts `m_acc`, `m_f1` in that order, kind value.
- **Owner:** C2
- **Plan status:** Same

### PRV-05 Version 2: the `run` block
- **Feature:** In a version 2 (or unsupported-version) manifest, `run` must be a map with a string `kind` (problems "'run' in producer '<id>' must be a map", "'run' in producer '<id>' missing 'kind'", producer skipped). `kind: python` needs `script` (problem "'run' of kind python in producer '<id>' missing 'script'", producer skipped) and fills the producer's `script`, `interpreter` (default `project`) and `args` from the block. Any other kind keeps the block as written, with `script` empty (such a producer runs only on acadus-exp). A producer with both `script` and `run` gets the problem "Producer '<id>' has both 'script' and 'run'; 'run' is used". In a version 1 manifest the keys `run`, `params`, `params_style`, `target` each add "Producer '<id>' has '<key>', which needs manifest version 2". The `run` block is kept as a JSON object (null, booleans, numbers, strings, lists, string-keyed maps). `Producer.runKind`, `runsOnBuiltIn` and `runSummary` (script, else argv joined or shell cut to 60 characters, else the kind) are derived.
- **Kotlin:** `engine/ArtifactManifestParser.kt` (`parseRunBlock`, `toJson`), `model/ProvenanceModel.kt`
- **Tests:** `ManifestV2Test.testAVersionTwoManifestWithAPythonRunBlockGivesTheBuiltInRunnerWhatItNeeds`, `testACommandProducerIsKeptAndRunsOnAcadusExpOnly`, `testAnOtherKindIsKeptAsWritten`, `testScriptStaysTheShorthandAndVersionTwoStillReadsVersionOneFields`, `testAVersionOneManifestIsUnchangedAndV2KeysInItAreReported`, `testScriptAndRunTogetherAreReportedAndRunWins`, `testBadRunBlocksAndFieldsAreReportedAndTheProducerSkippedOrCleaned`, `testTheCommandProducerFingerprintDoesNotNeedAScript`
- **Strings:** literals above
- **VS Code:** Same rules; number formatting in the kept JSON follows YAML number types (an integer stays an integer).
- **Acceptance:** The `ManifestV2Test` cases pass as vitest ports; a command producer shows `runSummary` of at most 60 characters.
- **Owner:** C2
- **Plan status:** Same

### PRV-06 Version 2: `params`, `params_style`, `target`
- **Feature:** `params` must be a map (else "'params' in producer '<id>' must be a map") and is kept as a JSON object. `params_style` must be `args`, `env` or `both` (else "'params_style' in producer '<id>' must be one of args, env, both" and the value is dropped). `target` must be a non-blank string (else "'target' in producer '<id>' must be a target name"). None are validated further; they are passed to acadus-exp.
- **Kotlin:** `engine/ArtifactManifestParser.kt`
- **Tests:** `ManifestV2Test.testBadRunBlocksAndFieldsAreReportedAndTheProducerSkippedOrCleaned`
- **Strings:** literals above
- **VS Code:** Same.
- **Acceptance:** `params_style: both` loads; `params_style: json` gives the problem and `paramsStyle == null`.
- **Owner:** C2
- **Plan status:** Same

### PRV-07 The `tests` list
- **Feature:** `tests` must be a list ("'tests' in producer '<p>' must be a list"). Each entry must be a map with `idea` matching `^idea-[a-z0-9-]+-[a-z2-7]{6}$`, `version` a positive integer (Int or Long), and optional `kb` matching `^kb-[0-9a-hjkmnp-tv-z]{26}$`. Invalid entries get a problem naming the entry index and producer (messages: "is not a map", "missing 'idea'", "has an invalid idea id: '<id>' (expected idea-<words>-<6 characters>)", "missing 'version'", "has an invalid version: <raw> (expected a positive integer)", "has an invalid kb id: <raw> (expected kb- and 26 characters, as acadus-kb id prints it)") and are skipped. Duplicates are dropped. More than 100 entries: the first 100 are kept and the problem "Producer '<p>' declares N 'tests' entries; at most 100 are used" is added. A string version such as `"2"` is invalid. Tests survive the merge with run records.
- **Kotlin:** `engine/ArtifactManifestParser.kt` (`parseTests`, `IDEA_ID`, `KB_ID`, `MAX_TESTS`), `model/ProvenanceModel.kt` (`ProducerTest`)
- **Tests:** `ManifestParserTest.testTestsDeclarationIsParsed`, `testProducerWithoutTestsHasNone`, `testTestsEntriesWithErrorsAreReportedAndSkipped`, `testTestsThatIsNotAListIsReported`, `testTestsSurviveTheMergeWithRunRecords`
- **Strings:** literals above
- **VS Code:** Same regexes (JavaScript `RegExp` with the same character classes) and limits.
- **Acceptance:** The five tests port as vitest; 101 valid distinct entries load as 100 plus one problem.
- **Owner:** C2
- **Plan status:** Same

### PRV-08 Producers known only from run records
- **Feature:** `.acadus/runs/*.json` are read (children ending `.json`; blank files skipped because an empty file is a run that has started; unparseable files add "Failed to parse run record: <message>" with the path). Only finished runs count, and not an aggregate record (`aggregate_of` key present). For each producer id the record with the greatest `timestamp` string wins. A producer that exists only in run records (declared at runtime through `acadus_exp.artifact`) becomes a producer with the record's script, inputs and artifacts. For a producer the manifest declares, the manifest stays authoritative; the record adds only inputs not listed (union, distinct) and artifacts whose ids the manifest does not list.
- **Kotlin:** `engine/ArtifactManifestParser.kt` (`parseRunRecords`, `merge`), `model/RunRecords.kt`
- **Tests:** `ManifestParserTest.testParseRunRecords`, `testRunRecordsOverrideManifest`, `testRunRecordKeepsManifestExecutionConfigAndDeclarations`, `testTestsSurviveTheMergeWithRunRecords`
- **Strings:** "Failed to parse run record: {0}"
- **VS Code:** Same merge in core, reading through `ProjectTree`.
- **Acceptance:** A project whose manifest is empty but whose `.acadus/runs/x.json` (a finished record for producer `p` with one artifact) exists shows producer `p` in the Provenance view. A `running` record is ignored.
- **Owner:** C2
- **Plan status:** Same

### PRV-09 Duplicate ids and the problem list
- **Feature:** A producer id that appears twice in the manifest adds "Duplicate producer id: '<id>'" (the later one replaces the earlier in the map, keeping the first position). An artifact id that appears in two producers (or twice in one) adds "Duplicate artifact id: '<id>'". Problems from the manifest, the run records, the binding parser, dependency cycles (PRV-23) and an unreadable `graph.json` (PRV-24) are collected by `ProvenanceGraphService.rebuild` into `problems`. Each new problem (not in the previous set) triggers one notification via `notifyGraphProblems`; the Issues view lists all of them.
- **Kotlin:** `engine/ArtifactManifestParser.kt`, `engine/ProvenanceGraphService.kt` (`publishProblems`), `ui/AcadusNotifications.kt`
- **Tests:** `ManifestParserTest.testDuplicateProducerIdReported`, `testDuplicateArtifactIdReported`; `ProvenanceGraphServiceTest.testManifestParseErrorIsKeptAfterRebuild`
- **Strings:** "Duplicate producer id: '{0}'", "Duplicate artifact id: '{0}'"
- **VS Code:** Problems appear in the Issues view (E4) and as diagnostics on the manifest file (E2); the notification fires once per new problem set (E1).
- **Acceptance:** Duplicate an artifact id in the manifest: the Issues view shows the problem, the Problems panel shows an error on `.acadus/manifest.yaml`, one notification appears; saving again without change shows no second notification.
- **Owner:** C2
- **Plan status:** Same

### PRV-10 Manifest write: declare an artifact
- **Feature:** `declareArtifact(script, producerId?, artifact, extraInputs)` loads the manifest (or an empty `{version: 1, producers: []}` when missing or blank), picks the producer id (given, or the script file name without `.py`), finds that producer, makes the artifact id unique across the whole manifest (a collision becomes `<id>_2`, `_3`, ... with the note "Artifact id '<id>' already exists in producer '<p>'; using '<new>'"), and appends the artifact map (`id`, `kind` lower-case, `path`, then `selector` and `format` only when set) to the producer's `artifacts`, or creates the producer (`id`, `script`, `inputs` when any extra inputs, `artifacts`). It saves, then rebuilds the graph on a pool thread and publishes `graphRebuilt`. The outcome holds producer id, final artifact id, whether the producer was created and the notes.
- **Kotlin:** `engine/ManifestWriteService.kt`
- **Tests:** `ManifestWriteServiceTest.testValidManifestKeepsExistingEntriesAndUnknownKeys`; `ManifestV2Test.testDeclaringAnArtifactKeepsEveryVersionTwoKey`
- **Strings:** the collision note above
- **VS Code:** Core `ManifestWriter.declareArtifact` with the same outcome type. Both IDEs write the same file, so the YAML text a write produces matters (see PRV-14).
- **Acceptance:** Declaring `acc` twice yields `acc` then `acc_2` with the note; declaring into an existing producer keeps its other keys (`interpreter`, `args`, unknown keys).
- **Owner:** C2
- **Plan status:** Same

### PRV-11 Manifest write: register a producer
- **Feature:** `registerProducer(producer)`: when the producer id exists, each artifact is appended to it (ids made unique, the producer's other fields untouched, `created=false`); otherwise a new producer map is appended with `id`, `script`, `interpreter` only when not `project`, `inputs` only when non-empty, and `artifacts`. The outcome's artifact id is the first artifact's id as given (not the uniquified one).
- **Kotlin:** `engine/ManifestWriteService.kt`
- **Tests:** `ManifestV2Test.testRegisteringAProducerIntoAVersionTwoManifestKeepsItsVersion`
- **Strings:** n/a
- **VS Code:** Same.
- **Acceptance:** Registering producer `eval` with three artifacts into a manifest that has none creates the producer with the three artifacts in order; registering again with an overlapping id yields `<id>_2`.
- **Owner:** C2
- **Plan status:** Same

### PRV-12 Manifest write: experiment value and repoint
- **Feature:** `declareExperimentValue(producerId, runBlock, inputs, artifact)` forces `version: 2`, reuses an artifact of that producer with the same `path` and `selector` (returns its id, `created=false`, no write), otherwise adds the artifact to the existing producer or creates the producer with `run`, `inputs` and the artifact. `repointArtifact(artifactId, path, selector?)` sets `path` (and `selector` when given) on every artifact with that id and returns whether any changed; it writes and rebuilds only when something changed. Used by experiment promotion (see `ideation-experiments.md`).
- **Kotlin:** `engine/ManifestWriteService.kt`, `engine/ExperimentPromotion.kt`
- **Tests:** `engine/ExperimentPromotionTest`
- **Strings:** n/a
- **VS Code:** Same functions in core.
- **Acceptance:** Calling `declareExperimentValue` twice with the same path and selector writes once; a version 1 manifest becomes version 2 on the first call.
- **Owner:** C2
- **Plan status:** Same

### PRV-13 Manifest write safety
- **Feature:** A manifest that is not valid YAML, is not a mapping, or has a non-list `producers` or `artifacts` is left unchanged and the call throws `ManifestUnreadableException` ("<name> is not valid YAML, so it was left unchanged: <msg>", "<name> must be a YAML mapping with a 'producers' list, so it was left unchanged.", "'<key>' in the manifest must be a list, so the manifest was left unchanged."). The callers show the message in an error dialog titled "Acadus: Producer Not Registered" or "Acadus: Artifact Not Declared". The file is written through a temp file `manifest.yaml.tmp` and an atomic move that replaces the target. The file is read with `readText()` (platform default charset) and written with `writeText()` (UTF-8).
- **Kotlin:** `engine/ManifestWriteService.kt`
- **Tests:** `ManifestWriteServiceTest.testInvalidYamlIsLeftUntouched`, `testNonMappingManifestIsLeftUntouched`, `testProducersThatIsNotAListIsLeftUntouched`
- **Strings:** the three exception messages and two dialog titles above
- **VS Code:** Same errors, shown as error messages. Writes use a temp file in the same directory and `rename`.
- **Acceptance:** With a manifest containing a tab character in an indentation position, Register as Producer shows the error, and the file's bytes and mtime are unchanged.
- **Owner:** C2
- **Plan status:** Same

### PRV-14 Manifest write output format
- **Feature:** Writes re-serialize the whole document with SnakeYAML: block style, pretty flow, indent 2. Comments and original formatting of the existing file are not kept, keys keep their loaded order, new keys follow. The TS writer must produce text the Kotlin reader parses to the same structure, and ideally the same text as the Kotlin writer, so a file edited in turn by both IDEs does not churn.
- **Kotlin:** `engine/ManifestWriteService.kt` (`save`)
- **Tests:** `ManifestWriteServiceTest.testValidManifestKeepsExistingEntriesAndUnknownKeys`
- **Strings:** n/a
- **VS Code:** Proposed: use the `yaml` npm package in a mode that keeps comments (document API), which is better than the Kotlin behaviour; record it in `PORT_NOTES.md` as a deliberate difference, and add a round-trip test over the manifests in `python/examples`.
- **Acceptance:** Write into the iris example manifest from the TS writer, then parse the result with the TS parser and compare with the structure before plus the new artifact; run the same write in Kotlin on a copy and compare the parsed structures (not the text).
- **Owner:** C2
- **Plan status:** Same

### PRV-15 Manifest completion
- **Feature:** In `.acadus/manifest.yaml` only (path ends with `.acadus/manifest.yaml`): when the text of the current line before the caret, trimmed at the start, starts with `kind:` the proposals are `figure`, `value`, `values`; when it starts with `script:`, `path:`, `inputs:` or `- ` the proposals are every file under the project root as a root-relative path with the extension as type text. The walk skips hidden directories except `.acadus`, plus excluded folders and virtual environments (the `TexFiles.shouldEnter` rule, see `manuscript.md`). No other keys or values are completed by Acadus (the JSON schema supplies key completion in the IDE).
- **Kotlin:** `completion/ManifestCompletionContributor.kt`, `engine/latex/TexFiles.kt`
- **Tests:** none
- **Strings:** n/a
- **VS Code:** `CompletionItemProvider` for the YAML language on the manifest file, triggered by default completion. The file walk is async and cached (E2); with the Red Hat YAML extension installed, key completion comes from the schema (PRV-16).
- **Acceptance:** In the manifest, type `kind: ` and open completion: three items. Type `script: ` and complete: files such as `scripts/train.py` appear, `.git/` and `.venv/` do not.
- **Owner:** E2
- **Plan status:** Changed

### PRV-16 Manifest schema validation
- **Feature:** The bundled schema `schemas/acadus-manifest.schema.json` (draft-07) is attached to `.acadus/manifest.yaml`. It requires `version` (1 or 2) and `producers`, `id` and one of `script`/`run`, and one of `artifacts`/`values` per producer, ids `^[A-Za-z0-9_]+$`, artifact `kind` enum, `tests` limits (max 100, idea and kb patterns, `additionalProperties: false`), the `values` shorthand, `run`, `params`, `params_style` enum and `target`, and has no `project` pattern beyond a string. Validation messages come from the IDE's JSON schema engine.
- **Kotlin:** `settings/AcadusManifestSchemaProviderFactory.kt`, `src/main/resources/schemas/acadus-manifest.schema.json`
- **Tests:** `engine/JsonSchemaCheck` (test helper), `ManifestParserTest.testAcceptanceProjectManifest`
- **Strings:** provider name "Acadus manifest"
- **VS Code:** Per decision D9: when `redhat.vscode-yaml` is installed, register the schema for the file through its contributor API (or `yaml.schemas` in the workspace settings as fallback); otherwise own diagnostics from a JSON-schema validator (ajv) over the parsed YAML, shown on the manifest file (E2). The schema file is the bundled one, unchanged.
- **Acceptance:** Remove `path` from an artifact: a diagnostic appears on that artifact within a second of the edit, with and without the YAML extension. Set `kind: image`: a diagnostic lists the allowed kinds.
- **Owner:** E2
- **Plan status:** Changed

### PRV-17 Register as Producer
- **Feature:** Enabled and visible only for a non-directory file with extension `py` in the Project view context (and Tools > Acadus, where it is disabled until a `.py` file is the context). It scans the Python file for artifact-producing calls (PRV-19). With none it shows "No artifact-producing calls detected in <path>.\n\nAcadus looks for savefig, to_csv, json.dump, etc." (title "Acadus: Register as Producer"). Otherwise the dialog "Acadus: Register Script as Producer" shows a Producer id field (default the file name without `.py`) and a table with columns Include (checked), Artifact id, Kind, Path, Selector, Format (all editable; kind accepts `figure`, anything else becomes value); selector and format start empty. OK with no row selected does nothing. Otherwise a `Producer(id trimmed, script = path relative to the project base, artifacts)` is registered (PRV-11) and the info dialog "Acadus: Producer Registered" says "Producer '<id>' with N artifact(s) added to manifest." followed by each collision note on its own paragraph. An unreadable manifest shows the PRV-13 error.
- **Actions:** Acadus.RegisterProducer
- **Kotlin:** `actions/RegisterProducerAction.kt`, `ui/RegisterProducerDialog.kt`, `engine/PythonArtifactHeuristics.kt`, `engine/ManifestWriteService.kt`
- **Tests:** none
- **Strings:** literals above; help topic `AcadusWebHelpProvider.TOPIC_REGISTER_PRODUCER`
- **VS Code:** Command `acadus.registerProducer` ("Acadus: Register as Producer"), in `explorer/context` with `resourceExtname == .py`, in `editor/context` and `editor/title/context` for Python files, and in the command palette for the active Python file. The dialog is a form (E5) or a multi-step quick pick (plan). The script path is relative to the workspace folder with `/` separators.
- **Acceptance:** Right-click `scripts/train.py` (containing `plt.savefig("figures/loss.png")` and `json.dump(r, open("results/m.json","w"))`): the form lists two rows with ids `fig_loss` (figure) and `m` (value). Accept: the manifest has producer `train` with both artifacts and a notification confirms. On a file with no such calls the information message appears and nothing is written. The menu entry is absent for `.txt` files.
- **Owner:** E5
- **Plan status:** Same

### PRV-18 Declare Artifact (intention)
- **Feature:** Available (Alt+Enter, family "Acadus", text "Acadus: Declare as artifact") in a `.py` file when the caret is inside a call that `PythonArtifactHeuristics.candidateAt` accepts (nearest enclosing call). It opens the dialog "Acadus: Declare Artifact" with Producer id (script stem), Artifact id (suggested), Kind combo, Output path, Selector ("JSON path, e.g. $.accuracy. Leave blank for figure artifacts"), Format ("Python format spec, e.g. .2%. Leave blank for figures"), Extra inputs (comma separated, "project-relative paths beyond the script itself"). OK declares the artifact (PRV-10; a blank producer id means the script stem), copies an anchor to the clipboard using the id actually written (`% acadus:figure id=<id>\n\includegraphics{<path>}` for a figure, `\acadusvalue{<id>}` for a value), and shows "Artifact '<id>' declared in manifest.<notes>\n\nAnchor snippet copied to clipboard:\n<anchor>" under "Acadus: Artifact Declared". An unreadable manifest shows the PRV-13 error. The intention description is `intentionDescriptions/DeclareArtifactIntention/description.html`.
- **Kotlin:** `intention/DeclareArtifactIntention.kt`, `ui/DeclareArtifactDialog.kt`, `engine/PythonArtifactHeuristics.kt`
- **Tests:** none
- **Strings:** literals above
- **VS Code:** A `CodeActionProvider` (kind `refactor` or `quickfix`) for Python, titled "Acadus: Declare as artifact", offered when the selection or caret is within a call node found by the tree-sitter parser (D8) that the heuristics accept. It runs `acadus.declareArtifact` (palette name "Acadus: Declare Artifact at Cursor"), a multi-step quick pick or form; the anchor goes to the clipboard through `vscode.env.clipboard`.
- **Acceptance:** Put the caret on `plt.savefig("figures/loss.png")` and open Quick Fix (Cmd+.): "Acadus: Declare as artifact" is listed. Accept with defaults: the manifest has `fig_loss` kind figure path `figures/loss.png`, the clipboard holds `% acadus:figure id=fig_loss` and `\includegraphics{figures/loss.png}` on two lines. The action is absent on `print("x")`.
- **Owner:** E2
- **Plan status:** Same

### PRV-19 Python artifact heuristics
- **Feature:** A call qualifies when its callee is a reference (plain name or the last name of a dotted call, such as `savefig` in `plt.savefig`) and its first string-literal argument (the first argument that is a string literal, wherever it stands) is a project-relative path (not starting with `/` or `..`). Kind: callee in {`savefig`, `write_image`, `imsave`, `imwrite`, `save`} with extension in {png, svg, pdf, jpg, jpeg} is a figure; callee in {`dump`, `dumps`, `to_json`, `to_csv`, `write_text`, `write`, `savetxt`} with extension in {json, csv, tsv, txt} is a value; otherwise the extension alone decides (figure extensions give figure, value extensions give value, anything else disqualifies). Suggested id: `fig_<stem>` for a figure, `<stem>` for a value, where the stem is the file name without directory and last extension. Extension is lower-cased text after the last `.` (a path without `.` has an empty extension and disqualifies). `candidatesInFile` returns every qualifying call in document order. Name based, no type inference.
- **Kotlin:** `engine/PythonArtifactHeuristics.kt`
- **Tests:** none (CHANGELOG mentions the detection; `ProvenanceGraphServiceTest` does not cover it)
- **Strings:** n/a
- **VS Code:** tree-sitter Python (D8) with the same rules; a vitest table of snippets to expected candidates must be written from the rules above (no Kotlin test exists to port). F-strings and concatenations are not string literals in PSI (a `PyStringLiteralExpression` with a formatted value is still a literal in PSI: check and record the behaviour).
- **Acceptance:** Snippets: `plt.savefig("figures/a.png")` gives figure `fig_a`; `df.to_csv("results/r.csv")` gives value `r`; `np.save("x.npy", a)` gives none; `fig.savefig("/tmp/a.png")` gives none; `open("notes.txt", "w").write(s)` gives value `notes` (first string argument of `open`, extension txt).
- **Owner:** C2
- **Plan status:** Same

### PRV-20 JSON selector
- **Feature:** `json:<path>` or `$<path>` where the path is `.key` and `[index]` segments (no wildcards, filters, quoted keys or negative indexes; `$` alone selects the root). Input that is not valid JSON, an unknown key, a non-array indexed, an out-of-range index, an empty segment or a selector with another prefix gives null. A primitive selects its text content (strings unquoted, numbers and booleans as written in the source); an object or array selects its JSON text as `toString()` of the element (compact form).
- **Kotlin:** `engine/JsonSelector.kt`
- **Tests:** `FingerprintServiceTest.testJsonSelectorExtract`, `testJsonSelectorExtractAcceptsJsonPrefix`, `testValueArtifactExtractsWithJsonPrefixSelector`
- **Strings:** n/a
- **VS Code:** Same grammar. JSON numbers must keep their source text (`0.50` stays `0.50`; kotlinx keeps `JsonPrimitive.content` verbatim), so the TS version cannot use `JSON.parse` for numbers; use a parser that keeps number tokens (for example `json-bigint` style or a small own parser).
- **Acceptance:** `{"a": 0.50}` with `$.a` gives `0.50`; `{"r": [{"f": 1}]}` with `$.r[0].f` gives `1`; `$.r[1]` gives null; `{"o": {"x": 1}}` with `$.o` gives `{"x":1}`.
- **Owner:** C2
- **Plan status:** Same

### PRV-21 CSV selector
- **Feature:** `csv:col=<name or index>,row=<index or last>`. Blank lines are dropped, the first remaining line is the header, rows are lines split on commas with `"` toggling a quoted state (quotes are removed from the split result, doubled quotes are not unescaped, no multi-line fields). Column: an integer is a 0-based index (not validated against the header), otherwise a case-insensitive trimmed header match; no match gives null. Row: `last` (case-insensitive) or a 0-based integer among data rows; out of range gives null. The result is the trimmed cell with surrounding `"` removed; a missing cell gives null. Both `col` and `row` are required; parts are comma separated and trimmed (so a column name cannot contain a comma).
- **Kotlin:** `engine/CsvSelector.kt`
- **Tests:** none for the selector itself (value propagation tests use it: `LaTeXPropagationTest`)
- **Strings:** n/a
- **VS Code:** Same algorithm; port with new vitest cases from the rules above.
- **Acceptance:** CSV `a,b\n1,2\n3,4` with `csv:col=b,row=last` gives `4`; `csv:col=A,row=0` gives `1`; `csv:col=c,row=0` gives null; a file with only a header gives null.
- **Owner:** C2
- **Plan status:** Same

### PRV-22 Value formatting
- **Feature:** `format` turns extracted text into the shown value; text that does not parse as a double (`toDoubleOrNull`) or a null format is returned unchanged, and any formatting exception returns the raw text. Rules in order: a format starting with `%` is a Java `String.format` pattern under the root locale; else ending with `%` is a percentage (precision = the number after `.`, default 2; value times 100; `%` appended); else ending with `f` is `%.<n>f` with `n` after the leading `.` (default 2); else the format goes to `String.format` as is. The strict variant used for hashes refuses conversions other than `f`, the `#` flag, the `<` flag, argument indexes and `%t`/`%T` (`UnsupportedFormatException`), and the output hash is then absent. Java's `String.format` semantics (HALF_UP rounding of the decimal expansion of the double, `,` grouping, `(` flag) must be reproduced exactly in TS.
- **Kotlin:** `engine/JsonSelector.kt` (`formatValue`, `formatValueStrict`, `requireSupported`), `engine/runformat/OutputHash.kt`
- **Tests:** `FingerprintServiceTest.testJsonSelectorFormat`, `testJsonSelectorPrintfFormat`, `testExtractFormattedValue`; `RunFormatFixturesTest` (shared fixtures)
- **Strings:** n/a
- **VS Code:** Own printf-`f` implementation over exact decimal arithmetic (JavaScript `toFixed` differs from Java's HALF_UP on the exact binary expansion in some cases). C1 and C2 share this; the acadus-exp fixtures decide.
- **Acceptance:** `0.9245` with `.2%` gives `92.45%`; `0.12345` with `.3f` gives `0.123`; `2.5` with `%.0f` gives `3` (Java HALF_UP); `1234567.891` with `%,.2f` gives `1,234,567.89`; `abc` with `.2f` stays `abc`; `1e-7` with `%.8f` follows Java's expansion.
- **Owner:** C2
- **Plan status:** Same

### PRV-23 Graph rebuild
- **Feature:** `rebuild()` computes the legacy environment signature, parses the manifest and run records and all bindings (LaTeX only) in one cancellable read action, computes one environment signature per `(interpreter, script)` pair, reads fingerprints from `graph.json` (PRV-24), replaces the in-memory graph (producers, bindings, fingerprints), saves the cache, and publishes the problem list (PRV-09) including one problem per dependency cycle: "Producers <ids> depend on each other's outputs in a cycle, so Regenerate All Stale runs them in manifest order." Triggered by: project open (if a manifest exists), manifest edits, Reindex, after manifest writes, VFS changes of manuscript or manifest files, and propagation. An event `graphRebuilt` follows.
- **Actions:** Acadus.ReindexProject
- **Kotlin:** `engine/ProvenanceGraphService.kt`, `engine/AcadusEvents.kt`, `startup/AcadusStartupActivity.kt`, `startup/AcadusVfsListener.kt`
- **Tests:** `ProvenanceGraphServiceTest.testManifestParseErrorIsKeptAfterRebuild`, `testDependencyCycleIsReported`
- **Strings:** the cycle problem literal
- **VS Code:** Core `ProvenanceGraph.rebuild()` with a cancellation token; a per-folder container holds the graph (E1). Events become `EventEmitter`s.
- **Acceptance:** Create two producers whose `inputs` are each other's output paths: the Issues view shows the cycle problem naming both. Editing the manifest to remove the dependency clears it within the debounce window.
- **Owner:** C2
- **Plan status:** Same

### PRV-24 `graph.json` cache
- **Feature:** `.acadus/graph.json` holds `{"producers": [...], "bindings": [...], "fingerprints": {<producerId>: {...}}}` written with kotlinx pretty print (4-space indent), `encodeDefaults` off (so `producedDirty: false` and `fingerprintVersion: 1` are omitted; `fingerprintVersion: 2` is written), through `graph.json.tmp` and an atomic replacing move. Only `fingerprints` is read back. Entries decode one by one with unknown keys ignored. When the file is not valid JSON, has no `fingerprints` object, or has unreadable entries, it is copied to `graph.json.corrupt` (replacing), a problem ".acadus/graph.json could not be fully read because <reason>. A copy was saved as .acadus/graph.json.corrupt. Artifacts whose fingerprints were lost show as never produced until they are regenerated." is added, and fingerprints already in memory fill the gaps. A write failure deletes the temp file silently. The fingerprint holds `producerId`, `inputsHash`, `outputsHash` (artifact id to hash), `producedAtCommit`, `producedAtIso`, `producedDirty`, `fingerprintVersion`. `updateFingerprint` replaces one entry, saves and invalidates the staleness snapshot of that producer's artifacts. Deleting the file makes every artifact "never produced".
- **Kotlin:** `engine/ProvenanceGraphService.kt`, `model/ProvenanceModel.kt`
- **Tests:** `ProvenanceGraphServiceTest.testCorruptGraphCacheIsSetAsideAndReported`, `testOneUnreadableFingerprintDoesNotCostTheOthers`, `testReadableGraphCacheIsNotReported`; `StalenessDetectorTest.testExistingGraphJsonWithoutAVersionIsReadAsVersion1AndStaysFreshAfterTheUpgrade`, `testGraphJsonRecordsTheVersionOnlyWhenItIsNotTheDefault`
- **Strings:** the corrupt-cache problem literal
- **VS Code:** zod schema for the cache with the same optionality; the writer must emit the same keys and omit the same defaults. Shared between IDEs, so a graph written by VS Code must load in PyCharm and the reverse. Binding offsets are UTF-16 code unit offsets, which match VS Code's string offsets.
- **Acceptance:** Load a `graph.json` written by the plugin (fixture) and write it back unchanged apart from the changed entry: other keys keep their values. Truncate the file: the corrupt copy appears, the problem is shown, and no exception reaches the user.
- **Owner:** C2
- **Plan status:** Same

### PRV-25 Producer DAG and ordering
- **Feature:** `producerDag()` maps each producer to the producers that consume its artifacts: an edge `A -> B` exists when an input string of `B` equals the path of an artifact of `A` exactly (no glob expansion, no normalization) and `A != B`. `topologicalOrder(ids)` expands `ids` to all transitive downstream producers, orders them with Kahn's algorithm (ready nodes taken in sorted id order), and appends nodes left on a cycle in manifest declaration order. `dependencyCycles()` groups mutually reachable producers in declaration order.
- **Kotlin:** `engine/ProvenanceGraphService.kt`
- **Tests:** `ProvenanceGraphServiceTest.testDependencyCycleIsReported`; `ExecutionServiceTest` (ordering of regeneration)
- **Strings:** n/a
- **VS Code:** Same algorithms (ties broken by sorted id, exactly).
- **Acceptance:** A diamond (a to b and c, both to d) orders a, b, c, d; with ids `{c}` the order is c, d; a cycle between x and y returns both in manifest order.
- **Owner:** C2
- **Plan status:** Same

### PRV-26 Which producers a file change affects
- **Feature:** `dependentsOf(path)`: producers whose `inputs` contain the path, whose `script` equals it, or one of whose input globs (an input containing `*`, `?` or `[`) matches it under the JDK `glob:` matcher on the relative path. `affectedBy(path)` adds the producers one of whose artifacts has that path. `bindingsForArtifact`, `producerForArtifact`, `artifactDecl` look up by id. Args that name files are tracked by the hash but not by `dependentsOf` (a change to such a file does not trigger a targeted recompute).
- **Kotlin:** `engine/ProvenanceGraphService.kt`
- **Tests:** `StalenessDetectorTest.testDependentsOf`, `testRecomputeAfterChange`
- **Strings:** n/a
- **VS Code:** Same, with JDK glob semantics reproduced by `picomatch` or an own translator; record any difference (`**` crossing separators, `{a,b}` alternation, `[` ranges) in `PORT_NOTES.md`.
- **Acceptance:** Input `data/**/*.csv` matches `data/a/b.csv` and not `data/a.txt`; input `src/*.py` matches `src/m.py` and not `src/sub/m.py`.
- **Owner:** C2
- **Plan status:** Same

### PRV-27 Environment identity and interpreter version
- **Feature:** For fingerprint version 2 the environment identity of a producer is kind `bare` with identity `lock=<hash>;python=<version>` when the project root holds one of `uv.lock`, `poetry.lock`, `pdm.lock`, `Pipfile.lock`, `requirements.lock`, `conda-lock.yml` (the first found, hashed as `sha256:<hex>`), else `python=<version>`; an unknown version is `python=unknown` and the details carry the note "The interpreter's version could not be determined.". The interpreter is `producer.interpreter` unless it is `project`, then the Python SDK of the module that contains the script, then the project SDK (each only if its home path exists); there is no PATH fallback in this computation (the runners have one). The version comes from running `<interpreter> --version` (stdout and stderr merged, trimmed, first line, `Python ` prefix removed) once per interpreter path per IDE session; a failure caches "unavailable", an unknown path "unknown", and both give no version. Fingerprint version 1 uses the strings `interpreter:<path>;version:<raw output>` (per producer) and, for fingerprints older than per-producer signatures, `interpreter:<project SDK path>;version:<raw>;latex-engine:<engine>`.
- **Kotlin:** `engine/FingerprintService.kt` (`environmentIdentity`, `lockHash`, `LOCKFILES`), `engine/ProvenanceGraphService.kt` (`computeEnvSignature`, `pythonVersion`, `interpreterVersion`, `computeLegacyEnvSignature`), `adapters/ExecutionService.kt` (`configuredInterpreter`)
- **Tests:** `FingerprintServiceTest.testInterpreterPathIsNotPartOfTheInputsHashButItsVersionIs`, `testLatexEngineSettingDoesNotChangeInputsHash`; `StalenessDetectorTest.testFingerprintRecordedUnderLegacySignatureStaysFresh`
- **Strings:** the details note above
- **VS Code:** The interpreter is resolved from the Python extension's environment API (plan), with the manifest `interpreter` first. Version 2 fingerprints depend only on the Python version and the lockfile hash, so they agree across IDEs when both use the same Python version. Version 1 fingerprints contain the interpreter path and the legacy form includes an IDE setting (the LaTeX engine); they cannot be reproduced by VS Code, so a project fingerprinted at version 1 in PyCharm shows `INPUT_CHANGED` in VS Code until regenerated (see Unclear behaviour).
- **Acceptance:** With a venv at Python 3.12.4 and a `uv.lock`, the identity is `lock=sha256:<hash of uv.lock>;python=3.12.4`. Moving the venv path changes nothing; upgrading Python to 3.12.5 changes the inputs hash. With no interpreter configured the identity is `python=unknown`.
- **Owner:** C1
- **Plan status:** Same

### PRV-28 Fingerprint version dispatch
- **Feature:** `supports(v)` is true for 1 and 2. A recorded fingerprint is verified under the rules of its own version (`inputsHashMatches`): version 2 recomputes the version 2 hash; version 1 matches if either the per-producer v1 hash or the legacy v1 hash equals the recorded one; any other version is unsupported and the status is `FINGERPRINT_VERSION`. A version 1 hash is never compared with a version 2 hash. New fingerprints record version 2; a fingerprint without the field reads as 1.
- **Kotlin:** `engine/FingerprintService.kt`, `model/ProvenanceModel.kt`
- **Tests:** `StalenessDetectorTest.testAVersion1HashIsNeverComparedWithAVersion2Hash`, `testAFingerprintOfAVersionThisBuildDoesNotKnowNeedsRegenerationWithItsOwnReason`, `testRegeneratingAVersion1FingerprintMovesItToVersion2`; `FingerprintServiceTest`
- **Strings:** `stale.fingerprintVersion`, `stale.fingerprintVersion.explain`
- **VS Code:** Same dispatch; must produce byte-identical hashes to the JVM for both versions (risk R1).
- **Acceptance:** Run `RunFormatFixturesTest`'s cases (acadus-exp fixtures) through the TS implementation: every expected hash matches. A fingerprint with `fingerprintVersion: 3` yields `FINGERPRINT_VERSION`.
- **Owner:** C1
- **Plan status:** Same

### PRV-29 Inputs hash rules
- **Feature:** The inputs hash is `sha256:` plus the SHA-256 of: for each path in the sorted (UTF-16 code unit order) deduplicated input set, the UTF-8 path bytes then the ASCII `sha256:<hex>` hash of the file's bytes (missing files, folders skipped); then the args joined by NUL when any; then the env entries sorted by key as `k=v` joined by NUL when any; version 2 then appends NUL `environment:<kind>;<identity>`, NUL `params:<canonical JSON>` when params are non-empty and NUL `seed:<n>` when a seed exists; version 1 appends the signature string. The input set is: explicit (non-glob) inputs, the script unless already an input, every argument not starting with `-` that names an existing file or folder, and every file matching an input glob in a walk that skips `.git`, `.hg`, `.svn`, `CVS`, `_svn`, `__pycache__`, `.DS_Store`, `vssver.scc`, `vssver2.scc` and names ending `.pyc`, `.pyo`, `.rbc`, `.yarb`, `~`, does not follow directory symlinks, and uses `/` separators. Version 1 used the IDE's own walk and ignore setting. Environment kind must be one of bare, venv, uv, conda, modules, docker, podman, apptainer and the identity must be non-empty, else an error. Full definition and fixtures are in `running.md` (C1 items); this item is the staleness-side contract.
- **Kotlin:** `engine/runformat/InputsHash.kt`, `engine/runformat/ProjectTree.kt`, `engine/runformat/CanonicalJson.kt`
- **Tests:** `RunFormatFixturesTest`, `FingerprintServiceTest.testChangingScriptChangesInputsHash`, `testChangingUnrelatedFileDoesNotChangeInputsHash`, `testScriptIsImplicitInput`
- **Strings:** n/a
- **VS Code:** `DiskTree`-equivalent over Node `fs` (async), with the same hash cache keyed on path, mtime and size, and the 2000 ms racy-window rule (a hash of a file modified within the last 2 seconds is not cached).
- **Acceptance:** The acadus-exp fixture cases give equal hashes in TS and Kotlin; changing an unrelated file changes nothing; changing the script changes the hash.
- **Owner:** C1
- **Plan status:** Same

### PRV-30 Output hash and formatted value
- **Feature:** The output hash of an artifact is the `sha256:` hash of the file bytes (figures, and values without a selector), or, for a value with a selector, of the UTF-8 bytes of the strictly formatted value. It is absent (empty) when the file is missing or a directory, when the selector finds nothing, or when the format is outside the supported set. File text is decoded as UTF-8 with invalid bytes replaced by U+FFFD. The formatted value (lenient formatting, PRV-22) is what bindings are compared with. Both are cached per file path, selector, format and file version (stamp), and the cache is cleared when it holds more than 20000 entries.
- **Kotlin:** `engine/FingerprintService.kt` (`outputHash`, `extractFormattedValue`), `engine/runformat/OutputHash.kt`
- **Tests:** `FingerprintServiceTest.testValueArtifactHashTracksSelectedValue`, `testFigureArtifactHashesWholeFile`, `testExtractFormattedValue`
- **Strings:** n/a
- **VS Code:** Same; the cache key uses mtime and size (no IDE modification stamp).
- **Acceptance:** A value artifact over `{"acc": 0.9245}` with `.2%` has the output hash of the text `92.45%`; changing the file to `0.9246` changes the hash; a `%e` format gives no hash.
- **Owner:** C1
- **Plan status:** Same

### PRV-31 Staleness status rules
- **Feature:** `computeStatus(artifactId)` returns the first matching reason in this order: no producer or artifact found: `NEVER_PRODUCED`; no fingerprint for the producer: `NEVER_PRODUCED`; no project directory: `OUTPUT_MISSING`; output file missing: `OUTPUT_MISSING`; fingerprint version unsupported: `FINGERPRINT_VERSION`; inputs hash mismatch under the recording version: `INPUT_CHANGED`; recorded output hash for this artifact exists and the current output hash differs: `OUTPUT_DRIFTED` (no check when the artifact has no recorded hash); for a value artifact with a selector, a binding whose rendered text (trimmed) differs from the current formatted value (trimmed): `VALUE_MISMATCH` (skipped when the value cannot be extracted); else `NONE`. Reasons as strings: `INPUT_CHANGED`, `OUTPUT_MISSING`, `NEVER_PRODUCED`, `VALUE_MISMATCH`, `OUTPUT_DRIFTED`, `FINGERPRINT_VERSION`, `NONE`. A value artifact is checked against every binding of its id.
- **Kotlin:** `engine/StalenessDetector.kt`, `model/ProvenanceModel.kt` (`StaleReason`, `StaleStatus`)
- **Tests:** `StalenessDetectorTest` (all `testNeverProduced`, `testNoneWhenFresh`, `testInputChanged`, `testOutputMissing`, `testValueMismatch`, version tests), `StalenessBenchmarkTest`
- **Strings:** `stale.inputChanged` ("Input changed"), `stale.outputMissing` ("Output file missing"), `stale.neverProduced` ("Never produced"), `stale.valueMismatch` ("Value mismatch"), `stale.outputDrifted` ("Output changed outside Acadus"), `stale.fingerprintVersion` ("Fingerprint from a newer Acadus"), `stale.fingerprintVersion.explain`
- **VS Code:** Same order of checks, as a pure function over `ProjectTree` plus the graph (C2); labels in the Issues and Provenance views come from the same bundle strings.
- **Acceptance:** Each case of `StalenessDetectorTest` ports as vitest. Manually: edit `scripts/train.py` (add a space): the artifacts of `train` show "Input changed" within 2 seconds of saving; delete `results/m.json`: "Output file missing".
- **Owner:** C2
- **Plan status:** Same

### PRV-32 Staleness snapshot and event-driven recompute
- **Feature:** `statusFor(id, fresh=false)` returns the snapshot entry when present, else computes live; `fresh=true` always computes live (used by regeneration loops and Explain Freshness). `allStale()` always computes live for every artifact and refreshes the snapshot. `recomputeAll()` refreshes the snapshot. `lastKnownStale()` returns the snapshot without computing (for the UI thread). `recomputeAfterChange(paths)` recomputes only the artifacts of producers affected by the paths (`affectedBy`) and merges them into the snapshot. `invalidateSnapshotForProducer` drops that producer's snapshot entries when its fingerprint changes. All computations run inside one "pass" that shares one directory walk per fingerprint version. The status of the artifacts, as seen in the tool window, inspections and markers, comes from the same snapshot.
- **Kotlin:** `engine/StalenessDetector.kt`, `engine/FingerprintService.kt` (`inPass`)
- **Tests:** `StalenessDetectorTest.testAllStale`, `testRecomputeAfterChange`; `StalenessBenchmarkTest`; `PerformanceGuardsTest`
- **Strings:** n/a
- **VS Code:** Core `StalenessDetector` with the same API; hashing is async and off the extension host's hot path (worker thread for large trees, see `cross-cutting.md`).
- **Acceptance:** On a project with 2000 input files, a single file save recomputes only its producers (instrumented count of hashed files), and the Issues view updates within 1 second of the debounce.
- **Owner:** C2
- **Plan status:** Same

### PRV-33 Explain Freshness
- **Feature:** From the context menu of a producer or artifact (Provenance view) or of a stale issue (Issues view): the non-modal dialog "Acadus: Freshness for '<producer>'" shows, in a preformatted label, one line per artifact "<id>: fresh | <reason text>" (live status), a blank line, then either the unsupported-version explanation, "Inputs hash: MATCH (fingerprint version N)", or "Inputs hash CHANGED (fingerprint version N)" with the first 20 characters of the recorded and the current hash followed by an ellipsis. Below it a table "Input path" and "Current hash (prefix)" lists every non-glob input and the script (sorted, script added when not already an input) with the first 20 characters of the current content hash and an ellipsis, or "missing". Recorded per-file hashes are not stored, so the table never marks a changed row. Only OK is offered. The help topic is the Explain Freshness page.
- **Kotlin:** `ui/ExplainFreshnessDialog.kt`, `ui/AcadusToolWindowFactory.kt`
- **Tests:** none
- **Strings:** `toolWindow.explainFreshness` ("Explain Freshness…"), `stale.*` keys above, literals in the dialog
- **VS Code:** Command `acadus.explainFreshness` ("Acadus: Explain Freshness…"), tree item context menu, issue item context menu; a webview (E5) with the same content, plus a table. Proposed improvement is out of scope.
- **Acceptance:** On a producer whose script was edited: the dialog shows "<artifact>: Input changed", "Inputs hash CHANGED (fingerprint version 2)" and two 20-character prefixes that differ; the table lists the script with its current hash prefix.
- **Owner:** E5
- **Plan status:** Same

### PRV-34 Provenance view
- **Feature:** Tree (root hidden) of producers; each has an optional "Inputs" group (every declared input string, globs included) and one node per artifact. A producer node shows `id` bold and the run summary greyed; an artifact node shows `id`, then `kind, path` greyed, then the lower-cased staleness reason in red when stale; under an artifact one "used in <manuscript path>" node per distinct manuscript file with a binding. Producers and artifacts are expanded, bindings folded. Empty text "No producers declared yet" with a link "Register a producer" that runs the Register as Producer action. Double-click: producer opens its script (or the manifest for a command producer), input opens the file, artifact opens its first binding, else its output file, else its producer's script (`navigateToArtifact`), binding opens the file at the binding's offset. The context menu on a producer or artifact: "Explain Freshness…", "Propagate from Current Outputs", and, when the runner is acadus-exp: "Regenerate on Target…", "Check Target…" (the target is the last one used for the producer, else the producer's `target`).
- **Kotlin:** `ui/AcadusToolWindowFactory.kt` (`ProvenancePanel`, `navigateToArtifact`)
- **Tests:** none
- **Strings:** `toolWindow.provenanceTree` ("Provenance Graph"), `toolWindow.explainFreshness`, `toolWindow.propagateFromOutputs`, literals ("Inputs", "No producers declared yet", "Register a producer", "used in ...", "Regenerate on Target…", "Check Target…")
- **VS Code:** `TreeView` `acadus.provenance` in an Acadus activity bar container, with the same node kinds, icons from codicons (file by extension via the ThemeIcon `resourceUri`), `description` for the greyed text, and the stale reason in `description` with a `charts.red` coloured icon. Commands for the menu items use `viewItem` context values.
- **Acceptance:** Open the iris example: the tree shows its producers, inputs and artifacts, with bindings under artifacts used in `paper/main.tex`. Double-click a `\acadusvalue` artifact: `main.tex` opens at the binding. After editing the script, artifact rows show "input changed" in red within 2 seconds.
- **Owner:** E4
- **Plan status:** Same

### PRV-35 Issues view
- **Feature:** A list that shows, in this order: manifest and graph problems (error icon; text `message (path)` when it has a path), stale artifacts (warning icon, `id` then the reason text greyed), bindings whose artifact id is not declared (error icon, "<id>  used in <path>, but not declared in the manifest", distinct per id and file), and declared artifacts with no binding (information icon, "<id>  declared, but nothing in the manuscript uses it"). Empty text "Everything is up to date" with "Nothing is stale, unbound, or broken.". The tab title is "Issues (N)" when N is greater than zero. Double-click: stale or unbound opens the artifact, unknown id opens the file at the binding offset, a problem opens the manifest. The context menu on a stale row: "Explain Freshness…", "Go to Manuscript", "Propagate from Current Outputs". The first time stale issues are visible a one-time tip (id `acadus.gotit.stale`) says "Double-click an artifact to open it in the manuscript, right-click for Explain Freshness, or regenerate everything stale with the play button in the header." Issues also feed the Problems panel in VS Code (plan).
- **Kotlin:** `ui/AcadusToolWindowFactory.kt` (`IssuesPanel`)
- **Tests:** none
- **Strings:** literals above; `toolWindow.goToManuscript` ("Go to Manuscript")
- **VS Code:** `TreeView` `acadus.issues` with the badge count on the view (`TreeView.badge`), same rows, and a `DiagnosticCollection` named "acadus" with errors for problems and unknown ids and warnings for stale bindings (E2 owns the diagnostics; E4 the view). The tip becomes a one-time information message or is dropped (Proposed).
- **Acceptance:** In a project with one stale artifact, one binding to an undeclared id and one unused artifact, the view shows three rows in the order stale, unknown id, unused (plus problems first when present); the view badge shows 3.
- **Owner:** E4
- **Plan status:** Same

### PRV-36 Overview view
- **Feature:** First tab. Without `.acadus/` it shows "This project is not an Acadus project yet", an explanation ("Initializing creates .acadus/ with the manifest, a manuscript from a plain or venue template, and the instructions AI agents need. Nothing existing is overwritten.") and a button "Initialize Research Project…" with a "Getting started" link. With `.acadus/` it shows the project name; "<n> artifact(s) from <m> producer(s), used <k> time(s) in the manuscript"; one status line (error icon "N manifest problem(s); see the Issues tab"; else warning "N artifact(s) out of date" with link "Regenerate all"; else OK "Every result in the manuscript is up to date" when artifacts exist; else "No results declared yet" with link "Register a producer…" that asks for a `.py` file first); a warning "The PDF is out of date with the propagated values" when the PDF is not current; the Get Started checklist when visible (see `cross-cutting.md`); and eight feature blocks, each with an icon, a title, a description and links plus a "Learn more" documentation link: Track results (Register producer…, Open manifest), Keep the paper current (Regenerate stale, Use current outputs), Write the manuscript (none), Venue templates (shows the current template; Change paper template…), Overleaf (connect or pull, push, with remote name, last synced commit and pull interval), References (Zotero library…, Check citations), Knowledge base (set up or open, with paper and proposal counts), AI agents (MCP text depends on whether the IDE's MCP server is available; MCP Server settings, Skill registry…). Footer links: Documentation, Settings, About Acadus. Facts needing file reads (stale count, PDF currency, knowledge base status) are computed off the UI thread after a 150 ms debounce and shown when ready; before that the last snapshot is shown.
- **Kotlin:** `ui/OverviewPanel.kt`, `ui/GetStartedPanel.kt`, `ui/AcadusToolWindowFactory.kt`
- **Tests:** `GetStartedPanelTest`
- **Strings:** literals in `ui/OverviewPanel.kt`
- **VS Code:** A webview view `acadus.overview` (E4) with the same sections; links invoke commands. The MCP line reflects the extension's own MCP server state, since VS Code has no IDE-bundled server (D4); say so in the text.
- **Acceptance:** Open the iris example: counts match the Provenance view; "Regenerate all" appears when something is stale and runs `acadus.regenerateAllStale`. In a folder without `.acadus/` only the initialize block shows.
- **Owner:** E4
- **Plan status:** Same

### PRV-37 View refresh behaviour
- **Feature:** The three tabs (Overview, Provenance, Issues) and the Runs tab refresh together: on `graphRebuilt`, `stalenessChanged`, `propagationCompleted`, `pdfStateChanged`, `knowledgeBaseChanged` the staleness is recomputed on a pooled thread after a 150 ms debounce (each new request cancels the pending one) and the three views are updated on the UI thread together. On creation they show the last snapshot immediately, then the live result. The Zotero tab reloads tracked references with every refresh.
- **Kotlin:** `ui/AcadusToolWindowFactory.kt`, `engine/AcadusEvents.kt`
- **Tests:** none
- **Strings:** n/a
- **VS Code:** One refresh coordinator per workspace folder with a 150 ms debounce, computing staleness once and pushing the result to all views (E4); computation off the main thread where hashing is large.
- **Acceptance:** Trigger ten file saves within 100 ms: exactly one recomputation runs (instrumented), and the three views show the same stale count.
- **Owner:** E4
- **Plan status:** Same

### PRV-38 Reindex Provenance Graph
- **Feature:** Tools > Acadus > "Reindex Provenance Graph" (also in the tool window's gear menu) calls `rebuild()` on the UI thread, then publishes `graphRebuilt`. No progress or notification. It is the way to recover after external changes the watcher missed.
- **Actions:** Acadus.ReindexProject
- **Kotlin:** `actions/ReindexAction.kt`
- **Tests:** none
- **Strings:** `action.reindex` ("Reindex Provenance Graph")
- **VS Code:** Command `acadus.reindexProject` ("Acadus: Reindex Provenance Graph"), palette and the Acadus view's overflow menu; runs off the UI thread with a status bar spinner (the Kotlin runs on the UI thread, which VS Code must not do).
- **Acceptance:** Edit `.acadus/manifest.yaml` outside VS Code with file watching disabled, run the command: the views show the new producers.
- **Owner:** E1
- **Plan status:** Same

### PRV-39 Project detection
- **Feature:** `isEnabled(dir)` is true when `.acadus/` exists. `hasManifest(project)` is true when `.acadus/manifest.yaml` exists (VFS or disk); a bare `.acadus/` does not count because the graph cache creates one. Background work (graph rebuilds, staleness passes, refreshes on focus) runs only when a manifest exists.
- **Kotlin:** `engine/AcadusProjectDetector.kt`
- **Tests:** `PerformanceGuardsTest`
- **Strings:** n/a
- **VS Code:** Activation event `workspaceContains:.acadus/manifest.yaml`; the same two predicates in core; context key `acadus.hasManifest` for `when` clauses.
- **Acceptance:** Open a folder with only `.acadus/graph.json`: the extension stays inactive and starts no watchers. Open one with a manifest: the Acadus view container appears.
- **Owner:** E1
- **Plan status:** Same

## Unclear behaviour

- `engine/FingerprintService.kt` and `engine/ProvenanceGraphService.kt`: a fingerprint recorded at version 1 in PyCharm cannot be reproduced in VS Code (the signature includes the project SDK path and, in the legacy form, an IDE setting). The acceptable outcome (a one-time `INPUT_CHANGED` until the next run, or a tolerance rule such as comparing only the version part) is not stated anywhere.
- `engine/ProvenanceGraphService.kt` `interpreterVersion`: the cache lives for the IDE process, so installing a new Python at the same path keeps the old version until restart. Whether VS Code should refresh the version on environment change is not specified.
- `engine/PythonArtifactHeuristics.kt` `fromCall`: `call.arguments.filterIsInstance<PyStringLiteralExpression>()` takes the first string literal among all arguments, including keyword arguments' values only if PSI exposes them as arguments (it exposes `PyKeywordArgument` wrappers, not literals, so keyword values are skipped). That is inferred from the PSI API, not from a test.
- `engine/ManifestWriteService.kt`: SnakeYAML output (key quoting, flow vs block, handling of `~`, multi-line strings, and 4-space-indented lists under `indent=2`) is not specified; exact text parity with the TS writer needs fixtures generated from the Kotlin writer.
- `ui/AcadusToolWindowFactory.kt` Issues tab: "unbound artifact" rows count artifacts with no binding of any kind, including figure artifacts that are used only through run exports; whether that is the intended meaning is not stated.
