# acadus-kb

acadus-kb turns the papers you read into a knowledge graph that maintains itself.
The graph holds papers, the concepts they touch, the claims they make, the open
challenges they raise or address, and the typed links among these. Every
extracted link carries a verbatim quote and the section it came from, and code
checks each quote against the paper's text before anything is stored.

The knowledge base is a folder of Markdown files with YAML frontmatter. You can
read it, edit it, commit it, and open it as an Obsidian vault. You query it from
the command line, from a local web UI, or from Claude Code, Codex, or any other
MCP client.

It is part of [Acadus](https://github.com/RebelOfDeath/acadus), which also
contains the experiment runner acadus-exp and the PyCharm and VS Code plugins
that bind results into a manuscript.

## Install

acadus-kb needs Python 3.12 or later. The model-backed stages use the
[Claude Code](https://code.claude.com) CLI, logged in or with `ANTHROPIC_API_KEY`
set, or an OpenAI-compatible endpoint.

```sh
uv tool install acadus-kb
# or: pip install acadus-kb
acadus-kb --version
```

## Quick start

```sh
acadus-kb init my-kb --name "Code translation"
cd my-kb
cp ~/Downloads/*.pdf inbox/       # or: acadus-kb add 10.1145/3597503.3639226 2308.10620
acadus-kb sync --plan             # what would run, and its estimated cost
acadus-kb sync
acadus-kb serve web --open
```

To let an agent query the knowledge base, run `acadus-kb agent install claude`
or `acadus-kb agent install codex` inside the folder.

## Documentation

Guides, the command reference, the configuration reference, and the MCP tool
list are at <https://acadus.io/docs/>.

## License

Apache-2.0. The bundled fonts (Archivo, JetBrains Mono, Source Serif 4) are under
the SIL Open Font License 1.1; see `src/acadus_kb/assets/web/OFL.txt`.
