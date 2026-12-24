# Settings reference table

Reference table that `packages/core/test/contracts/settingsRegistry.test.ts` checks the settings registry against. It was derived from the settings of the PyCharm plugin.


All keys are under the `acadus.` prefix. Scope abbreviations: A application, M machine, MO machine-overridable, R resource. "Restricted" means listed in `capabilities.untrustedWorkspaces.restrictedConfigurations`.

| Key | Type | Default | Scope | Restricted | Source |
|---|---|---|---|---|---|
| `acadus.execution.timeoutSeconds` | integer 1 to 3600 | 300 | A | no | SET-02 |
| `acadus.autoRegen.onSave` | boolean | false | A | no | SET-02 |
| `acadus.autoRegen.maxSeconds` | integer 1 to 300 | 30 | A | no | SET-02 |
| `acadus.runner.default` | enum `acadus-exp`, `built-in` | `acadus-exp` | A | no | SET-04 |
| `acadus.runner.kind` | enum empty, `acadus-exp`, `built-in` | empty | R | no | SET-04 |
| `acadus.runner.acadusExpExecutable` | string | empty | MO | yes | SET-04 |
| `acadus.ai.backend` | enum `claude-cli`, `http`, `none` | `claude-cli` | A | no | SET-05 |
| `acadus.ai.http.baseUrl` | string | empty | A | no | SET-05 |
| `acadus.ai.http.model` | string | empty | A | no | SET-05 |
| `acadus.ai.claudeCli.model` | string | `claude-sonnet-5` | A | no | SET-05 |
| `acadus.ai.rewriteOnRegenerate` | boolean | false | A | no | text rules |
| `acadus.rules.findClaims` | enum `on-request`, `automatic` | `on-request` | A | no | text rules |
| `acadus.rules.onBroken` | enum `flag`, `suggest` | `flag` | A | no | text rules |
| `acadus.agents.defaultEngine` | enum `claude-cli`, `codex-cli`, `openai-compatible` | `claude-cli` | A | no | SET-06 |
| `acadus.agents.roles` | object | `{}` | A | no | SET-06 |
| `acadus.agents.claudeCli.executablePath` | string | `claude` | M | yes | SET-06 |
| `acadus.agents.codex.executablePath` | string | `codex` | M | yes | SET-06 |
| `acadus.implementation.worktreeRoot` | string | empty | MO | yes | SET-08 |
| `acadus.implementation.timeoutMinutes` | integer 1 to 1440 | 60 | A | no | SET-08 |
| `acadus.implementation.maxCostUsd` | number above 0 | 10 | A | no | SET-08 |
| `acadus.implementation.mcp.ide` | boolean | true | A | no | SET-08 |
| `acadus.implementation.mcp.kb` | boolean | true | A | no | SET-08 |
| `acadus.implementation.mcp.exp` | boolean | true | A | no | SET-08 |
| `acadus.manuscript.root` | string | `paper/` | R | no | SET-03 |
| `acadus.latex.engine` | enum `latexmk`, `pdflatex`, `xelatex`, `lualatex` | `latexmk` | A | no | SET-09 |
| `acadus.latex.rootDocument` | string | empty | R | no | SET-09 |
| `acadus.latex.generatedValuesPath` | string | `acadus-values.tex` | R | no | SET-09 |
| `acadus.latex.pdfSync` | enum `off`, `notify`, `auto` | `notify` | R | no | SET-09 |
| `acadus.overleaf.remoteUrl` | string | empty | R | no | SET-11 |
| `acadus.overleaf.autoPullMinutes` | integer 0 to 1440 | 0 | R | no | SET-11 |
| `acadus.zotero.localApiBaseUrl` | string | `http://127.0.0.1:23119` | R | no | SET-12 |
| `acadus.zotero.additionalGroupIds` | string | empty | R | no | SET-12 |
| `acadus.zotero.bibPath` | string | `references.bib` | R | no | SET-12 |
| `acadus.knowledgeBase.executablePath` | string | `acadus-kb` | M | yes | SET-13 |
| `acadus.knowledgeBase.budgetUsd` | number above 0 | 5 | A | no | SET-13 |
| `acadus.knowledgeBase.connection` | enum `folder`, `command`, `server` | `folder` | R | no | SET-14 |
| `acadus.knowledgeBase.externalPath` | string | empty | MO | no | SET-14 |
| `acadus.knowledgeBase.command` | string | empty | MO | yes | SET-14 |
| `acadus.knowledgeBase.remoteRoot` | string | empty | R | no | SET-14 |
| `acadus.knowledgeBase.serverUrl` | string | empty | R | no | SET-14 |
| `acadus.knowledgeBase.serverSlug` | string | empty | R | no | SET-14 |
| `acadus.mcp.braveMode` | boolean | false | M | no | AGT-25 |
| `acadus.languages.mPreference` | enum `matlab`, `octave` | `matlab` | R | no | LANG-01 |

