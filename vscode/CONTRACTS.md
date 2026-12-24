# Contracts

The reference for everyone who writes code in `packages/core`. It explains the seams that replace what the Kotlin engine took from the IntelliJ platform, the shapes of the data, and the rules that follow from them. The code is in `packages/core/src/`; this page says what each part is for and when to use it.

The interfaces in `packages/core/src/contracts/` and the types in `packages/core/src/model/` are the public seams of `core`. Change them with care and see the end of this page.

## Layout

| Folder                     | What is in it                                                                                                                                                                                           |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/model/`               | Data shapes ported from the Kotlin `model/` package, plus the agent, implementation, plan and experiment shapes. Types and a few tiny pure helpers. No parsing.                                         |
| `src/schemas/`             | zod schemas for every file format on disk. They accept what the Kotlin plugin writes or accepts.                                                                                                        |
| `src/contracts/`           | The seam interfaces, the settings and state registries, the ports of shared services, and small runtime helpers that belong to a contract (cancellation tokens, `resolveSettings`, `resolveWorkspace`). |
| `packages/core/resources/` | Bundled resources copied from the plugin (see its README).                                                                                                                                              |
| `src/runtime/`             | Implementations that need nothing from Node or VS Code: the event bus, the workspace container, the MCP endpoint holder.                                                                                |
| `src/node/`                | Implementations on plain Node: process runner, file system, project tree, clock, environment, logger, file-backed documents.                                                                            |
| `src/testing/`             | Test doubles for every seam, `createTestWorkspace`, the temporary project helper, the fake CLI helper.                                                                                                  |

`@acadus/core` exports model, schemas, contracts, runtime and node from its main entry. Test code imports `@acadus/core/testing` (and `@acadus/core/testing/vitest` for the hook that cleans up temporary projects).

## The seams

Each row names what the seam replaces. Details are in the sections below.

| Seam                                                                   | File                                           | Replaces in Kotlin                                                                                                                                                                          |
| ---------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AcadusWorkspace`, `ServiceKey`, `ServiceRegistry`, `PlatformServices` | `contracts/workspace.ts`                       | `Project`, `project.service<T>()`, `@Service`, `Disposable`                                                                                                                                 |
| `Operation` (`Progress` and `CancellationToken`)                       | `contracts/progress.ts`, `cancellation.ts`     | `ProgressIndicator` (`text`, `text2`, `isCanceled`, `checkCanceled`)                                                                                                                        |
| `ProcessRunner`                                                        | `contracts/process.ts`                         | `GeneralCommandLine`, `CapturingProcessHandler`, `KillableProcessHandler`, `OSProcessUtil`, `PathEnvironmentVariableUtil`                                                                   |
| `FileSystem`, `ProjectTree`                                            | `contracts/fs.ts`                              | `VirtualFile`, `LocalFileSystem`, `VfsUtil`, `ProjectTree` and `FileNames` of `engine/runformat`                                                                                            |
| `Documents`                                                            | `contracts/documents.ts`                       | `FileDocumentManager`, `PsiDocumentManager`, `WriteCommandAction`, `ReadAction`                                                                                                             |
| `EventBus` and `AcadusEventMap`                                        | `contracts/events.ts`                          | `AcadusEvents.TOPIC`, `messageBus`, `BulkFileListener`, `GitRepository.GIT_REPO_CHANGE`                                                                                                     |
| `Prompts`                                                              | `contracts/prompts.ts`                         | `Messages`, `MessageDialogBuilder`, `DialogWrapper`, `NotificationGroupManager`, `Task.Backgroundable`, `PartialAcceptDiffDialog`, `RewriteApprovalDialog`                                  |
| `SecretStore` and `SecretKeys`                                         | `contracts/secrets.ts`                         | `PasswordSafe` (`OverleafCredentials`, `KbServerCredentials`, `AcadusConfig.storeApiKey`)                                                                                                   |
| `Settings`, `SETTINGS`                                                 | `contracts/settings.ts`, `settingsRegistry.ts` | `AcadusSettings`, `AcadusProjectSettings`, `AcadusRunnerDefaults`, `AcadusRunnerSettings`                                                                                                   |
| `StateStore`, `STATE`                                                  | `contracts/state.ts`                           | the flag fields of those classes and `AcadusWorkspaceSettings`                                                                                                                              |
| `Resources`                                                            | `contracts/resources.ts`                       | `getResourceAsStream` and the plugin's `src/main/resources` (templates, prompts, `.sty` files, skills, `reference.conf`, the manifest schema)                                               |
| `Logger`                                                               | `contracts/logger.ts`                          | `thisLogger()`, `logger<T>()`                                                                                                                                                               |
| `Clock`                                                                | `contracts/clock.ts`                           | `Instant.now()`, `Thread.sleep`, timers                                                                                                                                                     |
| `Environment`                                                          | `contracts/environment.ts`                     | `System.getenv`, `user.home`, `java.io.tmpdir`, `~/Library/Caches/Acadus`                                                                                                                   |
| `AgentService`, `AgentEngine`, `AgentEngineRegistry`                   | `contracts/agents.ts`                          | `AgentService`, `AgentEngine`, `AgentEngines`, the `agentEngine` extension point                                                                                                            |
| `McpEndpoint`                                                          | `contracts/mcp.ts`                             | the IDE's MCP server URL (read by reflection), `McpServerService`                                                                                                                           |
| `WorkspaceResolver`                                                    | `contracts/projects.ts`                        | the project the IDE's MCP server passes in the coroutine context (`McpBridge.kt`)                                                                                                           |
| `ToolError`                                                            | `contracts/errors.ts`                          | `AcadusToolException`                                                                                                                                                                       |
| Service ports                                                          | `contracts/services.ts`                        | public parts of `ProvenanceGraphService`, `StalenessDetector`, `FingerprintService`, `ExecutionService`, `ProducerRunner`, `PropagationService`, `AiRewriteService`, `ManifestWriteService` |

