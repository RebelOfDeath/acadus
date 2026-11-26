# Parity checklist: references (Zotero, `.bib` sync, citation checking)

Area prefix `REF`. Source docs: `docs/references.md`, `docs/troubleshooting.md`, CHANGELOG entries for Zotero (M03.01) and ARS. Kotlin paths are relative to `src/main/kotlin/com/jetbrains/acadus/`. Tools for agents (`acadus_zotero_*`, `acadus_bib_*`, `acadus_check_citations`) are specified in `agents.md` and `mcp-tools.json`.

Shared facts used by several items:

- The Zotero local API is plain HTTP on `http://127.0.0.1:23119` (setting default), no key. Requests are `GET`, 10 second request timeout, 5 second connect timeout (`ZoteroAdapter.send`). Node has no separate connect timeout, so the port uses one 10 second `AbortSignal.timeout` per request (record in `PORT_NOTES.md`).
- Library path segment: `/users/<id>` for the personal library (id `0`, display name `My Library`), `/groups/<id>` for a group. All URLs are `<base>/api<segment>/...`, with the base trimmed and trailing `/` removed.
- Project settings that these items read live in `.idea/acadus.xml` in PyCharm: `zoteroLocalApiBaseUrl` (default `http://127.0.0.1:23119`), `zoteroAdditionalGroupIds` (default empty, comma separated), `zoteroBibPath` (default `references.bib`), `manuscriptRoot`. Per decision D1 VS Code does not read them; the VS Code values are workspace settings (see `settings.md`).
- The tracked-reference sidecar `.acadus/zotero-references.json` is shared between the IDEs and must stay byte-compatible (see REF-11).

## Zotero connection and reads (core)

