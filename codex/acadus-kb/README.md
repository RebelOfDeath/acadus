# acadus-kb plugin for Codex

Answers questions from your research paper knowledge base with cited claims.

It adds the `acadus-kb` skill. Install the program with `uv tool install acadus-kb`, then register its server
once with the folder that holds `acadus-kb.toml`:

```sh
codex mcp add acadus-kb -- acadus-kb --kb /path/to/knowledge-base serve mcp
```

Generated from `claude/acadus-kb` by `scripts/sync-codex-plugins.py`. Documentation: https://acadus.io/docs/literature.html
