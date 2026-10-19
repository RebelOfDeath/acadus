# acadus-ideation: plan

**Written:** 2026-10-19. A feature plan, not a spec. Details are decided as each part is built.
**Context:** the Acadus vision (`acadus-plugin/docs/vision.md`, section "Next: ideation on acadus-kb").

Ideation is a conversation partner that draws questions, ideas, hypotheses, assumptions, and decisions out of a researcher's thinking (or a group's), links them to the knowledge base's concepts, claims, and challenges, and uses the knowledge base to support, contest, or extend them.
It is built as an optional extension of acadus-kb.

## Principles

- Files and git are the source of truth.
- Machines propose and humans decide.
- Agents are first-class users: everything a person can do, an agent can do through MCP.
- Everything is grounded and nothing is invented; an idea without grounding says so.
- Each piece is optional and useful alone. A knowledge base that never enables ideation carries none of it.

## Decisions so far

- Extensions developed outside this repository are a real future case, so extensions are discovered through Python entry points from the start. Ideation is the first one and lives in this repository.
- Ideation works in a knowledge base that holds no papers. Grounding then comes from subscribed knowledge bases, or is absent and marked as such.
- Order of work: extensions, then multi-tenancy, then idea provenance.

## What exists to build on

None of these is a plugin mechanism yet, but most are tables an extension could add entries to.

| Seam | Today | Where |
|---|---|---|
| Tools | `@tool` registers into a global `REGISTRY` with a role and a writes flag; MCP and Ask both read it. `ASK_TOOLS` and the MCP `INSTRUCTIONS` are fixed | `tools.py`, `mcp_server.py` |
| Web routes | A table of `WebRoute`s; the org server mounts it under `/kb/{slug}` with a role per route from `ROLES`, and a route without one fails closed | `web.py`, `server/kbweb.py` |
| Proposals | `KINDS`, `APPLIERS`, and `REQUIRED_PATCH_KEYS` are three closed lists | `proposals.py`, `apply.py`, `tools.py` |
| Record kinds | Fixed to paper, concept, challenge; the index has one fixed schema and rebuilds on a version change | `kb.py`, `index.py` |
| Schemas and validation | Per-KB schema copies with packaged additions merged in; the validator loads six named schemas | `validate.py` |
| KB injection | `personal_backend`, `upstream_resolver`, `backend_factory`, `after_commit`: how the server extends the core today | `kb.py`, `server/hosting.py` |
| Server migrations | One global, hardcoded list | `server/db.py` |
| Jobs and commits | Job `KINDS` and `team.owned_paths` are fixed | `server/jobs.py`, `team.py` |
| Providers | A fixed if/else on `provider.kind` | `providers/__init__.py` |
| Sharing | Whole-KB grants, nested groups, four roles, per-person overlay, subscriptions, contributions as proposals | `server/authz.py`, `server/overlay.py`, `contributions.py` |

The plugin's provenance side is `Producer`, `ArtifactDecl`, `Fingerprint`, and `RunRecord` in `acadus-plugin/src/main/kotlin/com/jetbrains/acadus/model/`. `RunRecord` has no run id and no commit; `Fingerprint` has the commit.

## Features

### Extensions

- Turn an extension on or off per knowledge base in `acadus-kb.toml`; a KB without it has no extra files, index rows, tools, or routes.
- Discovery through Python entry points, so a separately installed package can be an extension.
- One extension declaration that can add record folders and schemas, validator checks, index tables, tools, proposal kinds, CLI commands, web views, and server routes and jobs.
- Hook points in a sync (for example after index) for extensions that react to new papers.
- Web UI views loaded from the extension's own script, with their own navigation entries.
- Server migrations numbered per extension.
- Version compatibility between acadus-kb and an extension, checked by `doctor`.
- An extension's own model calls, with their own model and effort keys.

### Ideation core

