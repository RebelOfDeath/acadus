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

### A failed commit of leftover work is not reported

- Kind: kotlin-looks-wrong
- Area: IMP-12
- Kotlin: `implementation/ImplementationService.kt` (`finalize`, the `leftovers` variable and the empty `if (!leftovers) { }`)
- TypeScript: `packages/core/src/implementation/implementationService.ts` (`finalize`)
- What differs or looks wrong: Before the checks, Acadus stages and commits what the agent left uncommitted. When that fails, the Kotlin code stores `false` in `leftovers`, and the `if (!leftovers)` block that follows has an empty body, so nobody is told. The checks then run on what is committed, and the record names the head commit as it is.
- What was done: Ported as it is: the failure does not change the record or the outcome. The port writes a warning to the log (`Logger.warn`) so the reason can be found. It does not add a warning to the outcome, since that would change what agents and the UI see.
- Workstream: C8

### The smoke run's record lookup matches by name prefix

- Kind: kotlin-looks-wrong
- Area: IMP-14
- Kotlin: `implementation/SmokeRunner.kt` (`builtIn`, the `.acadus/runs` listing with `f.name.startsWith(producer.id)`)
- TypeScript: `packages/core/src/implementation/smokeRunner.ts` (`newestRunRecord`)
- What differs or looks wrong: After a built-in smoke run the message names the newest `.acadus/runs/<producer>*.json` written since the start. A producer `probe` also matches the records of `probe2` and `probe-fast`.
- What was done: Ported as it is. The run id only appears in the check's message, so a wrong name does not lose data.
- Workstream: C8

### A failing git command names its first argument

- Kind: kotlin-looks-wrong
- Area: IMP-09
- Kotlin: `implementation/GitWork.kt` (`must`)
- TypeScript: `packages/core/src/implementation/gitWork.ts` (`must`)
- What differs or looks wrong: The failure text is `git <first argument> failed: <stderr or stdout>`. Commits run as `git -c user.useConfigOnly=false commit ...`, so a failed commit reads "git -c failed: ...".
- What was done: Ported as it is, so messages match what PyCharm users see. Every other command names its subcommand.
- Workstream: C8

### Git that cannot start is a failure with a message

- Kind: difference
- Area: IMP-09
- Kotlin: `implementation/GitWork.kt` (`run`)
- TypeScript: `packages/core/src/implementation/gitWork.ts` (`run`)
- What differs or looks wrong: Kotlin starts git with `ProcessBuilder`, which throws an `IOException` when git is missing. The process runner of the port reports a program that cannot start as a result.
- What was done: `GitWork.run` throws a `GitFailure` with the text `git <args> could not start: <reason>`. The tool layer reports it as an error with that text.
- Workstream: C8

### Plan text keeps timestamps and parameter values as written

- Kind: difference
- Area: IMP-02, DSK-19
- Kotlin: `implementation/Plans.kt` (`parse`, `stamp`, `parseSmoke`)
- TypeScript: `packages/core/src/implementation/plans.ts` (`scalarText`, `parsePlan`)
- What differs or looks wrong: SnakeYAML reads an unquoted timestamp as a `Date`, and Kotlin prints it back as a UTC instant, so `2026-10-31T11:00:00+02:00` becomes `2026-10-31T09:00:00Z` and a date without time gets a time. It reads `5.0`, `0x10` and `True` in a parameter as a number or boolean and prints the converted value. The `yaml` package reads YAML 1.2, which has no timestamps and no `yes` and `no` booleans.
- What was done: The port returns the text of a plain scalar as it stands in the file (`2026-10-31T11:00:00+02:00`, `5.0`, `0x10`, `True`). The parity checklist asks for exactly this for timestamps. Plans written by Acadus use UTC instants with a `Z`, which both read the same way.
- Workstream: C8

### The implementation record reader accepts what acadus-exp's schema allows

- Kind: difference
- Area: IMP-25
- Kotlin: `implementation/ImplementationRecord.kt` (`read`)
- TypeScript: `packages/core/src/implementation/record.ts` (`decodeRecord`)
- What differs or looks wrong: Kotlin's decoder refuses a record that lacks `agent.model`, `head_commit`, `ended_at` or a check's `message`, although the JSON Schema allows `model` and `message` to be missing.
- What was done: The port reads a missing value of those four fields as null. Unknown keys are ignored as in Kotlin. The writer is unchanged: every key is written, in class order, with null for no value.
- Workstream: C8

