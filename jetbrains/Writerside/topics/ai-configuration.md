---
title: AI Configuration
---

# AI Configuration

Acadus uses an OpenAI-compatible API to propose prose rewrites when a bound value changes.

## Configuration layers (HOCON)

Settings are read from three sources in order of precedence (highest first):

1. `.acadus/acadus.conf` — project-level, committed to git. **Never** put your API key here.
2. `~/.acadus/acadus.conf` — user-level, machine-wide.
3. Built-in defaults (OpenRouter, `openai/gpt-4o-mini`).

### Example user-level config

```
acadus {
  ai {
    context = "paragraph"   # "sentence" or "paragraph"
    http {
      base-url = "https://openrouter.ai/api/v1"
      model = "openai/gpt-4o-mini"
      api-key = "sk-or-..."   # user-level file only
    }
  }
}
```

## API key resolution

Acadus looks for the API key in this order:

1. `ACADUS_API_KEY` environment variable
2. `OPENAI_API_KEY` environment variable
3. `acadus.ai.http.api-key` in `~/.acadus/acadus.conf` (user-level only)
4. IDE password safe (set in **Settings → Tools → Acadus**)

## Providers

Any OpenAI-compatible endpoint works. Set `acadus.ai.http.base-url` accordingly:

| Provider | Base URL |
|----------|----------|
| OpenRouter | `https://openrouter.ai/api/v1` |
| OpenAI | `https://api.openai.com/v1` |
| Local (Ollama) | `http://localhost:11434/v1` |

## Degraded outcomes

When the model is unavailable or returns an unacceptable result, Acadus falls back to a plain value substitution and shows a notification. The manuscript is never left in an inconsistent state.
