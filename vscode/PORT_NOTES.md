# Port notes

One entry for each deliberate difference from the Kotlin plugin, and for each place where the Kotlin behaviour looks wrong and was ported as it is. Newest entries go at the end.

## Entry format

```markdown
### <short title>

- Kind: difference | kotlin-looks-wrong
- Area: <feature or checklist ID, for example MAN-07>
- Kotlin: <path under acadus-plugin/src/main/kotlin/com/jetbrains/acadus/>:<line>
- TypeScript: <path in this repository>
- What differs or looks wrong: <plain description>
- What was done: <what the port does, and why>
- Workstream: <ID, for example C2>
```

Use `kind: difference` when VS Code forces a change. Use `kotlin-looks-wrong` when the Kotlin behaviour is ported unchanged. Leave "Kotlin" out only for features that exist only in VS Code.

## Entries

### Settings layer through VS Code scopes

- Kind: difference
- Area: SET-03, SET-04
- Kotlin: `settings/AcadusProjectSettings.kt` (`ensureSeeded`), `settings/RunnerSettings.kt` (`AcadusRunnerSettings.runner`, `executablePath`)
- TypeScript: `packages/core/src/contracts/settingsRegistry.ts`, `packages/core/src/contracts/resolveSettings.ts`
- What differs or looks wrong: The plugin keeps application settings and project settings, and copies four application values into a project on first access. A blank project runner or executable falls back to the application value at read time.
- What was done: One registry of `acadus.*` settings. VS Code's own layering (folder over workspace over user over default) replaces both the seeding and the fallback, so a user-level value is the default of every workspace until the workspace sets its own. Executable paths use scope `machine-overridable` and are restricted in untrusted workspaces (decision L7). Settings are never read from `.idea/`.
- Workstream: F3

### Agent jobs carry an environment and MCP server headers

- Kind: difference
- Area: AGT-22, MCP host spike
- Kotlin: `agents/AgentJob.kt` (`AgentJob`, `McpServerConfig.Http`)
- TypeScript: `packages/core/src/model/agents.ts`
- What differs or looks wrong: The Kotlin job has no environment map, and the HTTP MCP server entry has only a name and a URL, so neither can carry a token.
- What was done: `AgentJob.env` (variables for the engine's child process) and `McpServerConfig.Http.headers` (values may refer to `${NAME}`) were added, so the extension's own MCP server can authenticate without putting a token into a command line or a config file.
- Workstream: F3

### Figure comment lookup keeps its binding (FIXED)

- Kind: kotlin-looks-wrong
- Area: MAN-02
- Kotlin: `engine/latex/LaTeXBindingParser.kt`:100 (`parseFigureCommentBindings`)
- TypeScript: `packages/core/src/latex/LaTeXBindingParser.ts` (`parseFigureCommentBindings`)
- What differs or looks wrong: After `% acadus:figure id=X` the Kotlin code searches the rest of the file for an `\includegraphics{...}` without options, and only when none exists anywhere later does it look for `\includegraphics[...]{...}`. A comment followed by an include with options therefore lost its binding, silently, whenever an option-less include appeared later in the same file.
- What was done: FIXED. The nearer of the two forms after the comment is the one that is checked. The other rules (only whitespace between the comment and the command, no binding without an include) are unchanged. A test covers the case (`FIXED: a comment before an include with options keeps its binding ...`).
- Workstream: C3

### Backslash in a generated value is written and read back correctly (FIXED)

- Kind: kotlin-looks-wrong
- Area: MAN-10, DSK-25
- Kotlin: `engine/latex/LaTeXValuePropagator.kt`:84 (`escapeForLaTeX`, `unescapeFromLaTeX`)
- TypeScript: `packages/core/src/latex/escaping.ts`
- What differs or looks wrong: The Kotlin escape turns `\` into `\textbackslash{}`, then escapes the braces of that replacement, so `a\b` is written as `a\textbackslash\{\}b`. LaTeX prints that as `a\{}b`, and `unescapeFromLaTeX` does not reverse it. The final replacement of `\textbackslash{}` by `\textbackslash ` never matches because the braces were escaped before it.
- What was done: FIXED. One pass over the characters writes a backslash as `\textbackslash ` (with the space the Kotlin step intended, which has no brace and so survives the values reader that stops at the first `}`). Values without a backslash come out byte for byte as before. The unescape works in one pass and also reads `\textbackslash{}` and the form the Kotlin plugin wrote, so values files from the plugin stay readable.
- Workstream: C3

### The values reader ends a value at the first closing brace

- Kind: kotlin-looks-wrong
- Area: MAN-06
- Kotlin: `engine/latex/LaTeXBindingParser.kt`:216 (`parseGeneratedValuesContent`)
- TypeScript: `packages/core/src/latex/generatedValues.ts`
- What differs or looks wrong: Both definition forms are read with `\{([^}]*)\}`, so a value that contains a brace ends at it. The escapes of `{`, `}` (`\{`, `\}`) and of `~` and `^` (`\textasciitilde{}`, `\textasciicircum{}`) contain braces, so such a value is read back cut short: `{a}` reads as `{a\`. Grounding then reports a mismatch against the artifact's real value.
- What was done: Ported as it is, to stay byte compatible with what the plugin reads and writes. The file itself compiles correctly because LaTeX reads the whole definition.
- Workstream: C3

### Paragraph boundaries accept CRLF and space-only blank lines

- Kind: difference
- Area: MAN-07, RWR-10
- Kotlin: `engine/latex/LaTeXBindingParser.kt`:141 (`paragraphAround`)
- TypeScript: `packages/core/src/latex/LaTeXBindingParser.ts` (`paragraphAround`)
- What differs or looks wrong: Kotlin recognises only an exact `\n\n` as the end of a paragraph, so a line that holds spaces or tabs, or a CRLF line break, does not end it and the "paragraph" runs to the next exact blank line or the end of the file.
- What was done: A blank line is a line break, then only spaces, tabs and carriage returns, then a line break. The rest is as in Kotlin (a blank line is the only boundary, leading whitespace of the paragraph is trimmed, the last paragraph ends at the end of the text). Manuscript text comes from `Documents`, which gives `\n` only, so the CRLF case matters for text read from other sources.
- Workstream: C3

### `.tex` file discovery without an IDE index

- Kind: difference
- Area: MAN-05, XC-35
- Kotlin: `engine/latex/TexFiles.kt`
- TypeScript: `packages/core/src/latex/TexFiles.ts`
- What differs or looks wrong: Kotlin walks the IDE's virtual file system (children in the index's order, folders excluded through IDE settings) and learns of structure changes from `BulkFileListener` events with a kind (create, delete, move, rename). VS Code's `filesChanged` event carries paths only.
- What was done: The walk is depth first with children sorted by name, and `TexFiles.setExclusion` takes the predicate the extension builds from `files.exclude` and `search.exclude`. An event path counts as a structure change when a `.tex` file appeared or went (compared with the last walk), or a folder appeared inside a walked folder or a walked folder went. Paths in hidden or skipped folders are ignored, and an event with more than 500 paths invalidates the list at once. Content changes never walk again. The first file with `\documentclass` or a magic comment wins in walk order, so the order can differ from the IDE's when file names differ in case.
- Workstream: C3
