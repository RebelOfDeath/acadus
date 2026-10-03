---
title: AI Configuration
---

# AI Configuration

Acadus proposes a prose rewrite whenever a bound value changes enough that the surrounding
sentence or paragraph might no longer be accurate. There are two backends:

- **Claude Code CLI** (default): shells out to the `claude` CLI headlessly. No API key needed;
  uses whatever Claude Code session/subscription is already authenticated on the machine.
- **HTTP**: any OpenAI-compatible chat-completions endpoint (OpenRouter, OpenAI, a local Ollama,
  etc.), requiring an API key.

Selecting between them is normally done in **Settings → Tools → Acadus**, but a project can
override it via HOCON (see below). A third option, **None**, disables AI rewrites entirely and
falls back to a plain value substitution.

## Configuration layers (HOCON)

Settings are read from four sources in order of precedence (highest first):

1. `.acadus/acadus.conf`: project-level, committed to git. **Never** put your API key here.
2. `~/.acadus/acadus.conf`: user-level, machine-wide.
3. **Settings → Tools → Acadus** (backend, endpoint, model, Claude CLI path and model).
4. Bundled defaults: the HTTP model `openai/gpt-4o-mini`, 60 second timeouts, temperature 0.2,
   and 400 max tokens.

With no `provider` in either file, the **Backend** chosen in Settings applies (default Claude Code
CLI). **Change Paper Template…** always uses the Claude CLI path from Settings and ignores these
files.

### Example project-level config (`.acadus/acadus.conf`)

```
acadus {
  ai {
    provider = "claude-cli"   # "claude-cli" (default), "http", or "none"
    context = "paragraph"     # "sentence" (default) or "paragraph": extra read-only context
    claude-cli {
      executable-path = "claude"   # or an absolute path
      model = "claude-sonnet-5"
      request-timeout-seconds = 60
    }
  }
}
```

### Example user-level config (`~/.acadus/acadus.conf`), switching to HTTP

```
acadus {
  ai {
    provider = "http"
    http {
      base-url = "https://openrouter.ai/api/v1"
      model = "openai/gpt-4o-mini"
      api-key = "sk-or-..."   # user-level file only
    }
  }
}
```

## API key resolution

Only relevant when the backend is `http`; the Claude CLI backend needs no API key.

Acadus looks for the API key in this order:

1. `ACADUS_API_KEY` environment variable
2. `OPENAI_API_KEY` environment variable
3. `acadus.ai.http.api-key` in `~/.acadus/acadus.conf` (user-level only)
4. IDE password safe (set in **Settings → Tools → Acadus**)

## Providers

Any OpenAI-compatible endpoint works. Set the **Endpoint** field in Settings, or
`acadus.ai.http.base-url` in either HOCON file, which takes precedence over Settings. There is no
built-in endpoint: with neither set, rewrites fall back to plain substitution and Acadus shows a
notification.

| Provider | Base URL |
|----------|----------|
| OpenRouter | `https://openrouter.ai/api/v1` |
| OpenAI | `https://api.openai.com/v1` |
| Local (Ollama) | `http://localhost:11434/v1` |

## Degraded outcomes

When the model is unavailable or returns an unacceptable result, Acadus falls back to a plain value substitution and shows a notification. The manuscript is never left in an inconsistent state.
