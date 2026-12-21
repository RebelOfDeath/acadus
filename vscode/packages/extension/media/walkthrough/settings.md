# Review your settings

Acadus keeps its settings in VS Code. Search for `acadus` in the Settings editor to see them in groups: manuscript, execution, runner, AI rewrite, agents, LaTeX, citation checking, Overleaf, Zotero and the literature knowledge base.

Settings that choose a program to run (the `claude`, `codex`, `acadus-exp` and `acadus-kb` paths) are ignored in a workspace you have not trusted.

Projects from the JetBrains plugin carry their shared files over (`.acadus/`, `acadus.conf`). The JetBrains settings themselves stay in `.idea/`. The import command reads `.idea/acadus.xml` and `.idea/acadus-runner.xml`, shows what it would set, and writes VS Code workspace settings after you confirm. Tokens and keys are not imported; enter them again.
