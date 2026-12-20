# AI rewrites

When a bound value changes enough that the sentence around it may no longer
be accurate, Acadus asks an AI backend for a new wording and shows it as a
diff to approve or reject. The value itself is always updated exactly; only
the wording is optional. This page covers the backends and where their
configuration comes from.

## Backends

| Backend | How it works |
|---|---|
| **Claude Code CLI** (default) | Runs the `claude` CLI headlessly, with whatever Claude Code login the machine has. No API key |
| **HTTP** | Any OpenAI-compatible chat-completions endpoint (OpenRouter, OpenAI, a local Ollama), with an API key. Runs as a `rewrite` job on the `openai-compatible` engine |
| **None** | No rewrites: the old number is replaced by the new one and nothing else changes |

Pick one with `acadus.ai.backend` in the Settings editor (user scope; search
"acadus ai"); a project can override it in HOCON (below). Math, commands,
citations, and references in the passage are protected, so the model only
changes prose. The model sees the paragraph around the value, up to the
neighbouring blank lines, together with the old and new value and the other
tracked values in that paragraph. The `acadus.ai.context` key (`"sentence"` by
default, or `"paragraph"`) exists, but the regeneration flow already sends the
whole paragraph, so it changes nothing there.

Both model backends run as `rewrite` jobs of the agent layer, so the engine and
model also come from the `rewrite` row of `acadus.agents.roles`
([Settings](settings.md#agents)). With no row, the backend picks the engine
(`claude-cli` or `openai-compatible`) and its own model setting applies, as
before. A row can name `codex-cli` or another installed engine instead.

When the backend is unavailable or returns something unusable, Acadus falls
back to the plain substitution and shows a notification with the reason, once
per distinct reason in a session. The manuscript is never left half-changed.

## Approving a rewrite

After a regeneration, each proposed rewrite opens in VS Code's diff editor,
titled "Review rewrite in `<file>`", with the current paragraph on the left and
the proposed one on the right. A modal asks you to **Approve** or **Reject**.
The rewrite is approved or rejected whole. Approve
applies it as one undoable edit and saves the file. When the paragraph changed
since it was proposed, Acadus skips it and says `Rewrite skipped: <reason>`. A
rewrite that equals the original is not shown. A summary closes the flow:
`Regenerated 1 producer, 1 artifact updated, 1 rewrite proposed`, or, when the
backend ran and found nothing to reword, `AI rewrite checked 1 passage, no
wording change needed`.

## Configuration layers

Settings come from four places; the first that sets a key wins:

1. `.acadus/acadus.conf`, in the project and committed to git. **Never** put
   an API key here; Acadus ignores one in this file.
2. `~/.acadus/acadus.conf`, for your user on this machine. With remote
   development this is the home folder of the remote machine.
3. The Settings editor: `acadus.ai.backend`, `acadus.ai.http.baseUrl`,
   `acadus.ai.http.model`, `acadus.ai.claudeCli.model`, and the Claude CLI path
   `acadus.agents.claudeCli.executablePath`.
4. The bundled defaults: the HTTP model `openai/gpt-4o-mini`, 60 second
   timeouts, temperature 0.2, and 400 max tokens.

With no `provider` in either file, the backend from the Settings editor
applies. **Change Paper Template…** ignores the `acadus.ai` keys in these files.
Its engine and model come from the `template-migration` row, and `claude-cli`
(the default) uses the Claude CLI path from the settings.

A project file:

```
acadus {
  ai {
    provider = "claude-cli"   # "claude-cli", "http", or "none"
    context = "paragraph"     # "sentence" (default) or "paragraph"
    claude-cli {
      executable-path = "claude"
      model = "claude-sonnet-5"
      request-timeout-seconds = 60
    }
  }
}
```

A user file switching to HTTP:

```
acadus {
  ai {
    provider = "http"
    http {
      base-url = "https://openrouter.ai/api/v1"
      model = "openai/gpt-4o-mini"
      api-key = "sk-or-..."   # the user file only
    }
  }
}
```

The same files hold other project settings, such as
`acadus.knowledge-base.path` ([Knowledge base](knowledge-base.md)).

## The API key

Only the HTTP backend needs one. Acadus looks in this order:

1. the `ACADUS_API_KEY` environment variable;
2. the `OPENAI_API_KEY` environment variable;
3. `acadus.ai.http.api-key` in `~/.acadus/acadus.conf`;
4. the key stored in VS Code's secret storage (the system keychain), set with
   **Acadus: Set AI Rewrite API Key…**. An empty entry removes it.

The environment variables are read from the environment of the VS Code window,
which for a remote window is the remote machine's.

**Acadus: Test AI Rewrite Connection** sends one token to the configured endpoint and shows `OK: HTTP 200`,
`Error: HTTP 401`, or the reason. It asks you to fill in the base URL, model, and key when one is missing.
**Acadus: Check Agent Engine…** does the same check for the Claude Code CLI and the other engines.

## Endpoints

There is no built-in endpoint: with neither `acadus.ai.http.baseUrl` nor
`acadus.ai.http.base-url` set, rewrites fall back to substitution, with a
notification.

| Provider | Base URL |
|---|---|
| OpenRouter | `https://openrouter.ai/api/v1` |
| OpenAI | `https://api.openai.com/v1` |
| A local Ollama | `http://localhost:11434/v1` |

A local model needs some non-empty API key all the same, for example
`ACADUS_API_KEY=ollama`, since the HTTP backend does not run without one.

## Differences from PyCharm

- In an untrusted workspace Acadus starts no programs and ignores the settings
  that choose one (`acadus.agents.claudeCli.executablePath`,
  `acadus.agents.codex.executablePath`), so the Claude CLI backend cannot run
  until you trust the workspace.
- The backend, endpoint, model, and CLI model settings are user settings, not
  per project. A project overrides them in `.acadus/acadus.conf`, as before.
- The API key goes to VS Code's secret storage. The PyCharm password safe cannot
  be read from VS Code, so enter the key again; **Acadus: Import Settings from
  PyCharm…** never imports keys.
- A rewrite is approved whole in a diff editor and a modal. The plugin shows a
  dialog with two panes.
- A model reply that fails validation (empty, missing the new value, or dropping a
  protected span) falls back to substituting the value, as a timeout does. The
  plugin kept the unchanged paragraph in these three cases and so proposed
  nothing.
- A rewrite never fails a regeneration. If the call throws, Acadus logs it, the
  values file and fingerprint are still written, and the paragraph counts as
  attempted.
