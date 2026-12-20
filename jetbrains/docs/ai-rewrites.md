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

Pick one in **Settings > Tools > Acadus**; a project can override it in
HOCON (below). Math, commands, citations, and references in the sentence are
protected, so the model only changes prose. By default it sees the sentence
with the value; `acadus.ai.context = "paragraph"` gives it the surrounding
paragraph as read-only context.

Both model backends run as `rewrite` jobs of the agent layer, so the engine and model also
come from the `rewrite` row of **Settings > Tools > Acadus > Agents** ([Settings](settings.md#agents)).
With no row, the backend picks the engine (`claude-cli` or `openai-compatible`) and its own model setting
applies, as before. A row can name `codex-cli` or another installed engine instead.

When the backend is unavailable or returns something unusable, Acadus falls
back to the plain substitution and shows a notification with the reason. The
manuscript is never left half-changed.

## Configuration layers

Settings come from four places; the first that sets a key wins:

1. `.acadus/acadus.conf`, in the project and committed to git. **Never** put
   an API key here; Acadus refuses to read one from this file.
2. `~/.acadus/acadus.conf`, for your user on this machine.
3. **Settings > Tools > Acadus** (backend, endpoint, model, Claude CLI path
   and model).
4. The bundled defaults: the HTTP model `openai/gpt-4o-mini`, 60 second
   timeouts, temperature 0.2, and 400 max tokens.

With no `provider` in either file, the backend from Settings applies.
**Change Paper Template…** ignores the `acadus.ai` keys in these files. Its engine and model come from the
`template-migration` row, and `claude-cli` (the default) uses the Claude CLI path from Settings.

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
4. the IDE password safe, set in **Settings > Tools > Acadus**.

## Endpoints

There is no built-in endpoint: with neither the **Endpoint** setting nor
`acadus.ai.http.base-url` set, rewrites fall back to substitution, with a
notification.

| Provider | Base URL |
|---|---|
| OpenRouter | `https://openrouter.ai/api/v1` |
| OpenAI | `https://api.openai.com/v1` |
| A local Ollama | `http://localhost:11434/v1` |

A local model needs some non-empty API key all the same, for example
`ACADUS_API_KEY=ollama`, since the HTTP backend does not run without one.