## Rules

1. **Services never show UI.** A service that needs an answer, a confirmation or a notice calls `Prompts` and acts on the result. Tests script the answers with `ScriptedPrompts`; the extension decides whether a quick pick, a modal or a webview answers. The Kotlin calls into `AcadusNotifications` and `MessageDialogBuilder` from `engine/`, `adapters/` and `mcp/` become `Prompts` calls.
2. **Long work takes an `Operation`.** A function that runs a process, hashes a tree, calls a model or waits takes `operation: Operation` as its last parameter, reports with `operation.progress.report({ message, detail })`, and checks `operation.token` between steps (`throwIfCancelled`) or passes the token to the process runner. Use `NO_OPERATION` when a caller has nothing to pass. Kotlin's `indicator.text` is `message`, `text2` is `detail`.
3. **No synchronous file system or process calls.** `FileSystem` has no sync methods. ESLint bans `*Sync` calls in `packages/extension/src`; core follows the same rule by convention. Never read a file in an event handler or provider without going through `FileSystem` or `Documents`.
4. **Read through `Documents` when the editor's text matters.** Anything that looks at the manuscript or at a file the user may be editing (bindings, values, rewrites) reads with `Documents.readText`, which includes unsaved changes, and writes with `Documents.applyEdits` or `replaceText`, which is one undo step. Files the user does not edit (`.acadus/` records, run logs) go through `FileSystem`.
5. **Line endings.** `Documents.readText` returns text with `\n` only, and offsets in `TextEdit` refer to that text. The host converts back when it writes a CRLF file . `FileSystem.readText` returns the bytes as they are, CRLF and BOM included. Code that hashes or compares file content uses `FileSystem`, so hashes match the Kotlin plugin byte for byte.
6. **Paths.** `FileSystem`, `Documents` and `ProcessSpec.cwd` take absolute native paths. Project-relative paths (in `ProjectTree`, `filesChanged` events, review files, anything stored in a record) use `/` on every platform. Use `workspace.resolve(...)` and `workspace.relativeOf(...)` to convert.
7. **Writes of shared files are atomic.** Files under `.acadus/` that other tools or the other IDE read go through `FileSystem.writeFileAtomic`. A reader sees the old or the new content, and a failure leaves neither a partial file nor a temporary file. Temporary files are named `.<name>.<random>.tmp`.
8. **Errors.** A process that cannot start, exits non-zero, times out or is cancelled is a `ProcessResult`, not an exception. An agent job that fails is an `AgentResult`. A tool-level failure with a message for the user or the agent is a `ToolError`. File system errors reject with Node error codes (`ENOENT`, `EACCES`).
9. **Secrets** go through `SecretStore` and, to a child process, through `ProcessSpec.env` or `AgentJob.env`. They never appear in argv, a setting, a log line, a job record or an error message.
10. **Events.** Emit events on `workspace.platform.events`. Delivery is synchronous in subscription order, and a throwing listener is logged and skipped. Listeners must not block. Handlers see their own writes (a write under `.acadus/` raises `filesChanged`), so they must be idempotent.
11. **Settings come from VS Code only.** Never read `.idea/`. Read effective values through `Settings.get`, and apply the plugin's blank-input fallbacks with `resolveSettings`.
12. **Time and timers go through `Clock`** wherever a test needs to move them (polling with back-off, auto-pull, debounce).
13. **No `vscode` import in `packages/core`.** A lint rule and a guard test fail the build.

