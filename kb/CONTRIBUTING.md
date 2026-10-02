# Contributing

## Setup

```sh
git clone git@github.com:JetBrains-Research/acadus-kb.git
cd acadus-kb
uv venv && uv pip install -e ".[dev]"
.venv/bin/pytest
.venv/bin/ruff check --select F,E9 src tests
```

The tests never reach a real model. `tests/helpers.py` has `make_pdf`, which
writes synthetic papers, and `FakeModel`, which answers every stage from a
per-paper spec through the scripted provider. Write a test for any change
to a stage, the validator, or a writer.

## Layout

| Path | What it holds |
|---|---|
| `src/acadus_kb/` | The package: one module per stage (`intake`, `acquire`, `card`, `resolve`, `complete`, `link`, `delta`, `synth`, `index`), the `Store` and lock (`kb.py`), the validator, the CLI, the MCP server, the web server |
| `src/acadus_kb/assets/prompts/`, `schema/` | The model instructions and output schemas, copied into each knowledge base by `init` |
| `src/acadus_kb/assets/web/` | The web UI: plain HTML, CSS, and JavaScript, no build step |
| `skills/acadus-kb/` | The agent skill, packaged into the wheel and installed by `acadus-kb agent install` |
| `.claude-plugin/` | The Claude Code plugin and marketplace manifests |
| `docs/` | The documentation; `site/` renders it as the documentation site |
| `docker/` | The container image |

## Conventions

- Every write goes through the `Store` and a writer in `records.py`, and
  lands only after the validation gate passes.
- A change to how a stage builds its prompt or applies its output bumps the
  stage's entry in `llm.CODE_VERSIONS`, so earlier results become stale.
- A change to a packaged schema must stay additive: existing knowledge
  bases keep their own copy, and the validator merges in only new
  properties and enum values.
- `docs/queries.md` and `skills/acadus-kb/references/sql.md` are kept
  identical; a test checks it.
- Prose in docs, prompts, and the UI avoids em dashes.

## Releases

Bump `version` in `pyproject.toml`, `src/acadus_kb/__init__.py`, and
`.claude-plugin/plugin.json`, add a section to `CHANGELOG.md`, and tag the
commit `v<version>`.
