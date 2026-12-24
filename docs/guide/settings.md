---
title: Settings
order: 11
description: The few settings most people change.
section: Help
---

# Settings

The defaults suit most projects. These are the settings people change most. AI choices can be shared with your team through `.acadus/acadus.conf`. API keys and tokens are never stored in settings files. Acadus keeps them in your system keychain.

## Where to find them

- **In VS Code,** open Settings and search for `acadus`, or run **Acadus: Open Acadus Settings**.
- **In a JetBrains IDE,** open **Settings > Tools > Acadus**.

## The common ones

**Rewrite backend.** Chooses who rewrites sentences.

- `claude-cli` (default) uses your Claude Code login.
- `http` uses any OpenAI-compatible endpoint, including a local model. It needs an API key.
- `none` only swaps the number.

VS Code key: `acadus.ai.backend`.

**LaTeX engine.** `latexmk` (default), `pdflatex`, `xelatex` or `lualatex`. VS Code key: `acadus.latex.engine`.

**PDF sync.** What happens after new numbers arrive. `notify` asks you (default), `auto` compiles at once and `off` does nothing. VS Code key: `acadus.latex.pdfSync`.

**Runner.** `acadus-exp` (default) runs scripts with records and remote targets. `built-in` runs scripts on this machine only. VS Code key: `acadus.runner.default`.

**Manuscript root.** The folder holding your paper, `paper/` by default. VS Code key: `acadus.manuscript.root`.

**Regenerate on save.** Reruns quick scripts when their inputs are saved. Off by default. VS Code key: `acadus.autoRegen.onSave`.

**Find claims in the text.** When a model reads your text for claims that a rule can keep true. By default only when you click **Check Text**. Automatic also reads the changed paragraphs after each save, which calls a model. VS Code key: `acadus.rules.findClaims`.

**When new values break a claim.** `flag` (default) shows the sentences that new numbers make false. `suggest` also asks a model for new wording, which you approve or reject. VS Code key: `acadus.rules.onBroken`.

**Rewrite paragraphs after every regeneration.** Has a model reword each paragraph with a changed number, one call per paragraph. Off by default. VS Code key: `acadus.ai.rewriteOnRegenerate`.

**Knowledge base budget.** The most that one sync or add may spend on models. The default is 5 US dollars. VS Code key: `acadus.knowledgeBase.budgetUsd`.

## Project file

Put the AI choices of a project in `.acadus/acadus.conf` so everyone on the project gets them:

```
acadus {
  ai {
    provider = "claude-cli"
  }
}
```

The same file works in both editors.

## Next

- [Troubleshooting](troubleshooting.md)
- [AI agents](ai-agents.md)

Every setting is listed in the [agent reference](../agents/index.md).