### Plans, records and summaries are written atomically

- Kind: difference
- Area: IMP-02, IMP-25, DSK-14
- Kotlin: `implementation/PlanService.kt` (`write`), `implementation/ImplementationRecord.kt` (`write`), `implementation/ImplementationService.kt` (`saveSummary`)
- TypeScript: `packages/core/src/implementation/planService.ts`, `record.ts`, `implementationService.ts`
- What differs or looks wrong: The plugin writes a plan and a summary in place with `writeText`, and a record through `<id>.json.tmp` and a move. Contract rule 7 requires files under `.acadus/` that other tools read to go through `FileSystem.writeFileAtomic`.
- What was done: All three use `writeFileAtomic`, so the temporary name is `.<name>.<random>.tmp` and a reader never sees a partial file. The bytes are the same as the plugin's.
- Workstream: C8

### The MCP server of an implement job is named acadus-ide

- Kind: difference
- Area: AGT-17, IMP-11
- Kotlin: `implementation/ImplementationService.kt` (`mcpServers`, `IdeMcp`)
- TypeScript: `packages/core/src/implementation/implementationService.ts` (`mcpServers`)
- What differs or looks wrong: The plugin reads the IDE's MCP server URL by reflection and passes an HTTP server named `acadus-ide` without credentials. The extension's own server needs a token, and `McpEndpoint.serverConfig()` names its entry `acadus`.
- What was done: The job gets `McpEndpoint.serverConfig()` with the name changed to `acadus-ide` (the name AGT-17 and the job records use), and `McpEndpoint.environment()` as `AgentJob.env`. The token reaches the engine through that environment and never through argv or a config file. Nothing is denied for this server, as in Kotlin.
- Workstream: C8

### The language count does not follow links to folders

- Kind: difference
- Area: IMP-04
- Kotlin: `implementation/PlanService.kt` (`languages`)
- TypeScript: `packages/core/src/implementation/planService.ts` (`languages`)
- What differs or looks wrong: `File.walkTopDown` follows a symbolic link to a folder, so a link that points to a parent folder walks until the 20,000 file limit and counts the same files again.
- What was done: The port counts files behind links to files and does not enter links to folders. The walk also stops at 20,000 files seen, as the Kotlin counter does, instead of continuing to list the rest.
- Workstream: C8

### Messages name the VS Code settings

- Kind: difference
- Area: IMP-08, IMP-14
- Kotlin: `implementation/ImplementationService.kt` (`prepare`), `implementation/SmokeRunner.kt`
- TypeScript: `packages/core/src/implementation/implementationService.ts`, `smokeRunner.ts`
- What differs or looks wrong: The Kotlin texts say "Choose a folder outside it in Settings > Tools > Acadus." and "Select acadus-exp as the runner in Settings > Tools > Acadus."
- What was done: The port says "in the Acadus settings (acadus.implementation.worktreeRoot)" and "in the Acadus settings (acadus.runner.kind)". The rest of each text is unchanged.
- Workstream: C8

### The feedback drafts follow the code, not the documentation

- Kind: kotlin-looks-wrong
- Area: IMP-16, IMP-12
- Kotlin: `implementation/Feedback.kt` (`draft`), `docs/implementation.md`
- TypeScript: `packages/core/src/implementation/feedback.ts` (`draftProposals`)
- What differs or looks wrong: `docs/implementation.md` says every changed assumption becomes an `ideation-suggest` of type `assumption`. The code does that only when the agent gave no revised statement; with one, the assumptions go into the edit's rationale. The page also says leftover work is committed "in a commit named after the implementation", and the code names it "Commit the remaining changes of implementation <id>".
- What was done: Ported the code, which the Kotlin tests pin. The plugin's documentation needs the fix.
- Workstream: C8

### A relative worktree folder is read from the project folder

- Kind: difference
- Area: IMP-08, SET-08
- Kotlin: `implementation/ImplementationService.kt` (`worktreeRoot`)
- TypeScript: `packages/core/src/implementation/implementationService.ts` (`worktreeRoot`)
- What differs or looks wrong: The plugin uses a configured folder with `File(configured)`, so a relative path means the working directory of the IDE process, which nobody controls.
- What was done: A relative `acadus.implementation.worktreeRoot` is resolved against the project folder. `wt` therefore lies inside the project and is refused with the "inside the project" text, and `../worktrees` lies beside it.
- Workstream: C8