- A conversation partner, chat first and voice later, that pulls questions, ideas, hypotheses, assumptions, and decisions out of what you say.
- Extracted items arrive as suggestions; a person accepts, edits, or drops each one.
- Links to concepts, claims, and challenges, with support, contest, or extend suggestions backed by quotes.
- Works in a knowledge base with no papers, with grounding from subscriptions when there are any.
- Agent tools over MCP to read ideas and file suggestions.
- Re-checking an idea's grounding when new papers arrive.

### Sharing and groups

- Private ideas in a personal KB, shared ideas in a group KB; an ideation-only KB can subscribe to literature KBs.
- Contributing an idea from a personal KB to a group KB.
- Several authors per idea, and a record of who said what.
- Meeting transcripts as a source: mapping speakers to people, a redaction review before anything is committed, and extracted items that cite their turn.
- Group sessions that several people iterate on over time, turn by turn first and live later.
- Private notes inside a shared session, kept in the per-person overlay.

### Provenance and trajectories

- Stable idea ids with versions, so a run can point at the exact version it tested.
- Typed links: idea to papers and claims, idea to idea (refines, derived from, supersedes, depends on), idea to the sessions it came from, result to idea.
- Statuses from draft through tested to revised or abandoned; people set them, the machine proposes changes from results.
- Result records that cite plugin runs and copy their fingerprints, so a result stays checkable without the project.
- The plugin records which idea version a producer tests; the knowledge base records what the result means. Each links to the other by id, and neither owns the other.
- A stable knowledge base identifier for those links, which does not exist yet.
- A trajectory view of an idea: literature, idea, code, runs, results, next idea.

## Open questions, to settle while building

- Whether extension records also enter the shared `nodes` and `edges` index tables, so `search`, `neighbors`, and `path` reach them unchanged.
- How much friction editing a shared idea should have: direct edits by contributors, or proposals.
- Where a meeting transcript lives once ingested, given that committing it publishes it to every reader of the KB.
- What counts as a new version of an idea, and when a change becomes a new idea instead.
- The id scheme that links the plugin's runs and the knowledge base's ideas.

## Working notes for whoever builds this

- Start with the extension mechanism, and prove it by moving nothing: a KB without extensions must behave and render byte for byte as it does today, and the existing tests must pass unchanged.
- Then a minimal ideation extension (idea records, a few tools, one web view) that runs in a KB with no papers.
- Follow `CONTRIBUTING.md`: tests never reach a real model; the scripted provider answers every stage.
- Keep design decisions made along the way in this file, each with its reason.

## Build log and decisions

Work happens on the `ideation` branch. Each unit below is a branch `id/<n>-<name>`, squash-merged into `ideation`.
Decisions are recorded here as they are made, each with its reason.

### Unit 1: the extension mechanism

**The declaration.**

- An extension is one `acadus_kb.extensions.Extension` object: a name, a version, the acadus-kb versions it supports, and optional parts (record folders, schemas, validator checks, an index hook, tools, proposal kinds, CLI commands, web routes and assets, server routes, jobs, migrations, sync hooks, model stages). Reason: one object is the one place a reader looks to learn everything an extension adds, and every core seam reads the same object.
- Discovery is through the entry point group `acadus_kb.extensions`; each entry names an `Extension` or a function returning one. Ideation registers itself through this repository's own `pyproject.toml`, so the first extension takes the same path an external package will. Reason: Roham decided entry points from the start, and taking that path for ideation keeps it tested.
- Discovery runs once per process and is cached. An entry point that fails to import, or returns something that is not an `Extension`, is reported by `doctor` and `acadus-kb extensions` and is otherwise skipped. Reason: a broken third-party package must not stop a knowledge base from opening.
- Names are lower-case letters, digits, and hyphens, start with a letter, and must not be a core command name, a core proposal kind prefix, `local`, or `all`. Reason: the name becomes a CLI command, a URL segment, a config table, and a prefix for tables and proposal kinds.

**Enabling.**