### REF-01 Zotero settings group
- **Feature:** Settings > Tools > Acadus has a collapsible group "Zotero Library" with four controls: **Local API base URL** (comment: reachable while Zotero runs with Settings > Advanced > "Allow other applications" enabled), a read-only paragraph saying personal and group libraries are discovered automatically, **Additional group ids** (comma separated, only needed if a group does not show up), and **.bib file path** (relative to the LaTeX root document's folder, or the manuscript root or project root when no root document exists; "Acadus only touches the entries it added here"), plus a **Test connection** button. All values are per project.
- **Kotlin:** `settings/AcadusConfigurable.kt`, `settings/AcadusProjectSettings.kt`
- **Tests:** `RunnerSettingsTest` (settings plumbing only), none for the Zotero group itself
- **Strings:** `settings.zotero.group`, `settings.zotero.localApiBaseUrl`, `settings.zotero.additionalGroupIds`, `settings.zotero.bibPath`; inline comments in `AcadusConfigurable.kt`
- **VS Code:** Three workspace (resource scope) settings, see `settings.md` for the final keys; a command "Acadus: Test Zotero Connection" (Proposed: `acadus.zotero.testConnection`) shows the same information and warning messages as REF-02. Description texts are copied from the Kotlin comments.
- **Acceptance:** Open Settings, search "acadus zotero": three entries with the defaults above and the same description text. Clear the base URL and run Test Zotero Connection: the warning reads "Set a local API base URL in Settings > Tools > Acadus > Zotero Library first." (adjusted to name the VS Code setting).
- **Owner:** E1
- **Plan status:** Changed (settings move from `.idea/acadus.xml` to `.vscode/settings.json`, D1)

### REF-02 Connection test
- **Feature:** `testConnection(library = personal)` requests `<base>/api/users/0/items?limit=1&format=json`. HTTP 2xx gives `connected=true`, detail "Connected to Zotero (HTTP <code>)."; any other status gives false and "Zotero responded with HTTP <code>."; an exception (refused, timeout) gives false and "Could not reach Zotero at <base>. Make sure Zotero is running and \"Allow other applications\" is enabled in Zotero's Settings > Advanced."; a blank base URL gives false and "Set a local API base URL in Settings > Tools > Acadus > Zotero Library first.". The Settings button shows an info dialog titled "Acadus: Zotero connection" on success and a warning dialog on failure. The Zotero tab calls it first on every refresh and shows the detail in its status line when it fails.
- **Kotlin:** `adapters/ZoteroAdapter.kt`, `model/ZoteroModel.kt`, `settings/AcadusConfigurable.kt` (`testZoteroConnection`)
- **Tests:** `ZoteroAdapterTest` (`testIsConfiguredWhenBaseUrlIsSet`, `testIsNotConfiguredWhenBaseUrlIsBlank`, `testTestConnectionSucceedsOnHttp200`, `testTestConnectionFailsOnNon2xx`)
- **Strings:** inline literals in `ZoteroAdapter.kt` (quoted above)
- **VS Code:** `ZoteroAdapter.testConnection()` in core over an injected HTTP function (tests fake it, as the Kotlin test overrides `send`). Result shown with `showInformationMessage` or `showWarningMessage` titled "Acadus: Zotero connection".
- **Acceptance:** With a stub server on port 23119 answering 200 for the items URL, the command shows "Connected to Zotero (HTTP 200)."; stop the stub and it shows the "Could not reach Zotero at http://127.0.0.1:23119..." text; make the stub answer 403 and it shows "Zotero responded with HTTP 403.".
- **Owner:** C7
- **Plan status:** Same

### REF-03 Library discovery
- **Feature:** `fetchLibraries()` returns the personal library first, then discovered groups, then manually configured groups. With a blank base URL only the personal library is returned. Discovery is `GET <base>/api/users/0/groups?format=json`, best effort (any exception or non-2xx yields none). Manual ids (split on `,`, trimmed, empties dropped, ids already discovered dropped) are each resolved with `GET <base>/api/groups/<id>?format=json`; if that fails or does not parse, the group is still listed as `Group <id>`. A group with a blank name is named `Group <id>`. Groups are marked read-only by documentation only; no write calls exist.
- **Kotlin:** `adapters/ZoteroAdapter.kt`, `adapters/ZoteroGroupParser.kt`, `model/ZoteroModel.kt`
- **Tests:** `ZoteroAdapterTest` (`testFetchLibrariesAlwaysIncludesPersonalFirst`, `testFetchLibrariesDiscoversGroupsFromTheGroupsEndpoint`, `testFetchLibrariesMergesManuallyConfiguredGroupIdsNotAlreadyDiscovered`, `testFetchLibrariesDegradesToPersonalOnlyWhenGroupDiscoveryFails`)
- **Strings:** `Group <id>`, `My Library` (inline)
- **VS Code:** Same logic in core; Zotero view's library picker lists the result.
- **Acceptance:** Stub `/api/users/0/groups` returning two groups and set additional ids `42, 7`: the picker lists "My Library", the two groups, then groups 42 and 7 (named `Group 42` when the stub 404s). Make the groups endpoint fail: only "My Library" appears.
- **Owner:** C7
- **Plan status:** Same

### REF-04 Collection tree
- **Feature:** `fetchCollections(library, maxCollections=500)` walks the whole tree breadth first: top level `GET <base>/api<seg>/collections?format=json&limit=100`, then each collection's children `.../collections/<key>/collections?format=json&limit=100`. Each node records the collection it was fetched under as `parentKey` (null at top level). The walk stops at 500 collections, and stops quietly at the first failed request (exception or non-2xx), returning what it has. There is no paging: a parent with more than 100 children shows only the first 100. A blank base URL returns an empty list.
- **Kotlin:** `adapters/ZoteroAdapter.kt`, `adapters/ZoteroCollectionParser.kt`
- **Tests:** `ZoteroAdapterTest` (`testFetchCollectionsBuildsTreeAcrossLevels`, `testFetchCollectionsRespectsMaxCollectionsCap`, `testFetchCollectionsReturnsEmptyWhenNotConfigured`, `testFetchCollectionsWorksForAGroupLibrary`), `ZoteroCollectionParserTest`
- **Strings:** n/a
- **VS Code:** Same logic in core, per library, in parallel across libraries is allowed but the order of results must match the sequential order.
- **Acceptance:** Stub with 3 levels of collections: tree shows all levels with correct parents. Stub with 600 collections: exactly 500 appear. Stub failing on the second request: the first level still shows.
- **Owner:** C7
- **Plan status:** Same

### REF-05 Collection items with pagination
- **Feature:** `fetchCollectionItems(library, key, maxItems=500)` reads `.../collections/<key>/items/top?format=json&limit=100&start=<n>` page by page (top-level items only, so child notes and attachments are excluded). It stops on an empty page, a page shorter than 100, or when 500 items are collected. Errors return the items so far plus `error` ("Fetch failed: <message>" for an exception, "Zotero responded with HTTP <code>." for non-2xx). `truncated` is `items.size > maxItems`.
- **Kotlin:** `adapters/ZoteroAdapter.kt`
- **Tests:** `ZoteroAdapterTest` (`testFetchCollectionItemsPaginatesAcrossPages`, `testFetchCollectionItemsTruncatesAtMaxItems`, `testFetchCollectionItemsReturnsErrorOnNon2xx`)
- **Strings:** "Zotero is not configured.", "Fetch failed: ...", "Zotero responded with HTTP ..." (inline)
- **VS Code:** Same logic in core.
- **Acceptance:** Stub returning pages of 100 then 1: 101 items, not truncated. Stub returning 100 items per page forever with default limits: exactly 500 items. Stub returning 500: see the note below on `truncated`.
- **Owner:** C7
- **Plan status:** Same
- **Note for PORT_NOTES:** with the default `maxItems=500` and page size 100, `items.size` can never exceed 500, so `truncated` is never true and the "first 500 shown" header text (REF-24) never appears, although the docs promise it. The test only covers `maxItems=5`. Port as is and record it.

### REF-06 Item search
- **Feature:** `searchItems(library, query, limit=25)` requests `.../items?q=<url-encoded query>&qmode=titleCreatorYear&limit=25&format=json`. Returns items stamped with the requested library, or an error: "Zotero is not configured." (blank base URL), "Zotero responded with HTTP <code>." (non-2xx), "Search failed: <message>" (exception, including malformed JSON).
- **Kotlin:** `adapters/ZoteroAdapter.kt`
- **Tests:** `ZoteroAdapterTest` (`testSearchItemsParsesResponseBodyAndStampsTheRequestedLibrary`, `testSearchItemsReturnsErrorOnNon2xx`)
- **Strings:** inline literals as above
- **VS Code:** Same logic in core.
- **Acceptance:** Search "attention 2017" against a stub: the request URL contains `q=attention+2017` (Java `URLEncoder` form, `+` for space) and `qmode=titleCreatorYear`. The port must send the same encoding (`+` for spaces, `%XX` upper case), since stubs may match on the URL.
- **Owner:** C7
- **Plan status:** Same

### REF-07 Item parsing
- **Feature:** `ZoteroItemParser.parse` maps the API's item array to `ZoteroItem(key, itemType, title, creatorSummary, date, doi, library)`. Entries with a blank `key` are dropped. `creatorSummary` is `meta.creatorSummary`, or when blank the creators joined by `, ` (each `name`, or `firstName lastName` trimmed). Unknown JSON fields are ignored, missing fields default to empty strings. `DOI` is read from `data.DOI`.
- **Kotlin:** `adapters/ZoteroItemParser.kt`, `model/ZoteroModel.kt`
- **Tests:** `ZoteroItemParserTest`
- **Strings:** n/a
- **VS Code:** Same parser in core; unknown fields tolerated.
- **Acceptance:** Feed the fixture JSON from `ZoteroItemParserTest` into the TypeScript parser and compare field by field. An entry with `key: ""` is absent.
- **Owner:** C7
- **Plan status:** Same

### REF-08 BibTeX export and deep link
- **Feature:** `fetchBibTex(library, key)` requests `.../items/<key>?format=bibtex` and returns the body, or null on non-2xx, blank body, exception or a blank base URL. `itemLink` is `zotero://select/library/items/<key>` for the personal library and `zotero://select/groups/<id>/items/<key>` for a group.
- **Kotlin:** `adapters/ZoteroAdapter.kt`
- **Tests:** `ZoteroAdapterTest` (`testItemLinkForPersonalLibrary`, `testItemLinkForGroupLibrary`)
- **Strings:** n/a
- **VS Code:** Same in core; the link is opened with `vscode.env.openExternal`.
- **Acceptance:** Double-click an item in a group library: the OS is asked to open `zotero://select/groups/<id>/items/<key>`.
- **Owner:** C7
- **Plan status:** Same

## The `.bib` file (core)

### REF-09 Where the `.bib` file lives
- **Feature:** The target file is `<dir>/<zoteroBibPath or "references.bib" if blank>` where `<dir>` is the LaTeX root document's folder when a root document resolves; else `<project>/<manuscriptRoot>` when `manuscriptRoot` is non-blank; else the project root. Missing parent folders are created on write. The file is read and written as UTF-8 text with `readText`/`writeText` (no BOM, no newline translation), and the IDE file system is refreshed afterwards.
- **Kotlin:** `adapters/BibSyncService.kt`, `engine/latex/LaTeXProjectService.kt`
- **Tests:** `BibSyncServiceTest` (`testBibFileIsWrittenUnderTheRootDocumentsDirectoryWhenOneExists`, `testBibFileFallsBackToManuscriptRootWhenNoRootDocumentExists`, `testBibFileFallsBackToProjectRootWhenNeitherRootDocumentNorManuscriptRootExist`)
- **Strings:** n/a
- **VS Code:** Same resolution in core with the root document supplied by the LaTeX engine (C3). The `.bib` change is picked up by VS Code's own file watcher.
- **Acceptance:** In a project with `paper/main.tex` as root, adding a reference creates or extends `paper/references.bib`. With no `.tex` file and manuscript root `paper/`, it goes to `paper/references.bib`; with neither, to the project root.
- **Owner:** C7
- **Plan status:** Same
- **Note for PORT_NOTES:** the `AcadusProjectSettings` comment says the path is "relative to the project root", the code and docs say relative to the root document's folder. The code is the reference.

### REF-10 Whole-entry `.bib` parsing and splicing
- **Feature:** `BibFileParser.parse` finds each `@type{key, ...}`: it scans for `@`, then the next `{`, then the matching `}` by brace depth (no handling of braces in quotes or escaped braces). The entry type is the text between `@` and `{`, trimmed; `comment`, `string`, `preamble` (any case) are skipped; the cite key is the text before the first `,` trimmed, entries with an empty key are skipped. Parsing stops at the first unmatched brace. `rawText` is the exact source slice, so unrelated entries round-trip byte for byte. `insertEntry` appends after `trimEnd()` of the text with one blank line (`\n\n`) and a final `\n` (an empty file becomes `entry\n`); `removeEntry` removes the first entry with that key and swallows the `\n`/`\r` run after it (trims leading newlines if it was first); `replaceEntry` swaps the first matching entry's text in place with the new text trimmed. All three return the text unchanged when the key is absent. Duplicate cite keys resolve to the first.
- **Kotlin:** `adapters/BibFileParser.kt`, `model/ZoteroModel.kt` (`BibEntry`)
- **Tests:** `BibFileParserTest`
- **Strings:** n/a
- **VS Code:** Port as a pure TypeScript module with the same algorithm (no `.bib` library); CRLF input must be preserved inside untouched entries.
- **Acceptance:** Run the ported `BibFileParserTest` cases. Extra: a file with CRLF line endings and a `@string{...}` block survives add and remove of another entry with the untouched parts identical.
- **Owner:** C7
- **Plan status:** Same

### REF-11 Tracked-reference sidecar
- **Feature:** Every reference Acadus adds is recorded in `.acadus/zotero-references.json` as an array of `TrackedReference {zoteroKey, citeKey, lastSyncedEntryText, libraryId="0", libraryIsGroup=false, libraryName="My Library"}`. It is written by kotlinx.serialization `prettyPrint` (4 space indent, `"key": value`, array of objects, no trailing newline) with `encodeDefaults` off, so the three library fields are omitted when equal to their defaults (the committed example `examples/iris-classification/.acadus/zotero-references.json` has only the first three). Reading tolerates a missing file, malformed JSON (returns empty list) and unknown fields are ignored on read only if the Kotlin serializer ignores them (it does not set `ignoreUnknownKeys`, so a file with extra fields reads as empty). The write is a plain `writeText`, not atomic; the parent folder is created.
- **Kotlin:** `adapters/BibSyncService.kt`, `model/ZoteroModel.kt`
- **Tests:** `BibSyncServiceTest` (`testAddReferenceWritesEntryAndTracksIt`, `testAddReferenceRecordsTheItemsLibraryForDisplay`)
- **Strings:** n/a
- **VS Code:** Same file, same shape; the writer must reproduce Kotlin's pretty-print layout and default omission so a file saved in VS Code diffs cleanly against one saved by PyCharm. Reads must accept both full and default-omitted objects.
- **Acceptance:** Load the iris-classification example, add one reference from a group library, and diff the file: only the new object is added, indented with four spaces, containing the three library fields; existing objects are unchanged. Adding one from the personal library produces an object without library fields.
- **Owner:** C7
- **Plan status:** Same
- **Note for PORT_NOTES:** reading a file with fields the Kotlin class does not know yields an empty list (no `ignoreUnknownKeys`), after which the next add overwrites the file and loses the tracking. Decide whether the port should tolerate unknown fields (safer) and record the difference.

### REF-12 Add references
- **Feature:** `addReference(item)` and `addReferences(items)` apply `tryAddReference` per item against the in-memory `.bib` text and tracked list, then write the `.bib` file and the sidecar once, only if at least one add succeeded. Per item the outcomes are, in order of checking: already tracked by `zoteroKey` gives success "<title> is already tracked." (nothing written for it); BibTeX fetch failed gives failure "Could not fetch a BibTeX export for <title> from Zotero."; BibTeX has no parseable entry gives failure "Zotero returned an empty or unparseable BibTeX entry for <title>."; cite key already in the `.bib` and not tracked gives failure "Citation key '<key>' already exists in <file> and isn't tracked by Acadus. Resolve the key collision in Zotero (or the .bib file) before adding this item."; otherwise success "Added <key> to <file>." with `insertEntry` of the first parsed entry's raw text and a new tracked record (library id, group flag and name copied from the item). Within one batch, items added earlier count for collision and tracking checks of later ones. Outcomes come back in input order.
- **Kotlin:** `adapters/BibSyncService.kt`
- **Tests:** `BibSyncServiceTest` (`testAddReferenceWritesEntryAndTracksIt`, `testAddReferenceIsIdempotentForAnAlreadyTrackedItem`, `testAddReferenceFailsOnCiteKeyCollisionWithAnUntrackedEntry`, `testAddReferenceFailsWhenZoteroExportUnavailable`, `testAddReferencesBulkImportsAWholeCollectionInOneWrite`, `testAddReferencesWithNoSuccessfulItemsDoesNotWriteFiles`)
- **Strings:** inline literals (quoted above)
- **VS Code:** Same in core, with file writes through the `ProjectTree`/file seam so tests run on a temp directory.
- **Acceptance:** Add a Zotero item with key `ABC` whose export is `@article{smith2020, ...}`: `references.bib` gains the entry after a blank line, the sidecar gains a record. Add it again: message "<title> is already tracked." and no file change. Pre-seed an untracked `@article{smith2020,...}` and add: the failure text above, no write.
- **Owner:** C7
- **Plan status:** Same

### REF-13 Remove a tracked reference
- **Feature:** `removeReference(citeKey, force=false)`: unknown key gives failure "'<key>' is not tracked by Acadus."; if the entry exists and its text differs from `lastSyncedEntryText` and not forced, failure "'<key>' was edited outside Acadus. Resolve the conflict before removing it." with `needsConflictResolution`; otherwise the entry is removed from the `.bib` file (if still present) and from the sidecar, success "Removed <key> from <file>.". An entry already deleted from the file is just untracked.
- **Kotlin:** `adapters/BibSyncService.kt`
- **Tests:** `BibSyncServiceTest` (`testRemoveReferenceDeletesACleanEntry`, `testRemoveReferenceRefusesWhenEntryDriftedExternally`, `testRemoveReferenceWithForceDeletesDespiteDrift`)
- **Strings:** inline literals (quoted above)
- **VS Code:** Same in core. The view's Remove button shows a warning modal for `needsConflictResolution`, otherwise writes the message to the status line.
- **Acceptance:** Select a clean tracked reference and press Remove: it disappears from the list and the file, status line shows "Removed <key> from references.bib.". Edit the entry in the file, press Remove: a warning modal with the "edited outside Acadus" text and nothing removed.
- **Owner:** C7
- **Plan status:** Same

### REF-14 Conflict detection
- **Feature:** `detectConflicts()` compares each tracked record with the current `.bib` entry of that cite key: missing gives `DELETED_EXTERNALLY` (current text null), a different raw text gives `MODIFIED_EXTERNALLY`, equal gives no conflict. Comparison is by exact string, so whitespace-only changes and CRLF conversions count as modifications. The result is recomputed on every refresh of the Zotero view and on opening the conflict review.
- **Kotlin:** `adapters/BibSyncService.kt`, `model/ZoteroModel.kt`
- **Tests:** `BibSyncServiceTest` (`testDetectConflictsIsEmptyWhenNothingChanged`, `testDetectConflictsReportsModifiedExternally`, `testDetectConflictsReportsDeletedExternally`)
- **Strings:** n/a
- **VS Code:** Same in core. Triggers in the extension: Zotero view refresh, and a debounced file watcher on the `.bib` file (Proposed; Kotlin only refreshes on view reload and after its own actions).
- **Acceptance:** Hand-edit a tracked entry and press Refresh: the tracked list marks it with a warning and "edited outside Acadus"; delete it: error icon and "deleted from the .bib file".
- **Owner:** C7
- **Plan status:** Same

### REF-15 Apply conflict resolutions
- **Feature:** `applyConflictResolutions(map citeKey to finalText?)`: a non-null text replaces the entry in place if present, else inserts it at the end, and the tracked record's `lastSyncedEntryText` becomes the trimmed text; a null removes the entry if still present and stops tracking. The `.bib` file and sidecar are each written once at the end, even when nothing changed.
- **Kotlin:** `adapters/BibSyncService.kt`
- **Tests:** `BibSyncServiceTest` (`testApplyConflictResolutionsRestoresADeletedEntryAndResyncsFingerprint`, `testApplyConflictResolutionsDroppingTrackingRemovesEntryAndStopsTracking`)
- **Strings:** n/a
- **VS Code:** Same in core, called by the review editor (REF-28).
- **Acceptance:** After deleting a tracked entry, resolve with "restore": the entry is back and the conflict count drops to zero. Resolve with "stop tracking" (null): the entry stays deleted and the record disappears.
- **Owner:** C7
- **Plan status:** Same

### REF-16 Bibliography declaration checks
- **Feature:** `LaTeXBibliographyCheck` finds `\bibliography{a,b}` (comma separated, trimmed) and `\addbibresource[opts]{file}` in the sources (root document plus every file it includes, UTF-8). `isDeclared(sources, file)` compares names with a `.bib` suffix stripped; `declaredBibFiles` returns paths as written with `.bib` appended where missing, de-duplicated, in declaration order. `BibSyncService.isBibliographyDeclared()` returns true when there are no sources (no root document yet) to avoid warning early. `bibliographyFiles()` resolves declared paths against the root document's directory (absolute paths kept), keeps those that exist on disk, and falls back to the Zotero `.bib` file if it exists, else is empty.
- **Kotlin:** `engine/latex/LaTeXBibliographyCheck.kt`, `adapters/BibSyncService.kt`
- **Tests:** `LaTeXBibliographyCheckTest`, `BibSyncServiceTest` (`testBibliographyFilesAreTheDeclaredOnesThatExist`, `testBibliographyFilesFallBackToTheZoteroBibAndAreEmptyWithoutOne`, `testIsBibliographyDeclaredIsUndeterminedWhenNoRootDocumentIsFound`, `testIsBibliographyDeclaredReflectsTheManuscriptSources`)
- **Strings:** n/a
- **VS Code:** Same in core; LaTeX include resolution comes from C3.
- **Acceptance:** A root document with `\addbibresource{refs.bib}` and a file `refs.bib` next to it: `bibliographyFiles()` returns it first. Without any declaration and an existing `references.bib`: returns that. Commented-out declarations are not special-cased by the Kotlin regexes (record this if the port differs).
- **Owner:** C7
- **Plan status:** Same

## Citation checking (ARS)

### REF-17 ARS settings and availability
- **Feature:** Citation checking (ARS) has three app-level settings: mode (`OFF`, `CLAUDE_CLI` default, `LOCAL_SCRIPTS`), **Claude Code executable path** (default `claude`) and **ARS checkout path** (default empty), in the collapsible settings group "Citation Checking (ARS)" with the license notice (CC-BY-NC-4.0, internal noncommercial use only). `isConfigured()`: `OFF` false, `CLAUDE_CLI` true when the executable path is non-blank, `LOCAL_SCRIPTS` true when the checkout path is non-blank. The path in this setting is independent of the Claude CLI path used by the agents.
- **Kotlin:** `adapters/ArsAdapter.kt`, `settings/AcadusSettings.kt`, `settings/AcadusConfigurable.kt`
- **Tests:** `ArsAdapterTest` (`testOffModeIsAFailure`)
- **Strings:** `settings.arsMode`, `settings.arsMode.off`, `settings.arsMode.claudeCli`, `settings.arsMode.localScripts`, `settings.arsExecutablePath`, `settings.arsCheckoutPath`, `settings.arsLicenseNotice`
- **VS Code:** Three user (application scope) settings, see `settings.md`; mode as an enum with the three values.
- **Acceptance:** Defaults on a clean profile: mode `CLAUDE_CLI`, path `claude`, checkout empty. Set mode `OFF`: Check Citations is disabled (REF-31).
- **Owner:** E1
- **Plan status:** Same

### REF-18 ARS check through Claude Code
- **Feature:** In `CLAUDE_CLI` mode the check runs as an agent job: role `citation-check`, kind agentic, prompt "/ars-citation-check\n\nCheck citations against the bibliography at <bibPath>. Reply with only a single JSON object matching {\"version\":1,\"checked\":<int>,\"unresolved\":[{\"key\":\"...\",\"reason\":\"...\"}],\"warnings\":[...]}.", workspace the project directory, read-only permission profile, output validated against a JSON schema requiring `checked` and `unresolved` (each unresolved item needs `key`, `reason` optional, `warnings` optional), timeout 120 000 ms, needs the Claude Code skills capability, executable from the ARS setting. Status mapping to failures: cancelled "The citation check was cancelled."; timed out "ARS did not answer within 120 seconds."; invalid output "ARS replied without the expected JSON report:\n<first 500 chars of reply>"; failed "ARS check failed: <error>"; any thrown exception "ARS check failed: <message>". On success the reply text is parsed by REF-20; unparseable gives the same "replied without the expected JSON report" failure. The progress text is "Checking citations via ARS...".
- **Kotlin:** `adapters/ArsAdapter.kt`, `agents/AgentService.kt`, `agents/AgentJob.kt`
- **Tests:** `ArsAdapterTest` (`testCliThatCannotStartIsAFailure`), `MigratedCallersTest`
- **Strings:** inline literals (quoted above)
- **VS Code:** Same job through the core agent layer (C4 provides `AgentService`), with the progress text shown in `withProgress` and cancellation wired to the token. The job record `.acadus/agent-jobs/<id>.json` is written by the agent layer.
- **Acceptance:** With a fake agent engine returning `{"version":1,"checked":3,"unresolved":[{"key":"foo","reason":"not found"}]}`: result checked 3, one unresolved. Fake returning prose: failure with the first 500 characters. Executable path pointing nowhere: a failure report, never "0 unresolved".
- **Owner:** C7
- **Plan status:** Same

### REF-19 ARS check through local scripts
- **Feature:** In `LOCAL_SCRIPTS` mode the adapter runs `python3 <checkout>/scripts/verify_passport.py --json <bib>` in the project directory with the login-shell environment and a 120 second timeout. If stdout parses as the JSON report (REF-20) that is the result. Otherwise it runs `python3 <script> <bib>` again: cancelled gives "The citation check was cancelled.", timeout "The ARS script did not finish within 120 seconds.", non-zero exit "The ARS script exited with code <n>:\n<stderr, or stdout if stderr blank, first 500 chars>", else the line-based legacy parse. Progress text "Checking citations via ARS scripts...". A thrown exception gives "ARS check failed: <message>".
- **Kotlin:** `adapters/ArsAdapter.kt`
- **Tests:** none
- **Strings:** inline literals (quoted above)
- **VS Code:** Same through `ProcessRunner`.
- **Acceptance:** Point the checkout at a folder with a script that prints the JSON report: result comes from the first call (one process start). A script printing lines `UNRESOLVED foo` and `ok bar` with no JSON: checked 2, unresolved one entry `UNRESOLVED foo`. Script exiting 1: the exit-code failure text.
- **Owner:** C7
- **Plan status:** Same
- **Note for PORT_NOTES:** if the first (`--json`) run is cancelled, its cancellation is not checked and the second run starts anyway.

### REF-20 ARS report parsing and the citation report model
- **Feature:** JSON report shape `{version (default 1), checked (default 0), unresolved: [{key, reason (default "not found")}], warnings: [string]}`, unknown fields ignored. Parsing takes the text from the first `{` to the last `}` (tolerating a code fence or prose around it) and returns null when no braces or decoding fails. The report holds `checked`, `unresolved` (keys), `unresolvedDetails` (key and reason), `warnings`, `raw` (the extracted JSON, or output for the legacy path) and `failure`. The legacy parser counts every non-blank stdout line as `checked`, lists lines containing `UNRESOLVED` or `NOT FOUND` (case-insensitive, trimmed) as unresolved, and sets `raw` to stdout, plus `\n---\n<stderr>` when stderr is non-blank. `CitationReport.failed(reason)` sets `failure`, `checked=0`.
- **Kotlin:** `adapters/ArsAdapter.kt`, `model/GroundingProblem.kt`
- **Tests:** `ArsAdapterTest`, `CheckCitationsActionTest`
- **Strings:** n/a
- **VS Code:** Same parser in core; the `CitationReport` shape is also the `acadus_check_citations` result (see `agents.md`).
- **Acceptance:** Feed a reply wrapped in a ```json fence with a sentence before it: parsed. Feed `{"checked":"x"}`: null, so the CLI path reports "replied without the expected JSON report".
- **Owner:** C7
- **Plan status:** Same

### REF-21 Which bibliography is checked
- **Feature:** `checkProjectCitations` first requires `isConfigured()` ("ARS is not configured" failure), then takes the first file from `bibliographyFiles()` (REF-16) and fails with "No bibliography found. Declare the .bib file with \\bibliography{} or \\addbibresource{} in the root document." when there is none, before any process starts. `ClaimGroundingService.checkCitations` delegates to it. With no project base path the modes fail with "No project path".
- **Kotlin:** `adapters/ArsAdapter.kt`, `engine/ClaimGroundingService.kt`
- **Tests:** `ArsAdapterTest` (`testMissingBibliographyIsAFailureBeforeArsRuns`)
- **Strings:** inline literals (quoted above)
- **VS Code:** Same in core.
- **Acceptance:** In a project whose root document declares no bibliography and has no `references.bib`, Check Citations shows a warning containing "No bibliography found" and starts no process.
- **Owner:** C7
- **Plan status:** Same

### REF-22 Citation report text
- **Feature:** `CheckCitationsAction.summarize(report)` builds the dialog text. Failure: "The citation check did not complete.\n\n<failure>". No citations checked and none unresolved: "ARS finished without checking any citations. Check that the manuscript cites entries from its bibliography." plus warnings. Nothing unresolved: "All <n> citations resolved successfully." plus warnings. Otherwise "Checked <n> citations.\nUnresolved (<k>):\n  - <key>: <reason>" per entry (`  - <key>` when only keys are known). Warnings are appended as "\n\nWarnings:\n  ! <warning>" lines. Failure or zero checked uses a warning dialog, otherwise an info dialog, both titled "Check Citations (ARS)".
- **Kotlin:** `actions/CheckCitationsAction.kt`
- **Tests:** `CheckCitationsActionTest`
- **Strings:** `action.checkCitations`; inline literals (quoted above)
- **VS Code:** `summarize` ported as a pure function with the same strings. The extension shows it in a modal `showWarningMessage`/`showInformationMessage`, or (Proposed) a read-only output document when the unresolved list is long.
- **Acceptance:** Run the three `CheckCitationsActionTest` cases in vitest with identical expected substrings. With 2 unresolved keys the message lists both with reasons.
- **Owner:** C7
- **Plan status:** Same

### REF-23 Claude marketplace registration for ARS
- **Feature:** Initializing a project registers the ARS plugin's marketplace in `.claude/settings.json`, so `/ars-citation-check` works with only `claude` on PATH. The details belong to the scaffolder (`setup.md`); this item only records that Check Citations depends on it.
- **Kotlin:** `engine/ProjectScaffolder.kt`
- **Tests:** `ProjectScaffolderTest`
- **Strings:** n/a
- **VS Code:** Same bundled file content, written by Initialize.
- **Acceptance:** After Initialize Research Project, `.claude/settings.json` contains the ARS marketplace entry identical to a PyCharm-initialized project.
- **Owner:** C7
- **Plan status:** Same

## Zotero view and commands (extension)

### REF-24 Zotero view layout and states
- **Feature:** One view with: library picker (combo, starts with My Library), search field (placeholder "Search title, author, year"), header buttons (REF-27), collection tree on the left (libraries as roots, expanded, collections below; group libraries use a user icon, collections a folder icon), the item list on the right with a header (shows "Items", the collection name with "(N items)" and ", first 500 shown" when truncated, "Searching <library>...", or "<n> results for “<query>” in <library>"), and a "In <bib file name> (N)" list below, followed by ", K conflicts" when there are any, and a status line. Empty texts: tree "Loading libraries…", "No libraries" or "Zotero isn't reachable"; items "Loading…", "This collection has no items", "Nothing matches “<query>”", or the fetch error; with nothing selected "Pick a collection on the left" and "or search the library above."; tracked list "No references added yet" and "Add papers from a collection or a search above." Library and collection loading, item fetches and searches run off the UI thread, show a busy indicator and drop results that are stale when the selection or query changed meanwhile. Singular and plural forms: "1 item", "2 items", "1 reference", "1 result", "1 conflict".
- **Kotlin:** `ui/ZoteroReferencesPanel.kt`
- **Tests:** none
- **Strings:** inline literals in `ZoteroReferencesPanel.kt` (quoted above); `toolWindow.*` keys for the tab title
- **VS Code:** Webview view "Zotero" in the Acadus sidebar (plan: "Zotero view (webview)"), built on the shared UI kit; keyboard accessible tree and list; theme colours. Tab help button is covered by REF-27.
- **Acceptance:** With a stub Zotero: open the view, see libraries and collections; pick a collection and see its items with authors, year, DOI; switch quickly between two collections: the list always shows the last one selected.
- **Owner:** E4
- **Plan status:** Same

### REF-25 Search behaviour
- **Feature:** Pressing Enter in the search field with a non-blank query searches the library chosen in the picker (REF-06) and replaces the item list. Clearing the field returns to the selected collection (or the placeholder). Selecting a collection clears the field and the query. Changing the library while a query is active re-runs the search. Add All in Collection is disabled while a query is active.
- **Kotlin:** `ui/ZoteroReferencesPanel.kt`
- **Tests:** none
- **Strings:** see REF-24
- **VS Code:** Same in the webview.
- **Acceptance:** Type "bert" + Enter: header reads "N results for “bert” in My Library". Clear the box: the collection's items return. Switch library with a query active: the header reads "Searching <library>…" and then results of the new library.
- **Owner:** E4
- **Plan status:** Same

### REF-26 Item rows, selection, context menu
- **Feature:** Each item row shows a type icon (book and bookSection: library icon; webpage and blogPost: web; computerProgram and dataset: data; others: document), the title in bold ("Untitled" if blank), and a second line of creator summary, the first four characters of the date, and `doi:<DOI>` joined by `, ` (the item type when all are blank). A check icon with tooltip "In the bibliography" marks items whose Zotero key is tracked. Multi-select is supported. Double-click opens the item in Zotero. The context menu offers "Add to Bibliography" (or "Add N to Bibliography" for several; only untracked items) , "Open in Zotero" (first selected), and "Open DOI" (opens `https://doi.org/<doi>`, only when the first selected item has a DOI). Row tooltip is the title.
- **Kotlin:** `ui/ZoteroReferencesPanel.kt`
- **Tests:** none
- **Strings:** inline literals (quoted above)
- **VS Code:** Webview list with the same content and menu entries.
- **Acceptance:** Select three items, two already tracked: the menu shows "Add to Bibliography" for the one untracked item. An item without DOI has no "Open DOI". Double-click opens the Zotero app at the item.
- **Owner:** E4
- **Plan status:** Same

### REF-27 Header buttons
- **Feature:** Buttons in order: **Add to Bibliography** (shows text; enabled when the selection has an untracked item; adds the selected untracked items), **Add All in Collection** (enabled when a collection is shown, no query is active, and some item is untracked; asks "Add N references from “<collection>” (<library>) to the bibliography?" with Yes/No, title "Zotero"; adds all untracked items), **Open in Zotero** (enabled with a selected item), **Refresh** (reloads libraries, collections and the tracked list), **Help** (opens the Zotero docs page). Adding shows "Adding N references…" in the status line first.
- **Kotlin:** `ui/ZoteroReferencesPanel.kt`, `settings/AcadusWebHelpProvider.kt`
- **Tests:** none
- **Strings:** inline literals (quoted above)
- **VS Code:** Webview toolbar buttons or view title commands (Proposed ids `acadus.zotero.addSelected`, `acadus.zotero.addAll`, `acadus.zotero.refresh`); confirmation as a modal message. Help opens the Zotero docs page.
- **Acceptance:** With 5 untracked items in a collection, Add All shows the confirmation naming 5 references and the collection; accept: the `.bib` gains 5 entries in one write; the sidecar lists them.
- **Owner:** E4
- **Plan status:** Same

### REF-28 Result reporting after adding
- **Feature:** After adding, the status line reads the single outcome message when one item was added, "N references added." when all of several succeeded, or "A added, F not added." otherwise; when more than one item was involved and some failed, a warning dialog titled "Zotero" lists each failure message on its own line. If at least one was added and the manuscript does not declare the bibliography (REF-16, checked on a background thread), " The manuscript has no \\bibliography{} or \\addbibresource{} for it yet." is appended. The tracked list reloads afterwards.
- **Kotlin:** `ui/ZoteroReferencesPanel.kt`, `adapters/BibSyncService.kt`
- **Tests:** none
- **Strings:** inline literals (quoted above)
- **VS Code:** Status text in the view; failures in a modal warning.
- **Acceptance:** Add three items where one has a key collision: status "2 added, 1 not added." and a warning listing the collision message. Add into a project without `\bibliography`: the sentence about the missing declaration appears.
- **Owner:** E4
- **Plan status:** Same

### REF-29 Unreachable Zotero state
- **Feature:** When the connection test fails the item list shows "Zotero isn't reachable", "Start the Zotero app and turn on Settings > Advanced > Allow other applications", and two links, **Retry** (reload libraries) and **Connection settings** (open the Zotero settings); the tree shows "Zotero isn't reachable"; the status line shows the test's detail text.
- **Kotlin:** `ui/ZoteroReferencesPanel.kt`
- **Tests:** none
- **Strings:** inline literals (quoted above)
- **VS Code:** Empty-state in the webview with Retry and "Connection settings" opening the VS Code settings filtered to `acadus.zotero`.
- **Acceptance:** Quit Zotero, open the view: both links are shown; start Zotero and press Retry: the libraries appear.
- **Owner:** E4
- **Plan status:** Same

### REF-30 Tracked references list and Remove
- **Feature:** Lists tracked references sorted by cite key, each with an icon (OK, warning for modified, error for deleted), the cite key in bold, the entry's `title` field (braces dropped, whitespace collapsed; regex on the last synced text), a red "edited outside Acadus" or "deleted from the .bib file" marker, and the library name in small grey for group libraries. The header reads "In <name of the first declared .bib file, else 'the .bib file'> (N)". Toolbar: **Remove from Bibliography** (enabled with a selection, runs REF-13) and **Resolve N…** (visible only when conflicts exist, text "Resolve <count>…", tooltip "Review entries that changed outside Acadus", opens REF-31).
- **Kotlin:** `ui/ZoteroReferencesPanel.kt`
- **Tests:** none
- **Strings:** inline literals (quoted above)
- **VS Code:** Same list in the webview.
- **Acceptance:** With one modified and one deleted tracked entry: two marked rows and a "Resolve 2…" button; the header ends with ", 2 conflicts".
- **Owner:** E4
- **Plan status:** Same

### REF-31 Resolve conflicts review
- **Feature:** Resolve opens the shared partial-accept review (REF-15 backend) with one candidate per conflict, labelled "<citeKey> (modified)" or "<citeKey> (deleted)", current text editable and the text Acadus expects as the reference. Results map back by the label before " (": for a deleted entry, checking it restores it, leaving it unchecked stops tracking it; for a modified entry the edited current text is kept and becomes the new fingerprint (take Acadus's version by transferring hunks). On confirm, resolutions apply on a background thread, the status line reads "N conflicts resolved." and the list reloads. Cancel (Discard) changes nothing. Dialog title "Acadus: Review Changes", OK "Apply Selected Changes", Cancel "Discard".
- **Kotlin:** `ui/ZoteroReferencesPanel.kt`, `ui/PartialAcceptDiffDialog.kt`, `ui/PartialAcceptDiffPanel.kt`, `ui/DiffCandidate.kt`
- **Tests:** `BibSyncServiceTest` (backend only)
- **Strings:** inline literals (quoted above)
- **VS Code:** The shared review editor (E5, also used by rewrites, Overleaf and template migration; see `rewrites.md` RWR for the semantics of `results()`).
- **Acceptance:** Modify one entry and delete another, press Resolve 2…, keep the edit for the first and check the second, apply: status "2 conflicts resolved.", `.bib` has both entries, no conflicts remain.
- **Owner:** E5
- **Plan status:** Same

### REF-32 Zotero Library command
- **Feature:** **Tools > Acadus > Zotero Library…** (action `Acadus.SearchZoteroLibrary`) opens the same view in a non-modal dialog titled "Zotero Library" (640 by 560, one "Close" button). It is always enabled with a project.
- **Actions:** Acadus.SearchZoteroLibrary
- **Kotlin:** `actions/SearchZoteroLibraryAction.kt`, `ui/ZoteroSearchDialog.kt`
- **Tests:** none
- **Strings:** `action.searchZoteroLibrary`
- **VS Code:** Command `acadus.searchZoteroLibrary` titled "Acadus: Zotero Library…" that reveals the Zotero view and focuses its search field (plan also lists "a search quick pick"; Proposed: a quick pick that searches the personal library and adds the picked items, as a shortcut).
- **Acceptance:** Run the command from the palette: the Zotero view is shown with the cursor in the search field.
- **Owner:** E1
- **Plan status:** Same

### REF-33 Check Citations command and entry points
- **Feature:** **Check Citations (ARS)** (`Acadus.CheckCitations`, icon: checked) is enabled when a project is open and ARS is configured (REF-17). It runs as a cancellable background task titled "Check Citations (ARS)" and then shows the REF-22 dialog. When invoked while not configured it shows an info dialog with the license notice. Entry points: Tools > Acadus, the manuscript root folder's Acadus submenu, the tool window gear menu and toolbar, and the Overview "References" line (link "Check citations"). The Overview line also has "Zotero library…" (REF-32) and the text "Add references from your Zotero libraries to the .bib file, and check that every citation resolves."
- **Actions:** Acadus.CheckCitations
- **Kotlin:** `actions/CheckCitationsAction.kt`, `actions/ManuscriptFolderActionGroup.kt`, `ui/OverviewPanel.kt`, `ui/AcadusToolWindowFactory.kt`
- **Tests:** `CheckCitationsActionTest`
- **Strings:** `action.checkCitations`, `settings.arsLicenseNotice`
- **VS Code:** Command `acadus.checkCitations` ("Acadus: Check Citations (ARS)"), `withProgress` notification with Cancel, also on the Overview view, the explorer context menu of the manuscript root folder, and the view title menu.
- **Acceptance:** With a fake ARS engine returning 2 unresolved keys: a progress notification, then a modal listing both keys with reasons. With mode OFF the palette entry is disabled or reports the notice.
- **Owner:** E1
- **Plan status:** Same

### REF-34 Overview references line
- **Feature:** The Overview shows a "References" block with the description above, the links "Zotero library…" and "Check citations", and "Learn more" (Zotero docs topic).
- **Kotlin:** `ui/OverviewPanel.kt`
- **Tests:** none
- **Strings:** inline literals
- **VS Code:** Same block in the Overview webview.
- **Acceptance:** The block is present with both links, and each link runs its command.
- **Owner:** E4
- **Plan status:** Same

### REF-35 Agent tools for references
- **Feature:** `acadus_zotero_list_libraries`, `acadus_zotero_search`, `acadus_zotero_list_collections`, `acadus_zotero_collection_items`, `acadus_bib_add_references`, `acadus_bib_remove_reference`, `acadus_bib_status`, `acadus_bib_resolve_conflicts`, `acadus_check_citations` mirror the behaviour above.
- **Kotlin:** `mcp/ReferencesToolset.kt`
- **Tests:** `AcadusMcpOpsTest`, `AcadusMcpToolRegistrationTest`
- **Strings:** see `mcp-tools.json`
- **VS Code:** Specified in `agents.md` and `mcp-tools.json`; the ops call the same core services as REF-02 to REF-22.
- **Acceptance:** `agents.md` acceptance for the references toolset; the same fixtures give the same results as the UI items here.
- **Owner:** E7
- **Plan status:** Same

## Unclear behaviour

- `ui/ZoteroReferencesPanel.kt` `reloadLibraries`: a malformed JSON body in the collections response throws out of `ZoteroAdapter.fetchCollections` (the parse is outside the try) and would abort the pooled task silently; whether the tree then stays on "Loading libraries…" was not tested. Port should catch and show an error.
- `adapters/BibSyncService.kt` `addReference` does not guard against two Acadus instances (PyCharm and VS Code) writing the same `.bib` and sidecar at once; no lock exists in the Kotlin code.
- `ui/ZoteroReferencesPanel.kt`: the Zotero tab is created once per tool window and loads on construction, so the Kotlin code never reloads on its own when `zoteroLocalApiBaseUrl` changes; the user must press Refresh. Whether VS Code should react to the setting change was not decided.
- Zotero Web API, cite-key completion, duplicate detection and PDF deep links are documented as not implemented ("Not there yet" in `docs/references.md`) and are out of scope for parity.