## Workspace and services

`AcadusWorkspace` is one workspace folder: `root`, `name`, `platform` (all the seams), `get(key)`, `tryGet(key)`, `resolve(...)`, `relativeOf(...)`, `dispose()`.

A service is declared next to its interface with a key, and registered by a function that takes a `ServiceRegistry`:

```ts
// engine/graph/ProvenanceGraphService.ts (interface and key only; no implementation import)
export const ProvenanceGraphServiceKey =
  serviceKey<ProvenanceGraphService>('acadus.provenanceGraph');

// engine/graph/register.ts
export const registerGraphServices: ServiceRegistration = (registry) =>
  registry.register(ProvenanceGraphServiceKey, (ws) => new ProvenanceGraphServiceImpl(ws));
```

A service that needs another calls `workspace.get(OtherKey)`. It imports the other service's key and interface, never its implementation, which keeps the import graph acyclic. Factories run on first `get`, once, and must not start work. A cycle between constructors throws an error that names the chain. On `dispose`, services with a `dispose()` method are disposed in reverse order of construction.

The extension builds one workspace per folder with `createWorkspace({ root, platform, registrations })`. Tests use `createTestWorkspace` (below).

### Service ports

`contracts/services.ts` holds the interfaces of services that more than one part of the code calls: `ProvenanceGraphService` and `StalenessDetector` and `ManifestWriteService` (C2), `FingerprintService` (C1), `ExecutionService` and `ProducerRunner` (C5), `PropagationService` (C3), `AiRewriteService` (C4), and `AgentService` (C4, in `contracts/agents.ts`). Each is the part of the Kotlin service that other code calls, with methods that read files made asynchronous. The workstream that implements one registers it under the key. Everyone else codes against the interface, so no workstream waits for another's merge. An implementer that needs another public method asks the lead; private methods are free.

Services that only one area or the extension uses (LaTeX, Zotero, Overleaf, knowledge base, experiments, trajectory, implementation) have no port. Add one when a second user appears.

## Process runner

`ProcessRunner.run(spec)` starts a program and waits; `spawn(spec)` returns at once with a handle (`write`, `closeStdin`, `kill`, `result`). `findExecutable(name, { extraDirs })` looks on `PATH` (and `PATHEXT` on Windows) and in extra folders such as `~/.local/bin`.