- `acadus-kb.toml` gets `[extensions] enabled = ["ideation"]`. A KB without the key, or with an empty list, enables nothing. The extension's own settings live in a table named after it (`[ideation]`), and its defaults are merged only when it is enabled. Reason: the core `Config` and its defaults stay exactly as they are for every KB that enables nothing.
- `acadus-kb extensions` lists the installed extensions with their versions and whether this KB enables them; `extensions enable NAME` and `extensions disable NAME` edit the TOML (through `tomledit`), copy the extension's schemas into the KB, and rebuild the index. Disabling leaves the extension's record folders on disk. Reason: disabling is reversible and never deletes a person's files.
- An extension that is enabled but not installed, or whose version range excludes this acadus-kb, is skipped with a warning in `doctor` (as an error) and in the JSON of commands that list extensions. The core keeps working. Reason: a KB cloned onto a machine without the extension, or opened by an older acadus-kb, must still read its papers.

**What "a KB without extensions is unchanged" means, precisely.**

- Every core output is unchanged: the tool list, tool schemas, and MCP instructions; every JSON route; the rendered pages; the index's rows (no new `meta` row is written when nothing is enabled); validator results; commits and owned paths; snapshots. The existing test suite runs unchanged as the proof, and new tests check a KB that enables an extension and a KB that does not, side by side.
- What does change for everyone: `acadus-kb --help` lists `extensions` and one command per installed extension, and the org server's route table includes every installed extension's routes, which answer 404 on a KB that does not enable that extension. Reason: the argument parser is built before a KB is known, and the server builds its routes once for all KBs; the help text and an unreachable route are not KB output.

**Per-KB filtering, seam by seam.**

- Tools: extension tools are not added to the global `REGISTRY`. `tools.for_kb(kb)` returns the core tools followed by the tools of each enabled extension, in the order `extensions.enabled` lists them. MCP, Ask, and `tools.call` all go through it. An extension can add MCP instructions (appended after the core text) and name which of its tools Ask may call. Reason: the registry is process-global, but the org server serves many KBs from one process.
- Proposal kinds: an extension's kinds are prefixed with its name (`ideation-...`) and carry their required patch keys, their applier, and whether an agent may file them through `propose`. `proposals.kinds(kb)` and the appliers lookup add them only when enabled, and the validator adds them to the proposal schema's `kind` enum for that KB only. Reason: the three closed lists become one lookup without moving any core kind.
- CLI: each extension adds one top-level command named after itself (`acadus-kb ideation ...`) with its own subcommands. Run in a KB that does not enable it, the command fails with a message naming `extensions enable`. Reason: one command per extension cannot collide with a core command or another extension.
- Record folders: an extension names the folders it owns. They join `team.owned_paths` and the MCP resource folders only when enabled. Whether they reach a snapshot and a mirror is decided in unit 5.
- Schemas: an extension's packaged schemas are copied to `schema/<extension>/` in the KB, and the same additive merge the core uses applies to them. Reason: the core rule (a KB keeps its own schema copy and accepts what newer code adds) should hold for extensions too.
- Validator checks: functions of `(kb, store, changed, schemas)` returning error strings, run after the core checks for enabled extensions only.
- Index: an extension can create its own tables (named `<extension>_...`, hyphens as underscores) and may also write rows into `nodes`, `edges`, and `nodes_fts` with node kinds it declares, so `search`, `neighbors`, and `path` reach its records unchanged. It records its own schema version in `meta` as `ext:<name>:schema_version`; a change rebuilds that extension's rows only. `get` on an id of an extension kind asks the extension. Reason (this settles the first open question): grounding an idea means walking from it to claims and concepts, and the core's traversal already does that over `nodes` and `edges`.
- Sync hooks: an extension can register for `after_index` (inside every index update) and `after_sync` (at the end of a sync, with its summary). Its result goes under `extensions.<name>` in the sync summary, which is absent when nothing is enabled.
- Model stages: an extension declares its stages, each with a model and effort key in its own table and a core provider key to fall back on (for example `model_synth`). Reason: the plan asks for an extension's own model and effort keys, and falling back to a core key keeps a new KB working without extra configuration.