A `properties` object for `contributes.configuration` (descriptions shortened; the full text is each item's Feature field):

```json
{
  "acadus.execution.timeoutSeconds": { "type": "integer", "default": 300, "minimum": 1, "maximum": 3600, "scope": "application", "markdownDescription": "Longest a producer run, smoke run or LaTeX compile may take, in seconds. For acadus-exp it applies to runs on a target that runs on this machine." },
  "acadus.autoRegen.onSave": { "type": "boolean", "default": false, "scope": "application", "markdownDescription": "Regenerate fast producers when their inputs are saved." },
  "acadus.autoRegen.maxSeconds": { "type": "integer", "default": 30, "minimum": 1, "maximum": 300, "scope": "application", "markdownDescription": "Only auto-regenerate producers whose last run took at most this many seconds." },
  "acadus.runner.default": { "type": "string", "enum": ["acadus-exp", "built-in"], "default": "acadus-exp", "scope": "application", "markdownDescription": "The runner of every workspace that does not choose its own." },
  "acadus.runner.kind": { "type": "string", "enum": ["", "acadus-exp", "built-in"], "enumDescriptions": ["Use the default runner", "Run producers through acadus-exp", "Run Python scripts on this machine with the built-in runner"], "default": "", "scope": "resource", "markdownDescription": "The runner for this workspace. Nothing switches it automatically." },
  "acadus.runner.acadusExpExecutable": { "type": "string", "default": "", "scope": "machine-overridable", "markdownDescription": "A path or a bare name. Empty looks on PATH, in `~/.local/bin` and in the project's `.venv/bin`." },
  "acadus.ai.backend": { "type": "string", "enum": ["claude-cli", "http", "none"], "default": "claude-cli", "scope": "application", "markdownDescription": "Backend that proposes prose rewrites. A `provider` in `.acadus/acadus.conf` wins over this setting." },
  "acadus.ai.http.baseUrl": { "type": "string", "default": "", "scope": "application", "markdownDescription": "Base URL of an OpenAI-compatible endpoint, for example `https://openrouter.ai/api/v1`." },
  "acadus.ai.http.model": { "type": "string", "default": "", "scope": "application", "markdownDescription": "Model id for the HTTP backend, for example `openai/gpt-4o-mini`." },
  "acadus.ai.claudeCli.model": { "type": "string", "default": "claude-sonnet-5", "scope": "application", "markdownDescription": "Model alias or id passed to `claude --model`." },
  "acadus.ai.rewriteOnRegenerate": { "type": "boolean", "default": false, "scope": "application", "markdownDescription": "After every regeneration, have a model reread each paragraph that uses a changed value, one call per paragraph." },
  "acadus.rules.findClaims": { "type": "string", "enum": ["on-request", "automatic"], "enumDescriptions": ["A model reads the text only when you run Check Text.", "A model also reads the paragraphs of a `.tex` file that changed each time you save it."], "default": "on-request", "scope": "application", "markdownDescription": "When a model looks for claims in the text that a rule can keep true. You approve each proposed rule either way." },
  "acadus.rules.onBroken": { "type": "string", "enum": ["flag", "suggest"], "enumDescriptions": ["Show the claims that no longer hold. No model is called.", "Also have a model suggest new wording for each of them, which you approve or reject."], "default": "flag", "scope": "application", "markdownDescription": "What happens after a run when new values break a claim that a text rule states." },
  "acadus.agents.defaultEngine": { "type": "string", "enum": ["claude-cli", "codex-cli", "openai-compatible"], "default": "claude-cli", "scope": "application", "markdownDescription": "The engine of every role that names none. Nothing switches engine automatically." },
  "acadus.agents.roles": { "type": "object", "default": {}, "scope": "application", "properties": {
      "rewrite": { "$ref": "#/definitions/acadusRole" }, "template-migration": { "$ref": "#/definitions/acadusRole" },
      "plan": { "$ref": "#/definitions/acadusRole" }, "implement": { "$ref": "#/definitions/acadusRole" }, "health-check": { "$ref": "#/definitions/acadusRole" } },
    "additionalProperties": false, "markdownDescription": "The engine and model per role. Blank means the default engine and the engine's own model." },
  "acadus.agents.claudeCli.executablePath": { "type": "string", "default": "claude", "scope": "machine", "markdownDescription": "Path to the `claude` program, or `claude` to find it on PATH." },
  "acadus.agents.codex.executablePath": { "type": "string", "default": "codex", "scope": "machine", "markdownDescription": "Path to the `codex` program, or `codex` to find it on PATH." },
  "acadus.implementation.worktreeRoot": { "type": "string", "default": "", "scope": "machine-overridable", "markdownDescription": "Where each implement job gets its git worktree, outside the project. Empty means `<project parent>/.acadus-worktrees/<project>/`." },
  "acadus.implementation.timeoutMinutes": { "type": "integer", "default": 60, "minimum": 1, "maximum": 1440, "scope": "application", "markdownDescription": "How long an implement job may run before it is stopped and recorded as failed." },
  "acadus.implementation.maxCostUsd": { "type": "number", "default": 10, "exclusiveMinimum": 0, "scope": "application", "markdownDescription": "Cost cap passed to engines that can enforce one." },
  "acadus.implementation.mcp.ide": { "type": "boolean", "default": true, "scope": "application", "markdownDescription": "Give the implementing agent the extension's Acadus tools (when its MCP server is running)." },
  "acadus.implementation.mcp.kb": { "type": "boolean", "default": true, "scope": "application", "markdownDescription": "Give the implementing agent acadus-kb in read-only mode." },
  "acadus.implementation.mcp.exp": { "type": "boolean", "default": true, "scope": "application", "markdownDescription": "Give the implementing agent acadus-exp, to run the smoke configuration." },
  "acadus.manuscript.root": { "type": "string", "default": "paper/", "scope": "resource", "markdownDescription": "Folder holding the manuscript, relative to the project root." },
  "acadus.latex.engine": { "type": "string", "enum": ["latexmk", "pdflatex", "xelatex", "lualatex"], "default": "latexmk", "scope": "application", "markdownDescription": "LaTeX engine for compiling the manuscript." },
  "acadus.latex.rootDocument": { "type": "string", "default": "", "scope": "resource", "markdownDescription": "Project-relative root `.tex` file. Empty means detection (`% !TEX root`, then `\\documentclass`)." },
  "acadus.latex.generatedValuesPath": { "type": "string", "default": "acadus-values.tex", "scope": "resource", "markdownDescription": "Project-relative path of the generated values file. `acadus.sty` loads only `acadus-values.tex`; any other path needs `\\input{...}` in the preamble." },
  "acadus.latex.pdfSync": { "type": "string", "enum": ["off", "notify", "auto"], "enumDescriptions": ["Never", "Show a notification", "Compile automatically"], "default": "notify", "scope": "resource", "markdownDescription": "What happens to the PDF when propagated values change." },
  "acadus.overleaf.remoteUrl": { "type": "string", "default": "", "scope": "resource", "markdownDescription": "Git URL of the connected Overleaf project. Set by Connect to Overleaf. The token is in the secret store." },
  "acadus.overleaf.autoPullMinutes": { "type": "integer", "default": 0, "minimum": 0, "maximum": 1440, "scope": "resource", "markdownDescription": "Pull from Overleaf every N minutes. 0 means manual only." },
  "acadus.zotero.localApiBaseUrl": { "type": "string", "default": "http://127.0.0.1:23119", "scope": "resource", "markdownDescription": "Local API of the Zotero desktop client (needs Settings > Advanced > Allow other applications)." },
  "acadus.zotero.additionalGroupIds": { "type": "string", "default": "", "scope": "resource", "markdownDescription": "Comma-separated group ids, only for a group that does not show up on its own." },
  "acadus.zotero.bibPath": { "type": "string", "default": "references.bib", "scope": "resource", "markdownDescription": "The `.bib` file tracked references are written to, relative to the root document's folder." },
  "acadus.knowledgeBase.executablePath": { "type": "string", "default": "acadus-kb", "scope": "machine", "markdownDescription": "The acadus-kb CLI. A bare name is looked up on PATH and in `~/.local/bin`." },
  "acadus.knowledgeBase.budgetUsd": { "type": "number", "default": 5, "exclusiveMinimum": 0, "scope": "application", "markdownDescription": "Most one knowledge base sync or add may spend on model calls, in USD. Agents can lower it for a run, never raise it." },
  "acadus.knowledgeBase.connection": { "type": "string", "enum": ["folder", "command", "server"], "default": "folder", "scope": "resource", "markdownDescription": "How this workspace reaches its knowledge base." },
  "acadus.knowledgeBase.externalPath": { "type": "string", "default": "", "scope": "machine-overridable", "markdownDescription": "Absolute path of a knowledge base outside the project, for you only." },
  "acadus.knowledgeBase.command": { "type": "string", "default": "", "scope": "machine-overridable", "markdownDescription": "Command connection: the program and arguments that run a command there, such as `docker exec -i NAME`. No shell runs it." },
  "acadus.knowledgeBase.remoteRoot": { "type": "string", "default": "", "scope": "resource", "markdownDescription": "Command connection: the knowledge base folder as that command sees it." },
  "acadus.knowledgeBase.serverUrl": { "type": "string", "default": "", "scope": "resource", "markdownDescription": "An acadus-kb org server such as `https://kb.example.org`. Plain `http` only for `localhost`." },
  "acadus.knowledgeBase.serverSlug": { "type": "string", "default": "", "scope": "resource", "markdownDescription": "Server connection: the knowledge base's slug, the last part of `<server>/kb/<slug>`." },
  "acadus.mcp.braveMode": { "type": "boolean", "default": false, "scope": "machine", "markdownDescription": "Run Acadus agent tools that execute code or publish without asking first. Only your user settings count: a value in `.vscode/settings.json` is ignored." },
  "acadus.languages.mPreference": { "type": "string", "enum": ["matlab", "octave"], "enumDescriptions": ["Register `.m` scripts as MATLAB producers", "Register `.m` scripts as GNU Octave producers"], "default": "matlab", "scope": "resource", "markdownDescription": "The run kind Register Producer writes for a `.m` script. MATLAB and Octave share the extension." }
}
```

The `acadusRole` definition is `{"type": "object", "properties": {"engine": {"type": "string"}, "model": {"type": "string"}}, "additionalProperties": false}`; `contributes.configuration` has no `definitions`, so the final file inlines it per role.
