# acadus-exp plugin for Codex

Runs a research project's experiments locally or on remote machines, and reads the results.

It adds the `acadus-exp` skill. Install the program with `uv tool install 'acadus-exp[mcp]'`, then register its
server once:

```sh
codex mcp add acadus-exp -- acadus-exp serve mcp
```

The server serves the project at or above the folder Codex was started in. The skill has Codex ask before it
starts or stops a run.

Generated from `claude/acadus-exp` by `scripts/sync-codex-plugins.py`. Documentation: https://acadus.io/docs/experiments.html