**Web and server.**

- The local web UI serves an enabled extension's JSON routes under `/api/x/<extension>/...` and its assets under `/x/<extension>/<file>`. The page loads an extension's script only when it is enabled, and `/api/overview` gains an `extensions` list only when one is. The script registers its views and navigation entries through a small `AcadusExt.register` hook in `app.js`, which renders nothing extra when no extension registers. Reason: no build step, and an unchanged page for a KB without extensions.
- On the org server, every extension route has a minimum role declared next to it, joins the `ROLES` table, and keeps the fail-closed rule (a route without a role answers 403). A request to an extension route of a KB that does not enable it answers 404.
- Server migrations: a separate table `ext_migrations(extension, version, applied_at)`, created when the first extension with migrations is installed, numbers each extension's migrations on its own. Extension tables are named `x_<extension>_...` and are included in backup and restore. The core `migrations` table and its numbering are unchanged. Reason: an external extension cannot know the core's next migration number, and two extensions must not compete for one sequence.
- Jobs: an extension's job kinds are named `<extension>.<kind>`, each with its argument checker and minimum role, and run only on a KB that enables the extension.
- `doctor` checks, per enabled extension: installed, version compatible both ways, its schema copies present, and its server migrations applied when run against a server config.

**Decided while building 1a.**

- A broken extension never stops the core. Its index hook runs under its own SAVEPOINT and is rolled back alone; a CLI hook, getter, or validator that raises is reported and skipped; a declaration of the wrong shape (a tool that is not a `Tool`, a getter that is not callable) skips the extension at discovery. Reason: a third-party package must not make a KB unreadable, and an error in one must not block a person's `mark` or a sync of papers.
- An extension validator runs only on a full validation, or when a write touches its record folders or a proposal of its kinds. Reason: the same rule as above; a core write never waits on an extension's checks.
- Problems are of two scopes: problems with installed packages are process-wide, and runtime problems (a hook, a validator, a getter) are kept per KB, capped at 50, with the KB's folder replaced. Reason: on the org server one tenant's error text must not reach another's `doctor`.
- Ask offers an extension tool only when it is read-only and needs no more than the reader role. Reason: Ask is read-only by contract, and on the org server it runs for readers.
- A core command does not run extension discovery at all; `--help` and extension commands do. Reason: discovery imports every installed extension, which roughly doubled CLI start-up in a measurement with many packages.
- Names are checked against the core index schema itself: an extension's table prefix may not be a prefix of any core table, FTS shadow table, or `sqlite_` object, its node kinds may not be core kinds, and two extensions may not claim the same record folder or node kind. Reason: the index drops an extension's rows by prefix and kind, so an overlap would delete core rows.
- `after_index` runs only when the index changed and must not write records, since read commands update the index. `after_sync` runs after the index stage and before the commit, so what it writes is committed with the sync.
- An extension stage `<ext>.<stage>` loads `prompts/<ext>/<stage>.md` and `schema/<ext>/<stage>.schema.json` from the KB, falling back to the package; `Stage` has a `code_version` so a change to the code that builds its prompt makes earlier results stale, as for core stages.
- Edges an extension writes carry `source_paper = '<ext>:<record id>'`, which is how its edges are found and dropped. `meta['ext:<name>:owned']` records its kinds, folders, and tables, so its rows can be dropped after the package is uninstalled.
- In a full validation, a resolved proposal of a kind no enabled extension knows is checked with its kind left open, and an open one still fails. Reason: decided history is not re-validated against a list that changed after the decision.
- Still open: MCP `kb://` resources expose every file in an enabled extension's record folders to any reader. Private record types (meeting transcripts) need per-folder roles before they exist.
