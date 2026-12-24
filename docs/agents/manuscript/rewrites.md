---
title: AI rewrites
order: 160
description: How Acadus proposes new wording for prose that cites a changed value, covering when a model is called, the backends, configuration layers, API keys, protection of LaTeX, validation, review and agent tools.
section: Manuscript
---

When a regenerated value changes, the sentence around its `\acadusvalue` macro may no longer be true ("accuracy improved to 84%" when it dropped to 79%). Acadus can ask a model to reword it and shows the result as a diff for approval. Nothing in the manuscript changes without that approval.

There are two kinds of rewrite:

| Kind | When | Model calls | Default |
|---|---|---|---|
| [Suggested wording](text-rules.md#suggested-wording) | A [text rule](text-rules.md) no longer holds, and you ask for it or the setting `acadus.rules.onBroken` is `suggest` | One for about 15 broken sentences | On request |
| Paragraph rewrite (this page) | A value changed, and the setting `acadus.ai.rewriteOnRegenerate` is on | One per paragraph that uses a changed value | Off |

Both use the backends, the role `rewrite` and the review below. A regenerate calls no model with the default settings: it tests the text rules and names the sentences that are false now. Up to version 3.2 the paragraph rewrite ran after every regenerate. Turn on **Rewrite paragraphs after every regeneration** to get that back.

## When a paragraph rewrite is proposed

- The setting `acadus.ai.rewriteOnRegenerate` is on. With the backend `none` the setting does not matter: no model is called, and a number typed into the text is replaced by the new one.
- The artifact is a value, its value changed, and it had a previous rendered text in the manuscript that differs from the new value.
- The binding is in a LaTeX file.
- One proposal is made per paragraph, even when several values in it changed.
- A rewrite equal to the original is not shown.
- Propagate from Current Outputs and a first propagation (no previous text) propose nothing.
- Cancelling stops further model calls.

What the model sees is the whole paragraph, meaning the text between blank lines around the macro (VS Code accepts CRLF endings and whitespace-only blank lines), with the old and new value of the changed binding and the sibling values in the paragraph. The user message has this shape:

```
Other tracked values referenced in this text:
- <id>: was A, now B      (or "(unchanged)")

Surrounding paragraph (read-only context): ...
Original sentence: ...
Old value: ...
New value: ...

Rewrite the sentence.
```

The request is a plain completion with no tools, under the role `rewrite`.

## Backends

| Backend | Setting value | How it works |
|---|---|---|
| Claude CLI | `claude-cli` (default) | Runs the `claude` command as a `rewrite` job |
| OpenAI compatible HTTP | `http` | Calls a chat completions endpoint as a `rewrite` job on the `openai-compatible` engine |
| None | `none` | No model. The old value is replaced by the new one in the sentence |

The setting `acadus.ai.backend` has application scope. A `provider` in `.acadus/acadus.conf` or `~/.acadus/acadus.conf` wins over it. The engine and model come from the `rewrite` row of `acadus.agents.roles` (see [../ide/agents.md](../ide/agents.md)). With no row, the backend picks the engine, and its model setting applies. A row can also name `codex-cli`. PyCharm's AI Assistant is not a backend.

## Configuration layers

The first layer that sets a value wins.

1. `.acadus/acadus.conf` in the project.
2. `~/.acadus/acadus.conf` for the user.
3. The IDE settings.
4. The bundled defaults: HTTP model `openai/gpt-4o-mini`, 60 second timeouts, temperature 0.2, at most 400 tokens.

| Setting | Scope | Default | Meaning |
|---|---|---|---|
| `acadus.ai.backend` | application | `claude-cli` | Backend |
| `acadus.ai.rewriteOnRegenerate` | application | `false` | Rewrite each paragraph that uses a changed value after every regenerate |
| `acadus.rules.onBroken` | application | `flag` | `suggest` also asks for wording when a run breaks a text rule |
| `acadus.ai.http.baseUrl` | application | empty | Base URL of the HTTP endpoint |
| `acadus.ai.http.model` | application | empty | Model name for the HTTP endpoint |
| `acadus.ai.claudeCli.model` | application | `claude-sonnet-5` | Model for the Claude CLI |
| `acadus.agents.claudeCli.executablePath` | machine overridable | `claude` | The `claude` executable. Ignored in an untrusted workspace |
| `acadus.agents.roles` | application | `{}` | Per-role engine and model, including `rewrite` |

All settings, in both IDEs, are listed in [../ide/settings.md](../ide/settings.md).

HOCON keys in `acadus.conf`:

```hocon
acadus.ai {
  provider = "http"          # claude-cli, http, none
  context = "paragraph"      # sentence (default) or paragraph
  claude-cli {
    executable-path = "claude"
    model = "claude-sonnet-5"
    request-timeout-seconds = 60
  }
  http {
    base-url = "https://openrouter.ai/api/v1"
    model = "openai/gpt-4o-mini"
    api-key = "..."          # user file only
  }
}
```

An API key in the project's `acadus.conf` is ignored or refused. Keys belong in the user file or secret storage. The key `acadus.ai.context` has no effect on regeneration in either IDE: both pass the whole paragraph to the model as the sentence and leave the paragraph field empty.

## The HTTP backend

There is no built-in endpoint, so `baseUrl` and a model must be set.

| Provider | Base URL |
|---|---|
| OpenRouter | `https://openrouter.ai/api/v1` |
| OpenAI | `https://api.openai.com/v1` |
| Ollama (local) | `http://localhost:11434/v1` |

API key lookup, first match wins:

1. The environment variable `ACADUS_API_KEY`.
2. The environment variable `OPENAI_API_KEY`.
3. `acadus.ai.http.api-key` in `~/.acadus/acadus.conf`.
4. Secret storage: the operating system keychain through the command **Acadus: Set AI Rewrite API Key...** in VS Code (an empty entry removes the key), or the IDE password safe in PyCharm.

A local Ollama server needs some non-empty key even though it ignores it. On a remote VS Code window, `~/.acadus/acadus.conf`, the environment variables and the tools are those of the remote machine.

**Acadus: Test AI Rewrite Connection** sends one token to the endpoint and shows `OK: HTTP 200` or an error such as `Error: HTTP 401`. **Acadus: Check Agent Engine...** checks the Claude CLI and the other engines.

## Protection of LaTeX

Before the text goes to the model, `LatexRewriteProtector` replaces math, commands, citations and references with sentinels of the form `«P<n>»`, and puts the originals back after validation. A comment anchor like `<!--acadus:...-->` becomes `⟦A<n>⟧`, which does not occur in LaTeX. A sentence made only of math is substituted, not sent. With no protector registered, the service substitutes and notifies `LaTeX protection is not available`.

## Validation and fallback

The reply is cleaned (surrounding quotes and code fences removed) and checked. When a check fails, the proposal falls back to substitution of the first occurrence of the old value by the new one, and the reason is recorded.

| Reason | Cause |
|---|---|
| `model returned empty reply` | Nothing came back |
| `model omitted the new value` | Required only when the old value appears literally in the protected text |
| `model dropped sentinels: ...` | A protected span is missing from the reply |
| `the rewrite timed out` | The request exceeded its timeout |
| `the rewrite request failed`, `request failed` | The call itself failed |

A fallback shows the notification **Acadus AI rewrite degraded to substitution** with an **Open Acadus Settings** action, once per distinct reason per session. The manuscript is never half changed. A rewrite call that throws is logged and the paragraph counts as attempted, but the values file and the fingerprint are still written.

## Review

Each proposal is approved or rejected whole.

- **VS Code.** The review editor opens titled `Review rewrite in <file>`, with the summary `Acadus proposes this wording because numbers in the sentence changed.` and the sentence as one change. **Approve** applies it when the change is accepted, and **Reject** or closing the tab keeps the current text. Nothing is modal, so the rest of the window stays usable while the review is open.
- **PyCharm.** The dialog **Proposed Prose Rewrite** (`RewriteApprovalDialog`) has the panes `Original` and `Proposed` and the buttons Approve and Reject.

On approval Acadus checks that the stored text positions still match the file. If the file changed since the proposal, the rewrite is skipped with `Rewrite skipped: <reason>`. The reasons are `sentence changed since rewrite was proposed`, `document changed since rewrite was proposed`, `sentence not found in document`, `<path> not found` and `<path> is not a text file`. Regenerating again gives a fresh proposal. A successful apply is one undoable edit followed by a save.

## Agents

Proposals made by `acadus_suggest_wording`, `acadus_regenerate` and `acadus_regenerate_all_stale` are held in an in-memory session of the MCP server and are never applied on their own.

| Tool | Use |
|---|---|
| `acadus_suggest_wording` | Ask for wording for broken text rules |
| `acadus_list_pending_rewrites` | List held proposals |
| `acadus_apply_rewrite` | Apply `{rewriteId, replacementText?}`. A skip returns its reason followed by `; regenerate to get a fresh proposal` |
| `acadus_discard_rewrite` | Drop `{rewriteId}` or `'all'` |

An unknown id gives `No pending rewrite '<id>'. acadus_list_pending_rewrites lists them.` See [../ide/mcp-tools.md](../ide/mcp-tools.md) and, for use from Claude Code, [../integrations/claude-code-plugin.md](../integrations/claude-code-plugin.md).

## Privacy

With `claude-cli` and `http`, the paragraph and the old and new values leave the machine for the provider chosen. With `none` nothing leaves it. A paragraph rewrite sends the paragraph around the changed binding. Suggested wording sends the broken sentences with their paragraphs and rules, and the ids and current values of the project.
