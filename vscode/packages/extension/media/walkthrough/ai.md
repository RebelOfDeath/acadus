# Choose the AI backend and its key

Acadus can propose a rewrite of the sentence around a changed value. The backend is the setting `acadus.ai.backend`: `claude-cli` (the default, the `claude` program), `http` (any endpoint that speaks the OpenAI chat API) or `none` (no rewrites). To use another agent engine for rewrites, such as a language model VS Code offers, set the `rewrite` role in `acadus.agents.roles`.

For an endpoint, set `acadus.ai.http.baseUrl` and `acadus.ai.http.model`, then run **Acadus: Set AI Rewrite API Key…**. The key goes into VS Code's secret storage, never into a settings file. For the `claude` program, set `acadus.agents.claudeCli.executablePath` when `claude` is not on your `PATH`.

**Acadus: Test AI Rewrite Connection** makes one small request and reports whether the backend answers. This step is optional: with the backend `none`, regenerating still updates the values and only skips the proposed sentences.
