# Choose the AI backend and its key

Acadus can propose a rewrite of the sentence around a changed value. The backend is the setting `acadus.ai.backend`: `none` (the default, no rewrites), `claude-cli` (the `claude` program), `openai-compatible` (any endpoint that speaks the OpenAI chat API) or `vscode-lm` (the language models VS Code offers, such as GitHub Copilot's).

For an endpoint, set `acadus.ai.http.baseUrl` and `acadus.ai.http.model`, then run **Acadus: Set AI Rewrite API Key…**. The key goes into VS Code's secret storage, never into a settings file. For the Claude CLI, set `acadus.agents.claudeCli.executablePath` when `claude` is not on your `PATH`.

**Acadus: Test AI Rewrite Connection** makes one small request and reports whether the backend answers. This step is optional: with the backend `none`, regenerating still updates the values and only skips the proposed sentences.
