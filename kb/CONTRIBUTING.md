# Contributing

## Setup

```sh
git clone git@github.com:JetBrains-Research/acadus-kb.git
cd acadus-kb
uv venv && uv pip install -e ".[dev,server]"
.venv/bin/pytest -n auto
.venv/bin/ruff check --select F,E9 src tests
```

The tests never reach a real model. `tests/helpers.py` has `make_pdf`, which
writes synthetic papers, and `FakeModel`, which answers every stage from a
per-paper spec through the scripted provider. Write a test for any change
to a stage, the validator, or a writer.

## Running the tests

| Command | When |
|---|---|
| `pytest --testmon` | Fast iteration while you work. The first run records which tests touch which code; later runs repeat only the tests that your edits affect. |
| `pytest -n auto --dist loadgroup` | A full run before you push. It spreads the tests over one worker per core. |
| `pytest -m "not slow"` | Skips the few tests that take more than 10 seconds. |

`--testmon` is for local use. It keeps its record in `.testmondata` (ignored by git) and may not notice a
change to a file that tests read without importing it, such as a prompt or a golden file. CI never uses it and always runs every test,
the slow ones included.

The org server's tests run on SQLite and on Postgres. The Postgres variants skip unless
`ACADUS_TEST_PG_URL` points at a database, for example
`postgresql://acadus:acadus@127.0.0.1:5432/acadus`. Each test creates and drops its own schema, so
workers never see each other's rows. CI runs the Postgres variants in the Python 3.13 job only.

Tests run in parallel without sharing state: every test works in its own `tmp_path`, the servers listen on
port 0, and the expensive scenarios (`tests/federation`, `tests/mappings`, `tests/contributions`,
`tests/test_server_contributions.py`) are built once per run into a template folder that each test
copies. `loadgroup` keeps each scenario's tests on one worker, so it is built once. A test must never
write into a template; a check at the end of the run fails if one did. Keep new tests free of fixed
ports, fixed file names outside `tmp_path`, and timing windows measured in wall-clock seconds.

A test that takes more than 10 seconds gets `@pytest.mark.slow`. The marker only labels it.

## Layout

| Path | What it holds |
|---|---|
| `src/acadus_kb/` | The package: one module per stage (`intake`, `acquire`, `card`, `resolve`, `complete`, `link`, `delta`, `synth`, `index`), the `Store` and lock (`kb.py`), the validator, the CLI, the MCP server, the web server |
| `src/acadus_kb/assets/prompts/`, `schema/` | The model instructions and output schemas, copied into each knowledge base by `init` |
| `src/acadus_kb/assets/web/` | The web UI: plain HTML, CSS, and JavaScript, no build step |
| `hatch_build.py` | The build hook that packages the agent skill into the wheel |
| `../claude/acadus-kb/` | The Claude Code plugin: the manifest and the agent skill, which the wheel carries and `acadus-kb agent install` installs |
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
`../claude/acadus-kb/.claude-plugin/plugin.json`, add a section to `CHANGELOG.md`, and tag the
commit `v<version>`.