- `argv` goes to the process as it is, with no shell. Arguments with spaces, quotes and non-ASCII characters arrive unchanged. Windows `.cmd` and `.bat` files are the one exception, since they cannot run without a shell; that path is not covered by tests on Linux and macOS.
- `env` is added to `Environment.env`, the base environment (the login shell's variables where available, the counterpart of `ParentEnvironmentType.CONSOLE`). A value of `undefined` removes a variable.
- `timeoutMs` and `token` end the whole process tree: SIGTERM to the process group, SIGKILL after `killGraceMs` (2 seconds by default). On Windows `taskkill /T /F`. Descendants that outlive a terminated process are killed too.
- Output is bounded by `maxCaptureBytes` (8 MiB per stream). The line callbacks see every line, split on `\n` with a trailing `\r` removed, across chunk boundaries and multi-byte characters. A callback that throws is logged and skipped.
- A background process that inherited the output pipes does not hold the result: it resolves 500 ms after the process exited.
- A missing program, a missing working directory or a file that is not executable comes back as `startError` with a Node code (`ENOENT`, `ENOTDIR`, `EACCES`) and `exitCode: null`.

`processSucceeded(result)` is true for a process that started, exited 0 and was neither timed out nor cancelled.

## Files, trees and documents

`FileSystem` is async and path-based (see rule 3 to 7). `NodeFileSystem` implements it over `node:fs/promises`; `writeFileAtomic` writes a temporary file next to the target and renames it, retrying on Windows when another process holds the target. `InMemoryFileSystem` implements it for tests, with symbolic links, modification times you control, and `failNext(operation)` for fault injection.

`ProjectTree` is the idea of `engine/runformat/ProjectTree.kt`, made async: `fileHash(rel)`, `exists(rel)`, `walk()`. `FileSystemTree(fs, root)` implements it over any `FileSystem`; `createDiskTree(root)` is the local-disk case (`DiskTree`). The walk does not enter symbolic links to folders, skips the names of `isIgnoredFileName`, and yields sorted paths with `/`. The hash cache keys on path, modification time and size, and skips files written within the last two seconds, as the Kotlin class does. Workstream C1 owns the hash rules built on top.

`Documents` is described in rules 4 and 5. `FileDocuments(fs)` implements it for files on disk; the extension's implementation reads open editors first. `applyEdits` takes offsets against the text from `readText`, applies all edits or none, and answers `false` when the text no longer fits (`expectedText` mismatch or out-of-range edits), so the caller can re-read and retry.

## Bundled resources

`platform.resources` (`Resources`) reads the files the plugin bundles: `path(relative)` for code that must hand a path to a tool or copy a folder, `readText(relative)`, and `list(relativeDir)`. Paths are relative with `/`, and a path that is absolute or contains `..` is rejected. The root is `packages/core/resources/` from source and in tests, and the folder the extension bundle ships otherwise (the build copies the folder to `dist/resources` and sets the root at activation). Never locate a resource relative to a source file. Every file in that folder is copied unchanged from `git ls-files` of the plugin's `src/main/resources` ; `packages/core/resources/README.md` says which workstream copies which folder. Tests use `InMemoryResources` for a few files, or `sourceResources()` for the real folder.

## Events

`AcadusEventMap` lists every event with its payload. The Kotlin topics map as follows.

| Kotlin                           | Event                                                                   |
| -------------------------------- | ----------------------------------------------------------------------- |
| `graphRebuilt()`                 | `graphRebuilt`                                                          |
| `stalenessChanged(statuses)`     | `stalenessUpdated { statuses }`                                         |
| `propagationCompleted()`         | `propagationCompleted`                                                  |
| `runsChanged()`                  | `runsChanged`, plus `runStarted`, `runProgress`, `runFinished`          |
| `experimentsChanged()`           | `experimentsChanged { experimentId? }`                                  |
| `rulesChanged()`                 | `rulesChanged`                                                          |
| `pdfStateChanged()`              | `pdfStateChanged`                                                       |
| `knowledgeBaseChanged()`         | `knowledgeBaseChanged`                                                  |
| `compilationFailed(log)`         | `compileFinished { success: false, log }`, preceded by `compileStarted` |
| VFS changes (`BulkFileListener`) | `filesChanged { paths }`, `manifestChanged`, `configChanged`            |
| `GIT_REPO_CHANGE`                | `gitChanged`                                                            |
| none                             | `settingsChanged { keys }`, `implementationChanged`, `rewritesChanged`  |

The extension raises the file events from its watchers and coalesces bursts; core raises the rest.

## Prompts

`Prompts` has `confirm` (with a `level` of `normal`, `cost` or `danger`), `pick`, `pickMany`, `input` (with `password` and `validate`), `notify` (with action buttons that resolve to the chosen action's `id`), `review`, `approveDiff` and `withProgress`.

- `confirm` with level `cost` must name the amount in its message (the Discuss Result flow). Level `danger` makes "cancel" the default button.
- `notify` resolves with the clicked action id or `undefined`. Do not await it unless the next step depends on the answer; an ignored notification can stay open for good.
- `review(request)` replaces the partial-accept diff (`DiffCandidate`, `PartialAcceptDiffPanel.results()`). Each file has `current` and `incoming` content (`null` for added or removed files). The result has, per file, the final `content` (`null` deletes), the hunks with their accepted flags, and `accepted`. The caller writes the contents; the review writes nothing. A candidate the user never opened keeps its current content, as in Kotlin. `undefined` means the user discarded.
- `approveDiff` is the whole accept or reject review of one AI rewrite .
- `withProgress` replaces `Task.Backgroundable` and gives the work an `Operation`.

`ScriptedPrompts` answers from a queue (`willConfirm`, `willPick`, `willNotify`, ...), records every call in `calls`, throws for a prompt nobody scripted (call `lenient()` to answer with the safe default instead), and records progress displays in `progress`.

## Settings, state and secrets

`SETTINGS` in `contracts/settingsRegistry.ts` is the one registry of user-facing settings: key, type, default, scope, whether it is restricted in untrusted workspaces, description, range or enum, and the Kotlin origin (`origin.kotlin`, plus `mcpKey`, `mcpScope`, `mcpWritable`, `choosesExecutable` for the `acadus_get_settings` and `acadus_update_setting` tools). It holds 42 settings, the rows of the reference table in `tools/parity/settings.md`.

- `Settings.get(key)` is typed by the registry. An invalid value in settings JSON reads as the default (`coerceSettingValue`). `update(key, value, 'user' | 'workspace')` validates, and refuses a workspace value for `application` and `machine` scope keys.
- `toConfigurationProperties()` generates the `properties` of `contributes.configuration`, and `restrictedConfigurationKeys()` the list for `capabilities.untrustedWorkspaces.restrictedConfigurations`. The extension's package.json is generated from them. A test compares the registry with the draft in settings.md.
- `resolveSettings(get)` applies the plugin's blank and out-of-range fallbacks in one place: an empty codex path is `codex`, a budget of 0 is 5, a blank default engine is `claude-cli`, and so on.
- Deviations from `settings.md`: executable paths of `claude`, `codex` and `acadus-kb` are `machine-overridable` where the reference table says `machine`. No settings exist for `latexmk` and `synctex` paths, since the Kotlin plugin has none; add them when something needs them. The draft has 42 keys; `acadus.mcp.braveMode` (AGT-25) is the last.

`STATE` in `contracts/state.ts` is the registry of state that is not a preference, in `workspaceState` or `globalState`: the paper template, dismissals, onboarding progress, the Overleaf last synced commit, the knowledge base agents record, last targets, the signed-in servers, the walkthrough flag, and `acadus.settingsImportOffered` for the one-time PyCharm import offer . The import command writes through `Settings.update(..., 'workspace')` and `StateStore.update`; it never needs another seam. The Overleaf base recovery (use the HEAD of `.acadus/overleaf-shadow/` when no last synced commit is stored) reads the shadow clone through `ProcessRunner` and `FileSystem`.

`SecretKeys` has the key strings: `acadus.ai.apiKey`, `acadus.overleaf.token:<url>`, `acadus.overleaf.token:default`, `acadus.kb.pat:<server>`.

## Agents and MCP

`AgentJob` (in `model/agents.ts`) has two additions to the Kotlin class, for the MCP host: `env`, variables added to the engine's child process, and `headers` on the HTTP form of `McpServerConfig`. A header value may refer to an environment variable as `${NAME}`, for example `Authorization: Bearer ${ACADUS_MCP_TOKEN}`. The reference stays in the config an engine writes (Claude Code expands it itself; for Codex, `bearerTokenEnvVar(headers)` gives the variable name for `bearer_token_env_var`), and the value travels in `job.env`. The token never appears in argv. `envReferences` and `expandEnvReferences` are the helpers.

`McpEndpoint` is the extension's own MCP server as the agent layer sees it: `current()` (url and token, or `undefined` while it is not running), `onDidChange`, `serverConfig()` (the ready entry for `AgentJob.mcp`) and `environment()` (the variables for `AgentJob.env`). The server name is `acadus`, which fixes the tool prefix `mcp__acadus__` used in allow and deny lists (`acadusMcpToolName('acadus_status')`). `platform.mcp` is one endpoint per extension host; the MCP host publishes to it through `McpEndpointImpl.set`.

`WorkspaceResolver` and `resolveWorkspace` implement parity item AGT-22. Tools that act on a project take an optional `projectPath` (the absolute path of a workspace folder or of anything inside it). The Ops layer calls `resolver.resolve(projectPath)` first. Rules: with `projectPath`, the innermost open workspace that contains it; without, the only open workspace, else the one that contains the active editor's file, else a `ProjectResolutionError` ("Several Acadus projects are open: ... Pass projectPath."). `ProjectResolutionError` extends `ToolError`, so the MCP host reports it as a normal error result.

`AgentService.run(job, operation)` never throws; every problem is an `AgentResult`. Engines implement `AgentEngine` and register with `AgentEngineRegistry`. `AgentHandle.wait` is Kotlin's `await`.

## HOCON configuration

`acadus.conf` is read through a `ConfigReader` interface in core, so that the parser can be swapped later. The reader uses `@o3co/ts.hocon`, pinned to an exact version, behind that interface (`parseLayer`, `withFallback`, `resolve`, typed reads). If a divergence from Typesafe Config shows up in real files, an own subset parser replaces it behind the same interface. The interface and the `AcadusConfig` port are C4's to write; they are not in `contracts/` yet, and nothing outside C4 should import the HOCON library directly. Layering is a project concern: `.acadus/acadus.conf` over `~/.acadus/acadus.conf` over the bundled `reference.conf`, with the API key never read from the project layer.

## Model and schemas

`model/` holds the types. In-memory types that the Kotlin code does not serialize under other names use camelCase as in Kotlin (`Producer`, `ArtifactDecl`, `Binding`, `Fingerprint`, `ExecutionResult`). Types of on-disk records use the wire names of the file (`RunRecord` has `producer_id`, `ImplementationRecord` has `base_commit`, `AgentJobRecord` is camelCase), so `JSON.parse` output is the type and `JSON.stringify` writes it back.

`schemas/` has one zod schema per format: the manifest (version 1 and 2, with entry schemas so a parser can skip and report bad entries as the Kotlin parser does), run records (version 1 and 2), detached job files, agent job records and summaries, experiment state, aggregates and pinned runs, plan front matter, implementation records, `zotero-references.json`, `graph.json`, `latex-state.json` and run exports. `safeParse(schema, value)` returns `{ ok, value }` or `{ ok: false, issues }` with readable paths. Schemas keep unknown keys (`looseObject`) wherever the Kotlin side tolerates them. They validate shape and do not apply version 1 defaults or lifecycle rules; that is the C workstreams' parsing logic.

## Test doubles

| Double               | For             | Notes                                                                                                                                       |
| -------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `ScriptedPrompts`    | `Prompts`       | scripted answers, recorded calls and progress                                                                                               |
| `InMemorySettings`   | `Settings`      | layering, scope rules, validation, `setRaw` for invalid input                                                                               |
| `InMemorySecrets`    | `SecretStore`   | `writes` and `keys()`                                                                                                                       |
| `InMemoryStateStore` | `StateStore`    | `setRaw` for wrong shapes                                                                                                                   |
| `RecordingEventBus`  | `EventBus`      | `recorded`, `names`, `payloadsOf(name)`                                                                                                     |
| `ManualClock`        | `Clock`         | `advance(ms)` runs due timers in order                                                                                                      |
| `FakeProcessRunner`  | `ProcessRunner` | argv patterns (`*`, `**`, regular expressions), `times`, delays, hang, timeout and cancel, `provide(name)` for `findExecutable`, `strict()` |
| `InMemoryFileSystem` | `FileSystem`    | POSIX paths, symlinks, `failNext`                                                                                                           |
| `InMemoryDocuments`  | `Documents`     | open editors, unsaved text, CRLF files                                                                                                      |
| `RecordingLogger`    | `Logger`        |                                                                                                                                             |
| `McpEndpointImpl`    | `McpEndpoint`   | `set({ url, token })` starts "the server"                                                                                                   |

`createTestWorkspace({ root, files, platform, registrations })` builds a workspace over these doubles and returns it with the typed doubles. Pass a real `NodeFileSystem` or `FileDocuments` through `platform` to work on a temporary folder from `useTempProjects()`. `fakeEnvironment()` is a Linux machine with a fixed home folder. `writeFakeCli` and `runFakeCli` remain for tests that need a real child process.

Tests never call a real model or agent.

## Differences from Kotlin that the contracts make

- Settings layer through VS Code scopes instead of being seeded from application settings (SET-03).
- `Documents` normalises line endings to `\n` for reads .
- `AgentHandle.wait` replaces `await`; `AgentJob.env` and `McpServerConfig.Http.headers` are new.

## Changing a contract

Adding a method to a port, a field to a model type or an event to `AcadusEventMap` changes what every package that depends on `core` compiles against, including `packages/cli`. Make the change in `contracts/` or `model/` in its own commit, update the test doubles in `src/testing/` in the same commit, and run `npm run typecheck` and `npm test` before anything else.
