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
- Resolved in 1b: `Extension.private_dirs` (see below) keeps a record folder out of MCP resources and snapshots. Roles per folder for anything else the core serves are not built.

**Decided while building 1b (web, server, migrations, jobs).**

- Routes are `web.WebRoute`s with a path relative to `/api/x/<ext>` that starts with `/`, kind `json` or `upload`, and a `role` (`reader`, `contributor`, `maintainer`, `owner`) declared next to the route. `WebRoute` gained `role`; the server builds the `ROLES` entry from it for the routes it mounts, so the static `ROLES` dict is unchanged. A route without a role is valid to declare and answers 403 on the server. Reason: one object holds a route and its gate, and failing closed needs the declaration to be allowed.
- `Extension` gained `web_scripts` (the `.js` files of `web_assets_package` the page loads) and `private_dirs`; `nav` is `(path, label)` pairs, shown in `/api/overview` and not used to draw the rail (the script's `AcadusExt.register` does). `server_tables` changed from a tuple to a function of a `MetaData`, `jobs` values are `JobKind(argv, arg_keys, min_role)`, `migrations` are `(version, fn(con))`. Reason for the function: a copy of the core's tables is built per set of installed extensions, so backup and restore never see tables of an extension that is not installed, and a test that registers an extension for one block leaves no table in the module-level `metadata`.
- Page order: extension scripts load after `api.js` and before `app.js`. `api.js` defines a stub `window.AcadusExt` that queues `register` calls; `app.js` replaces it with the real one, takes the queue, and sets `AcadusExt.ui` (read inside a render function, since it exists only after `app.js` runs). Reason: the router renders once, at the end of `app.js`, so registrations must exist by then, and with no extension script the stub is never used. The HTML is built by `web.index_html(exts)`, which is the packaged file unchanged when no script is declared.
- The org server mounts every installed extension's routes once and checks enabling per request after the role check.
- A request to an extension route of a KB that does not enable it answers `404 Not Found` as plain text, the body Starlette gives an unknown path, and it comes after the KB lookup and role check, so a KB the caller cannot read, or a role too low, answers as before.
- Extension assets on the server are public and not tied to a KB. A KB check would need an unauthenticated lookup that reveals which KBs exist and what they enable; the page names a script only for a KB that enables the extension, and the file is package code.
- `server_routes` is declared and unused: nothing in the plan needs a route outside a KB.
- `ext_migrations` has its own `MetaData` (like `schema_migrations`), so `D.metadata` and every existing test over it are unchanged. `DB.migrate()` returns the core versions as before and records the extension ones in `DB.extension_migrations`. A migration that creates a table outside `x_<ext>_` fails and rolls back, since backup only knows the tables `server_tables` declares.
- Job kinds are `<ext>.<kind>`, at most 32 characters in all (the width of `jobs.kind`; a migration to widen it would be a core migration). `build_argv` and `min_role` take the opened KB: without one, or for a KB that does not enable the extension, an extension kind is unknown and gets the usual error. The command line must start with the extension's name.
- Backup and restore: extension tables and `ext_migrations` are dumped when present. A restore loads the tables of installed extensions and skips the rest with a note; the target's own `ext_migrations` rows stay (they say what its start-up created), and an export with a newer migration than the target knows is refused.
- `private_dirs` (a subset of `record_dirs`) holds material no person has reviewed (raw meeting transcripts before redaction), so: (a) it is never committed: `team.owned_paths` and the server's commit paths leave it out, `extensions enable` adds `<folder>/` to `.gitignore` (disabling leaves the line, as `kind set` leaves `overlay/`), and `validate` fails when git tracks a file in an enabled extension's private folder, as for `overlay/`; (b) it is never indexed: the store an index hook receives (`extensions.HiddenStore`) lists nothing and reads None for those folders; (c) the core never serves it: no MCP `kb://` resource, no snapshot (the private folders of every installed extension, enabled for the KB or not, since disabling leaves the files), and git export follows from (a). An extension's own routes and tools may read it under their declared roles. The snapshot's cache file name and ETag carry a digest of the folders left out.
- A migration may create only the tables `server_tables` declares, so backup is complete, and may not drop or alter anything outside `x_<ext>_` (the table list and each other table's columns are compared before and after). A failing extension migration rolls back and makes that extension unavailable in the process (`extensions.mark_unavailable`: 404 on its routes, jobs refused, `missing()` with the reason); a core migration failure stays fatal. Reason: a third-party package must not take the server down, and the core's schema is not the extension's to break.
- Extensions whose table prefixes overlap (`notes_` and `notes_extra_`) are not both installed, since the index drops an extension's rows by prefix.
- Job argv: any token after the command name that is `--kb`, `--kb=...`, or an abbreviation of it is refused in `build_argv`, and `jobrun` refuses it again, because argparse takes the last `--kb` and appending the server's own would not be robust with subparsers that also accept it.
- The local app mounts an extension's API routes and the `/x/{ext}/{name}` asset route only for extensions the KB enables when `build_app` runs, so a KB that enables nothing gets exactly `web.ROUTES`. Enabling or disabling an extension while `serve web` runs takes effect after a restart; a request to the routes of an extension disabled meanwhile answers 404 per request. The org server still mounts every installed extension's routes with the per-KB 404. Reason: a plain KB's routes stay exactly as they were, and one `serve web` process serves one KB.
- The page script treats an extension as untrusted input: nav and views are normalised at registration, labels escaped, each view render and mount in a try, and `AcadusExt` is the same object from the stub on, so registering late redraws the rail and the open view.

### Unit 2: idea records, tools, and CLI

**Where it lives.**

- The package is `acadus_kb.ideation`, inside this distribution, registered as the entry point `ideation = "acadus_kb.ideation:EXTENSION"`. It imports from the core only through what an external package could import. Reason: it proves the extension seams; moving it to its own distribution later is a packaging change.

**One record type for all five items.**

- Questions, ideas, hypotheses, assumptions, and decisions are one record type, `ideas/<id>.md`, with a `type` field. Reason: they share every field (statement, authors, links, versions, status), they turn into each other (a question becomes a hypothesis), and one record type keeps the index, the tools, and the views small.
- The index node kind is `idea`, so `search`, `neighbors`, and `path` reach ideas.

**Ids.**

- An idea id is `idea-`, a slug of the first words of its title, and a six-character hash, for example `idea-trust-calibration-probe-k3x9q2`, fixed at creation. A later title change keeps the id. Reason: readable in a link and stable for the plugin to point at, like paper ids; the `idea-` prefix tells the kind from the id alone and can never equal a paper id (those start with a surname and a year).
- A version reference is `<idea id>@<n>`.

**Versions (settles the fourth open question).**

- An idea's version is an integer starting at 1. It increases when the statement or the type changes. A change to the title, links, status, authors, or notes does not make a new version. Reason: a run tests a claim, and the claim is the statement; a retitle or a new link does not change what was tested.
- Every earlier version's statement, type, time, and author stay in the record (`versions:` in the frontmatter), so a run's `@n` reference can be checked from the record alone, without git history (a snapshot or a mirror has none).
- A change becomes a new idea only when a person says so ("fork"): the new idea gets a `derived-from` link to the old one at its current version. The machine never decides this. Reason: humans decide judgment calls.

**Status.**

- `draft`, `active`, `tested`, `revised`, `abandoned`. People set it with `ideation status`; the machine only proposes a change (`ideation-status` proposals, filed from results in unit 8). Reason: the plan's lifecycle, and "machines propose, humans decide".

**Links.**

- `grounding`: links to papers, claims, concepts, and challenges, each `{target, layer, relation, evidence, location, state}`. `relation` is `supports`, `contests`, `extends`, or `about`. `evidence` must be text the target's record holds (a claim's text or quote, an edge's quote, a concept's definition), checked by the validator for local targets and when the layer's mirror is present. `state` is `suggested` or `accepted`.
- An idea with no accepted grounding shows "No grounding yet" in every view and in `get`, never an empty list presented as support.
- `links`: idea to idea, `{idea, relation, version}` with `refines`, `derived-from`, `supersedes`, `depends-on`.
- `sources`: `{session, turns}`, the sessions and turns the idea came from (unit 3).
- In the index, accepted grounding to a record of this KB and every idea-to-idea link are edges (`source_paper = 'ideation:<idea id>'`), so `neighbors` and `path` walk from an idea into the literature. Grounding to an upstream's record is listed by `get` with its layer but is not an edge, since the edge table has no layer and the target is not a node here. Suggested links are never edges. Reason: the graph holds only what a person accepted.
- The record body is rendered from the frontmatter (statement, versions, links, results), followed by a human-owned `## Notes` section, and the validator checks the render as it does for papers. Reason: the same split between machine-owned and human-owned text as the rest of the KB.

**Tools (MCP and Ask).**

- Read: `ideas` (list and filter by type, status, author, concept), `idea` (one idea, every version, its links, results) through `get` as well.
- Write: `idea_suggest` (contributor) files a suggestion, never an idea; `idea_ground` (contributor) files a grounding suggestion. Accepting is a person's action in the CLI or the UI. Reason: agents are first-class users, but machine output stays a suggestion.

**Suggestions are proposals.**

- A suggested item is a proposal of kind `ideation-suggest` (patch: the item, and the session and turns it came from, when there are any); a suggested grounding link is `ideation-ground`. Accepting approves it, optionally with edits (`ideation accept ID --title ... --statement ...`, applied on top of the patch and recorded in the decision); dropping rejects it. Reason: proposals already give a review queue, a decision record, a commit, MCP filing, and the rule that a rejected proposal is never filed again from the same evidence, which is what "dropped" should mean.

**CLI.**

- `acadus-kb ideation new|list|show|edit|status|link|ground|fork|accept|drop`.

**Decided while building 2.**

- Evidence means containment: the quote, normalized with `util.normalize_for_match` (whitespace, case, quotes, dashes, ligatures), must occur inside one of the target's texts, each tried alone and never joined. A quote needs at least 4 words and 20 characters. There is no fuzzy ratio. Reason: a fuzzy match accepts a reworded quote as "text the target holds", and a joined text accepts a quote that spans two unrelated passages.
- Target texts: a claim's text and quote; a paper's claim texts and quotes, concept and challenge link quotes, and summary; a concept's definition and every paper link quote into it; a challenge's statement and stance quotes. A challenge `about` a concept and a concept-to-concept edge carry no quote in the index, so they add nothing. A slug that is both a concept and a challenge needs `target_kind` on the entry (an optional field, required when ambiguous); without it the check reports the ambiguity.
- The write rule: evidence and target checks are errors only for entries new or changed in the file being written (compared with the file on disk before the write), and the same holds for links. A full validation checks neither. An accepted entry whose target or quote has since gone is stale, and a link whose idea has gone is `missing: true`; `get` and `show` compute both on read, and nothing fails. The rendered body never depends on staleness. Reason: a re-card or a pull changes other files, and that must never block a core write.
- The gate enforces version history for a changed file with an earlier version on disk: the version never goes down, earlier `versions` entries are unchanged and only appended to, a new statement or type is exactly version + 1 with the old values appended last, and nothing else moves the version. In any file the `versions` numbers run 1 to version - 1, and `authors` has at least one entry. Reason: runs cite `<id>@<n>`, so a hand edit must not rewrite what version n said.
- Reads never raise for a layer. An upstream removed from the configuration, never pulled, or not available to the user makes the entry `verified: false` with a reason (not stale). Writes refuse an upstream that is not configured; `ideation ground` keeps an entry for a configured but unreadable layer with a warning. Reason: a read must work on a KB whose upstream list changed.
- Proposals: tools refuse a layer that is not `local` or configured, and check the whole patch against a JSON schema before filing, so a filed proposal can reach its applier. At acceptance, a configured layer that cannot be read leaves the proposal open with an error; `obsolete` is only for a gone target or a quote that no longer holds in a readable layer. An agent's `ideation-ground` never replaces a person's entry: identical is obsolete, different fails with a message. A person replaces with `ideation ground --replace`, and the result records who replaced which entry.
- Identity follows the core (`mappings.approver`): `--user`, `ACADUS_USER`, then the KB repository's git `user.email` except the `init` placeholder. A plain name is accepted only when given explicitly. Nothing found is an error; a login name is never recorded. Accepted grounding records `accepted_by` and `accepted_at`.
- Edges: only for accepted local grounding and idea links whose target is in the index at indexing time; the hook recomputes every idea's edges on each update, so an edge appears when its target arrives and goes when it leaves. `acadus-kb ideation check [ID]` re-checks accepted entries now (free, read-only). Hand edits are a person's own decision, and `check` shows what no longer holds.
- Index hook: removals run before insertions (a renamed file keeps its rows), and each file is indexed under its own savepoint, so a malformed file is skipped, reported with its name, and does not stop the others.
- `get` returns `grounding` (accepted entries only) and `suggested_grounding` separately, so an idea with only suggested entries still has `"grounding": []`. `grounded` is true when at least one accepted entry is not stale. The one wording is `No grounding yet.` (with the period); when every accepted entry is stale the note is `Every accepted grounding entry is stale.`
- The concepts an idea is about are derived: accepted grounding with relation `about`, on the concept or a sub-concept. There is no `concepts` field.
- The current version's time and author are `version_at` and `version_by`, so each `versions` entry says when and by whom that version was written. A person who changes a statement or type becomes an author.
- The tool argument for the title is `label` (the schema tidy drops `title`). `idea_suggest` also takes `session` and `turns`, and stores them in `sources` when given.
- `apply.approve` takes `edits`, laid over the patch before the applier runs and recorded as `applied.edits`; `ideation accept` uses it. The proposal file keeps the patch as it was filed.
- Writing commands do not commit to git: `proposals approve` writes through the Store and leaves the commit to the next sync or the person, and the ideation commands do the same.
- `ideation fork` copies the statement, title, and type unless given, and no grounding, since a changed statement may no longer be backed by the same quotes.
### Unit 3: the conversation

**Sessions.**

- A session is `sessions/<id>.md`: frontmatter with `session_id` (`session-<date>-<hash>`), `title`, `kind` (`chat` now; `transcript` and `group` in units 6 and 7), `participants` (`{id, name?}`), `created_at`, `turns`, and `suggested` (the ids of the proposals filed from it). The body is rendered from the turns, followed by a human-owned `## Notes`. Reason: a session is a record like any other, reviewable in git and openable in Obsidian.
- A turn is `{n, speaker, text, at}`, with `speaker` a person's id or `assistant`. Turns are append-only: a person's turn is never edited after it is stored, and a correction is a new turn. Reason: extracted items cite turns by number, so a turn's number and text must stay what they were when an item cited them.
- In a shared KB a session is visible to every reader of the KB, and the docs and the `session new` output say so. Private thinking belongs in a personal KB that subscribes to the shared one. Reason: the per-person overlay holds reading state and notes, not records; making whole sessions private per person would be a second storage path for one record type.

**A turn, step by step.**

1. The person's text is stored as a turn (Lock, Store, validation gate, commit) before any model call, so nothing said is lost when a call fails.
2. The reply: the ideation stage `ideation.converse` runs through the same engines as Ask (`claude -p` with the KB's MCP server, `codex exec`, or the harness), with the KB's read tools over every layer (subscriptions included) and the ideation read tools. Its system prompt (`prompts/ideation/converse.md`) asks it to draw out the person's questions, ideas, hypotheses, assumptions, and decisions, and to support, contest, or extend them with the KB's claims, citing claim ids, and to say plainly when the KB has nothing on a point. The reply is stored as an `assistant` turn.
3. The extraction: a structured call, stage `ideation.extract` with its own schema, over the new person turn (and the few before it for context), the session's existing ideas, and a fact pack of the records the reply's tool calls returned. It returns items (type, label, statement, turns) and grounding (target id, relation, quote). Code drops a grounding entry whose target is not in the fact pack or whose quote is not in the target's record, and drops an item whose turns are not person turns of this session. Each surviving item is filed as an `ideation-suggest` proposal with the session and turns. Reason: "grounded, never invented": the model cannot cite what it did not read, and the check that applies on acceptance applies already before filing.
4. A dropped suggestion is a rejected proposal, so the same item from the same turns is never suggested again.

**Why two calls and not one.** The reply streams to the person and uses tools freely; the extraction must be a strict structured output that code checks. Asking one call for both would weaken one or the other, and the engines that stream text (`claude -p`, `codex exec`) are not the structured-output path. Costs: two calls per turn; `ideation.turn_budget_usd` caps both together.

**Models.** `[ideation] model` and `effort` for `converse` (falling back to `provider.model_ask` and `effort_ask`, as Ask does), and `model_extract` and `effort_extract` for `extract` (falling back to `provider.model_light`). Reason: a conversation partner wants the Ask model; extraction is the kind of short structured call the light model serves.

**Grounding when new papers arrive.** An `after_sync` hook takes the papers the sync added, finds, lexically, the active ideas whose statements share terms with their claims, and, when `[ideation] recheck = true` (off by default, since it costs model calls), asks the light model about each candidate pair in batches, filing `ideation-ground` proposals for pairs it judges support, contest, or extend, with a quote checked against the claim. With `recheck` off it only lists the candidates in the sync summary, free. Reason: costs never rise without a setting.

**Stale grounding.** An accepted grounding whose target or quote later disappears (a re-card, a pull) is reported as stale on read and never fails validation. Reason: a sync must never be blocked by an idea, and a person decides what to do about it.

**Decided while building 3.**

- A session's id is `session-<UTC date>-<six characters>`, hashed from the title, the time, and the creator, and checked against the existing ids. Reason: readable in a link, and the date places it without opening it.
- The body of a session is the transcript with every line of a turn quoted (`> `), and the validator compares it with a fresh render, as for ideas. Reason: the body is split on `## ` headings, so a turn that starts a line with one (a person pasting markdown, a model's reply) would otherwise cut the file's sections.
- Turns, `suggested`, `session_id`, `kind`, and `created_at` are checked against the file on disk only by a write through the gate; a full validation checks numbering, schema, and the render, since it has no earlier file to compare with. Reason: the same rule as ideas ("checked when written"); history lives in git.
- Session nodes put the turn text in `nodes_fts.summary` and the human Notes in `notes`, so `search` finds a session by what was said. The edge `from-session` goes from the idea to the session and exists only when the session is indexed, like every other edge. Reason: one search path, no second index for conversations.
- The reply's model is `[ideation] model` and `effort` when set, else exactly what Ask uses on the engine in use (`model_synth` for `claude -p`, `model_ask` for the harness and `codex exec`). Reason: the stage declaration falls back to `model_ask`, but `claude -p` has always run Ask on `model_synth`, and a conversation should cost what an Ask costs until a person says otherwise.
- `ask.prepare` and `ask.run` carry the overrides (`system`, `tools`, `model`, `effort`, `budget_usd`) on the `Plan` and as arguments; `ask_args` and `codex_ask_args` take the same as keyword arguments. With none given every argument list is what it was. Reason: the three engines already share the plan, so one place threads an extension's prompt and tool list through all of them. The reply's budget is the turn budget where an engine can enforce one: the harness checks after each model turn (a final turn can overshoot), `claude -p` gets `--max-budget-usd`, and `codex exec` has no budget flag (`codex_ask_args` takes no budget; the run is limited by `web.ask_max_turns` and `web.ask_timeout_s`), so a codex reply can cost more than the cap and the extraction is then skipped.
- The re-check uses the extraction's keys (`model_extract`, `effort_extract`), not keys of its own. Reason: it is the same kind of call (short, structured, light model), and the key list stays at the eight the plan names.
- The reply's tools are `ask_tools_for(kb)`: the core read tools and the enabled extensions' Ask tools, `ideas` and `sessions` for ideation. `sessions` is a read tool, so Ask may read what is already visible to every reader; `session_say` and `session_new` write and are never offered. Reason: Ask is read-only by contract (1a enforces it).
- The fact pack's search is an OR over the person's most frequent significant words (at most 8, stopwords out), run raw over all layers. Reason: the core search ANDs every word, so a whole spoken turn matches nothing. Results of other kinds (ideas, sessions) are left out, since they are not grounding targets.
- The extraction also sees the suggestions of this session that are still open (`pending_suggestions`), beyond the ideas the spec lists. Reason: a person who has not yet accepted anything would otherwise get the same item suggested again on every turn that touches it; an identical patch is deduplicated, a reworded one is not.
- An extraction item whose `layer` is wrong is kept when its target is in the fact pack in exactly one layer, with that layer. A target that is in the pack in several layers needs the right one. Reason: the model sees the layer next to each record, but a slip on a one-layer target does not make the quote any less checkable.
- An item is dropped whole when it cites no turn or any turn that is not one of the person's turns in this session; it is not trimmed to the valid turns. Reason: the turns say where the words came from, and half-true provenance is worse than a dropped item.
- An item the person accepted earlier (same patch) is reported as such and not filed again, besides the core's rule for rejected ones. Reason: `file_proposal` only remembers rejections, and a second suggestion of an accepted idea would just duplicate it.
- A turn does not raise: validation of the person's turn, a reply failure, and an extraction failure are results (`status: failure` only when the reply is missing). A lock another writer holds is waited for (8 tries of 0.25 s) before the person's turn or the reply is written. Reason: a turn must not fail because a `mark` is mid-write, and the MCP server must not die on a model error.
- Each turn writes its own run log (`ideation say`), made unique when another turn started in the same second. Reason: `RunLog` names a file by second and process id, and one MCP process can run two turns in a second.
- The `after_sync` hook reads the provider through `providers.get_provider(kb)`, since a hook is not handed the sync's provider. Candidates need at least two shared significant terms (a plural `s` is stemmed), come from an in-memory FTS5 table over the new claims ranked by shared terms then BM25, skip ideas already grounded on the claim, and are capped at 20 pairs per sync. Only `draft` and `active` ideas are watched. Reason: one shared word is noise, and the cap keeps a large sync from costing a large re-check.
- The re-check files `ideation-ground` proposals only for `local` claims (new papers of this knowledge base). Reason: an upstream's new papers arrive by a pull, which is not a sync of this KB.
- `schemas` lists `session`, `extract`, and `recheck`, so they are copied into the KB beside `idea` and checked by `doctor`; `converse.schema.json` exists only so the stage has a version hash and is not copied. A KB that enabled ideation earlier gets the new files from `update-assets`, and the packaged copies are used until then. Reason: the extension machinery versions a stage by its prompt and schema, and a missing copy must never block a read.

**Decided after review of 3.**

- Server cost ceilings live in the core. `server/kbweb.force_provider` and the job runner mark a KB `server.forced` (and carry `server.ask_budget_ceiling` from `limits.ask_budget_usd`); `extensions.stage_model` and `stage_effort` then ignore an extension's own keys, `extensions.capped_budget` holds an extension's budget keys to the ceiling (the smaller wins), and `ask.prepare` never gives a forced KB's turn more than `web.ask_budget_usd`. Reason: a hosted KB must neither raise its own spend nor choose models, and every extension should get that without repeating it. The job runner gets the marker inside the existing `ACADUS_SERVER_PROVIDER` JSON, so the job environment has no new variable.
- A paid reply is kept: storing it waits up to `[ideation] reply_lock_wait_s` (120), then it goes to `.acadus-kb/ideation/pending/<session>.json` and the next write to the session (a `say`, `session show`) appends it first under the lock. Reason: the reply has been paid for and the lock holder is someone else's long write. The pending file is derived state outside git. `get` and the index do not flush it (a read does not take the writer lock); `get` reports `pending_replies`.
- Turn text is normalized to `\n` line endings and trimmed before it is stored, and a turn longer than `[ideation] max_turn_chars` (8000) is refused. Reason: a `\r` does not survive the YAML round trip, so the render would disagree with the frontmatter; and meeting transcripts have their own path in unit 6.
- `ask.run` takes an optional `report` dict that Ask does not pass. The harness fills in the cost spent (also by a failed run) and whether the model wrote any text; a CLI engine that died reports none. Reason: the cost of a failed reply must be logged, and the harness placeholder answer ("No answer was produced") must not be stored as a reply. A stop with no text is a failed reply: no assistant turn, no extraction.
- The sync's own `--budget-usd` reaches the `after_sync` hook through `RunLog.data["budget_usd"]`, set only when an enabled extension has that hook, so a plain KB's summary and run log are unchanged. The re-check spends at most what is left of it. Reason: the hook is handed the run log and not the sync's arguments, and a summary key would change every extension-enabled summary.
- One turn at a time per session: a lock file under `.acadus-kb/ideation/locks/` (a `Lock` subclass, so it is stale-pid aware). It is held for the whole turn, model calls included, which is why it is not the writer lock. Each assistant turn records `reply_to`, the person turn it answers; the validator requires it to name an earlier person turn.
- The fact pack is keyed by `(layer, kind, target)`; a slug that is a concept and a challenge puts both in. The extraction copies the record's `kind`, and filed grounding carries `target_kind` for concepts and challenges. Reason: the grounding check needs the kind to read the right record.
- The extraction is told the session's dropped suggestions, and code skips an item whose type and normalized statement equal one of them; the result lists it as skipped. Reason: a reworded label or a later turn made the same patch impossible to match, so the proposal machinery alone did not keep a dropped item dropped.
- `get` on a session returns each turn once (frontmatter without `turns`, no rendered transcript), the last `[ideation] get_turns` (40) with `truncated` and `total_turns`; the CLI `session show` returns all. Reason: the answer was several times the size of the record. The whole record stays readable as `kb://sessions/<id>.md`.
- The fact pack search runs per layer, so one failing layer is a note that names it and local still contributes; the best 8 results across layers are kept. `session_new` over MCP uses the same lock wait as a turn and says, on a shared KB, that every reader can read the session.
### Unit 4: web UI views

**Views.** One script, `ideation.js`, registered through `AcadusExt.register`, with two rail entries, Ideas and Sessions.

- `#/x/ideation/ideas`: the list, filtered by type, status, author, and "stale only", with each idea's accepted grounding count and a mark on ideas that have none.
- `#/x/ideation/idea/<id>`: the statement and type, the status (a control for those who may change it), the version history with each earlier statement, the grounding as a table (target linked to its record page in its layer, relation, the quote, who accepted it, and a stale or unverified mark with its reason), "No grounding yet." when there is none, idea links, the sessions and turns it came from, and the human `## Notes`. Editing the statement says before saving that it makes a new version.
- `#/x/ideation/sessions` and `#/x/ideation/session/<id>`: the conversation. Turns in order, an input box, the reply streamed as it is written (the same stream the Ask page reads), and under each person turn the suggestions it produced, each with Accept, Edit and accept, and Drop. A suggestion whose grounding was dropped says what was dropped and why.
- Suggestions also appear on the core Review page, since they are proposals, with a readable summary per ideation kind.

**Reason for one script and no build step:** the core UI is plain JavaScript with template strings; an extension view that looks and behaves like the rest needs the same helpers (`AcadusExt.ui`), not a framework.

**Streaming a turn.** `POST /api/x/ideation/say` starts the turn in the background and returns a stream id; the page reads `GET /api/stream/{id}` as Ask does. On the org server the stream is readable only by the person who started it, as for Ask. Reason: a turn takes as long as an Ask, and the core already has a stream for that.

**Roles for this unit.** Reading needs `reader`. Starting a session, saying something, accepting, editing, and dropping need `contributor`. Unit 5 narrows edits and acceptance in shared KBs (authors, session participants, maintainers) and the routes call the same operations, so the check moves with them.

**Decided while building 4.**

- The turn stream is the core's stream. `Hub.push` ends an item at a `done`, `result`, or `error` event, which the reply's own end (`result`, or `error`) would trigger before the extraction ran, so the route renames those events of the reply to `reply_result` and `reply_error`, and the `ideation` event carries `final: true`, a new way for a Hub item to end. Reason: the page needs the reply's end and the turn's end as two events, and the flag is a one-line change that leaves every core run as it was.
- A route that streams a run calls `env.start_run(request, kind, run)`, and a route that wrote calls `env.wrote(request, message)`. `LocalEnv` runs the thread in the Hub and `wrote` does nothing; `HostedEnv.start_run` requires the server's model key, takes a `jobs.max_concurrent_asks` slot, and puts `owner` and `kb_id` on the Hub item, so the existing stream route (owner only, a maintainer included) applies unchanged; `HostedEnv.wrote` commits the record folders through `hosting.commit_changes` and writes an `ext.write` audit row with the message (ids only, never text). Reason: a third-party extension needs the same two hooks, and the org server must commit what an in-process write changes so the snapshot and export carry it.
- A turn's drops and notes are written to `.acadus-kb/ideation/turns/<session>.json` after the turn (derived state outside git, like `pending/`), because nothing recorded them and the session page should show why a suggestion lost its grounding after a reload. A turn made on another machine has no entry, and the page then shows no drops for it. Reason: the session file must not change shape for a display need, and a run log is keyed by time and scanning every log for one turn is slow.
- A suggestion is shown under the last person turn it cites. The extraction runs on the new turn, which it usually cites, and a suggestion that cites only earlier turns belongs next to those words. One that cites no person turn would be at the end of the thread. Reason: the patch carries `turns` and nothing says which turn's extraction filed it.
- The extension's stylesheet is a file of its package that `ideation.js` links when it loads (`x/ideation/ideation.css`). The mechanism has no stylesheet declaration and needs none: the file is served as an asset, and the server's page policy allows same-origin styles. Reason: no change to `index_html` for a plain KB, and an external extension can do the same.
- `AcadusExt.ui` gained `md`, `inline`, `answerHtml`, `href`, `layerTag`, `quote`, `usd`, `paperShort`, `labelOf`, and `kindOf`, `api` gained `run` and `stream`, and `register` takes `proposals: {kind: render(p)}`. The Review page calls the registered renderer in the place the core kinds render theirs and shows nothing there for any other kind, so the core kinds render byte for byte as before (the harness test checks a throwing renderer and a kind with none). Reason: the Review page already switches on the kind in one place, and an extension's kinds are prefixed with its name.
- Notes of an idea and of a session are set through `ops.set_notes` and `sessions.set_notes`, through the gate, with no change to `updated_at`, the version, or the turns. Reason: notes are the person's own text and the validator compares the machine-owned sections only.
- The route `say` checks the text, the session, and a turn in progress before it starts the background run, so those answer 400 at once; anything later is the `ideation` event's `status` and `error`. A reply failure ends the stream with an `ideation` event of `status: failure`, never with no end event. Reason: the page can show a refused turn in place and needs the stream to end either way.
- `GET /sessions/<id>` returns every turn, where the `get` tool returns the last `[ideation] get_turns`; it adds each suggestion's patch and decision, `turn_records`, `in_progress` (the turn lock names a live process), and `shared`. Reason: the page renders the whole conversation, and the tool's cap protects a model's context.
- Layer badges appear in the grounding table once any entry is from an upstream, and the quote column and the stale and unverified marks carry the same words as `get`. The page has no form for adding grounding or links: those need a target id and a quote that code checks, and the command line and a conversation already produce them. The routes exist for both. Reason: a form that asks a person to paste a verbatim quote is worse than the command that does the check and says why it fails.
- The idea page has a Results section only when the record has `results`, an empty hook for unit 8.
- A page that finds a turn in progress started elsewhere polls the session every three seconds (at most 100 times) and draws it again when the turn ends. Reason: the input is disabled meanwhile, and a person should not have to reload.
- Accept, Edit and accept, and Drop need `contributor`, as the CLI and the tools do; unit 5 narrows them in the operations they call. The generic Approve on the Review page stays `maintainer`, as for every proposal.

**Decided after review of 4.**

- Ids in URLs and attributes: the core `href` decides "claim" only from `<paper id>#c<digits>` and encodes both parts, every URL `ideation.js` builds encodes its values, and grounding `target` is held to an id pattern when a proposal is filed. `ProposalKind` gained an optional `check(patch)`, which `propose` runs, so the pattern holds for agents that skip `idea_suggest`. Reason: a hostile id in a hand-written proposal file must be inert text on every page.
- The turn lock records a per-process random token (`Lock` writes an optional `extra` dict) and is stale when its pid is gone, when the same pid carries another token, or when it is older than `web.ask_timeout_s` plus 60 s. Reason: a restart can reuse a pid, and a hung turn must not lock a session for good. `api.stream` and `api.run` take an optional `onLost`, called when a stream closes without its end event; the page then says the turn was interrupted and reloads the session.
- `converse.turn` failures carry `stored`, whether the person's turn was written. The page reloads from the server and, when nothing was stored, puts the text back in the box.
- The ideas list computes `stale` for each row it returns (`list_ideas(with_stale=True)`, bounded by the list limit, non-strict check).
- A hosted turn audits `model` and `cost_usd` with the message, never the text. `start_run` refuses the reserved meta keys, and `Hub.new` lets meta set nothing that the item itself defines.
- `register` keeps only proposal kinds that start with `<name>-` (others are dropped with a console warning), and the core evidence list drops `kind: "result"` items only for proposals an extension renders; a core kind lists its evidence as before.
- The turns file keeps only what every reader of a shared KB may see: what was filed and what was dropped or skipped with code-written reasons, and the cost. Notes and error text (provider and layer exception messages) go to the live event for the person who ran the turn only.
- Notes routes refuse text over `NOTES_MAX` (now defined in `web.py`, which `kbweb` reads) with a 400.

### Unit 8: provenance

**A stable knowledge base identifier (settles the fifth open question, with the link format below).**

- `[kb] id` in `acadus-kb.toml`: `kb-` and 26 characters of Crockford base32 from 128 random bits, for example `kb-01jb3k9x4q8m2r7t5v6w0y1z2a`. It names the knowledge base, never its folder, server, or slug, so it survives a move, a rename, a clone onto the org server, and an export.
- It is written only when something needs it: `acadus-kb extensions enable ideation`, or `acadus-kb id --create`. `acadus-kb id` prints it. A KB that never enables ideation never gets one, so its config stays as it is. Reason: the byte-for-byte rule.
- A copy of a folder carries the same id. `acadus-kb id --reset` gives a fork its own, and `doctor` warns when two configured upstreams report the same id. Reason: an id that changes on its own would break every link to it; telling a fork from a move is a person's call.
- The org server's snapshot carries the config, so a mirror knows its upstream's id; `upstreams` lists it.

**Links between runs and ideas.**

- An idea version is named across systems as `acadus-kb:<kb id>/<idea id>@<n>`. Inside one KB the short form `<idea id>@<n>` stays valid.
- A plugin run is named as `acadus:<project>/<producer id>/<run id>`, where `<project>` is the name the plugin's project declares and `<run id>` is the run record's file prefix (see unit 9).
- Neither side owns the other: the plugin stores which idea version a producer tests, and the knowledge base stores what a result means. Each holds the other's id, never a copy of its record.

**Results.**

- `results/<id>.md`: `result_id` (`result-<slug>-<hash>`), `tests` (an idea version reference, required), `outcome` (`supports`, `contradicts`, `mixed`, `inconclusive`), `statement` (what the result shows, written by a person), `runs`, `authors`, `created_at`, a rendered body, and `## Notes`.
- Each run entry copies what makes the result checkable without the project: the run reference, the producer id, the run's exit code and time, the artifacts with their kind, path, and output hash, and the producer's fingerprint as it was after the run (inputs hash, outputs hash per artifact, commit, time, and whether the tree was dirty). Reason: the plan asks that a result stay checkable without the project; with the fingerprint, anyone holding the project at that commit can rerun and compare hashes.
- A result can cite several runs (seeds, configurations), and a run can back several results.
- The validator checks that the idea and its version exist, that the outcome is one of the four, and that each run entry has a run reference and a fingerprint with a commit. A dirty fingerprint is allowed and shown as such.
- Recording a result files an `ideation-status` proposal: an idea in draft or active moves to tested; `contradicts` on a tested idea proposes revised. A person decides. Reason: machines propose, humans decide.
- Index: node kind `result`, edges result to idea (`tests`), so the trajectory and `neighbors` reach results.

**Trajectory.**

- `acadus-kb ideation trajectory IDEA` and the `trajectory` tool: the literature the idea is grounded on, its sessions and turns, its versions, the ideas it was derived from and the ideas derived from it, its results with their runs, and the ideas that supersede it, in time order. The web view comes with it.

**Input from the plugin.**

- `acadus-kb ideation result add --tests IDEA@N --outcome ... --statement ... --run FILE` takes a JSON run export (unit 9's format), checks it, and writes the result. The same through an MCP tool `result_record` (contributor), so the plugin's agent tools can call it.

**Decided while building 8.**

- The id is 128 random bits written as 26 Crockford base32 characters (130 bits, so the first character is 0 to 7), lower case, with `kb-` in front. `kbid.ensure` writes it through `tomledit.set_value`, so every other byte of `acadus-kb.toml` stays. `ensure` never replaces a malformed id (it refuses and names `--reset`), and `get` returns what the file holds so `doctor` and `id` can show a malformed one. Reason: an id that changes on its own would break every link to it.
- Ideation's enable path uses a new optional `Extension.on_enable(kb)` hook, called by `extensions enable` after the config edit and the asset copy, inside the same lock. 1a gave extensions no such hook. A hook that raises is reported and returned under `on_enable.error`; it does not undo the enable. Reason: an extension's own setup must not leave the config half written, and a person can fix the cause and run `id --create`.
- A KB that enabled ideation before this unit has no id until `acadus-kb id --create`. Results work without an id (the short form of every link); an export that names a KB id is refused until the KB has that id. Reason: nothing may write an id behind a person's back.
- Upstream ids: `pull` records the mirror config's `[kb] id` in `.acadus-kb/upstreams/<name>.json` and `status` adds an `id` key only when there is one; on a server that reads an upstream in place the id comes from that KB's config. `doctor` adds a `kb id` check only when there is something to say (a malformed id, or a duplicate). Reason: the output for a KB and upstreams without ids is unchanged.
- The run export's `tests` entry may name a KB. When an export lists several KBs, the entries for others are ignored; the export is refused only when every entry names another KB. Reason: one run may test ideas in several KBs, and refusing it for that would be hostile; a run that is for nobody here is the mistake worth catching.
- `in_git: false` lives in the export's `run` object and in the result's run entry. A null `producedAtCommit` is accepted only with `producedDirty: true` or `in_git: false`. Reason: the brief's rule ("null only when dirty or the project is not in git") needs the plugin to say which, and the fingerprint's own fields do not.
- `reproducible` is true only for a run from a clean tree at a recorded commit. A dirty run with a commit says "produced with uncommitted changes on top of commit X" and is not reproducible from the commit alone; a run with no commit says "Not reproducible from a commit". Reason: both are allowed and shown, as the plan asks, and the note tells a reader what to expect.
- The interpreter path of `env_signature` is not copied into a result. Reason: it names a person's machine and is useless to a reader; the Python version and the dependency hash say what matters.
- A result's body depends on its frontmatter alone (like ideas and sessions). Whether its idea still exists is computed on read: `orphaned` with a reason, in `result list`, `result show`, `get`, and the idea's results. The gate checks the idea version only for a result that is new or changed against the file on disk. A result with a statement that starts a line with `## ` is refused. Reason: the same stale rule as grounding, and a re-index or a deleted idea file must never block a core write.
- `tests` is stored in the short form; links are rendered long (`ref`, `tests_ref`) when the KB has an id. Reason: the id may be reset on a fork, and a stored long form would then point at a KB that is not this one.
- A result needs at least one run in the schema, the CLI, and the tool. Reason: a result with no run cites nothing a person could check; a thought without a run belongs in an idea's notes.
- Status proposals use the `ideation-status` kind with the result's id in the patch (see "Decided after review of 8").
- The status rule looks at the idea's current status and the result's outcome only, not at which version the result tested; when that version is not the current one, the rationale says so. Reason: the plan states the rule on status and outcome, and a person reads the rationale before approving.
- `result_record` takes `tests` as a required string that may be empty (the exports then say which idea version). Reason: the tool schema keeps the four arguments the plan names, and an empty string needs no optional-argument ordering.
- The trajectory orders events by time, then by kind (versions, grounding, sessions, related ideas, results, status), then by id. A related idea's time is the time that idea was created, since links carry no time. `depends-on` is not followed. Cycles are cut by a visited set. Events of one second sort by id, not by the order they were written.
- Index version 4 adds the table `ideation_results`; an existing KB rebuilds the extension's rows on the next update. A result file that cannot be indexed is skipped under its own savepoint and reported by file name.

**Decided after review of 8.**

- Evidence kinds belong to extensions. `Extension.evidence_kinds` is `{kind: check(kb, store, item) -> error or None}`. The validator looks up an evidence item with no `kind`, or `paper`, as a paper exactly as before (a core-only KB validates byte for byte as it did), hands a kind that an enabled extension registered to that check (ideation's `result` requires the result to exist), and refuses any other kind. Reason: the first version skipped the paper check for any `kind`, and `propose` passes evidence through, so an agent could cite a nonexistent paper.
- Failed runs. `acadus-run/1` carries `run.timed_out` and `run.cancelled` (the names of `RunRecord`'s `timed_out` and `cancelled`). A run with a nonzero exit code, a timeout, or a cancellation is refused unless `--allow-failed-runs` (tool: `allow_failed_runs: true`); it is then stored with `failed: true` (and `timed_out` or `cancelled` when true), shown as failed, and a result with any failed run files no status proposal. The validator requires `failed` to be true exactly then. Reason: a crashed run must not read as evidence by default, and a person may still want to record that a run failed.
- Commits are full object ids (40 lower-case hex, or 64 for SHA-256); `in_git: false` with a commit is refused. Reason: a seven-character prefix is not stable (it can become ambiguous), and a rerun must find exactly one commit.
- Each result has its own status proposal: the result id is the optional key `result` of the `ideation-status` patch, so the patch differs per result and a rejection of one never suppresses another. The applier marks a proposal obsolete when the idea already has the target status. The CLI says "Filed" only when it filed one. Reason: the patch-equality rule of the proposal machinery was suppressing every later result after one rejection.
- The id reaches git. `id --create`, `id --reset`, and ideation's `on_enable` commit `acadus-kb.toml` alone (`git commit --only`) when it is tracked and had no other uncommitted change before the write, with the message "Give this knowledge base a stable id" or "... a new stable id". For `extensions enable` the "before" is taken before its own `[extensions]` edit, so that commit also carries that line. Otherwise the output says to commit the file. A KB outside git says nothing. Reason: mirrors, the org server, and clones read the committed config, so an uncommitted id links to nothing.
- The trajectory finds results through the idea's results by their `tests` field, as `results_of` does, so a file whose name does not match its `result_id` still appears. `list_results` returns `orphaned_reason`. Related ideas are found with one visited set across both directions, so each idea appears once, with `relations` listing every relation that connects it to the idea it was reached from.
- Export sanity: an artifact `path`, `producer.script`, and each of `producer.inputs` must be relative with forward slashes and no `..`; every `outputsHash` key must be a declared artifact. Each output hash is stored once, in `fingerprint.outputs_hash`; the artifact entries carry no hash, and the body table reads it from the fingerprint. The validator applies the same rules to a result file. Reason: one source for a hash cannot disagree with itself.
- Each run entry keeps `script` and `inputs`, so a reader can tell what ran.
- `tomledit.set_value` keeps CRLF line endings, and raises `UnsafeEdit` for a table declared as an inline table, with dotted keys, or with a spaced or quoted header. `kbid` turns that into a message that prints the id and says to add `id = "..."` under `[kb]` by hand; `extensions enable` does the same for `[extensions]`. Config files are read and written as bytes so CRLF survives.
- The upstream id is read from the mirror's own `acadus-kb.toml` at status time, so an unchanged pull shows it; the pull no longer records it in the status file. On a server that reads an upstream in place it still comes from that KB's config.
- The export has a JSON Schema, `schema/run-export.schema.json` (listed in the extension's `schemas`, so it is copied to `schema/ideation/`). Every export is validated against it before mapping, and the error names the field. It allows keys it does not name (the plugin's whole `Producer` may be dumped), caps a file at 1 MB, and fixes the artifact kinds to `figure` and `value`. Absent keys mean the Kotlin defaults, applied explicitly: `exit_code` 0, `producedDirty`, `timed_out`, `cancelled` false, `in_git` true.

**What the plugin needs to do (for unit 9).**

The plugin writes the export and keeps the ids that tie a run to an idea version. acadus-kb reads `acadus-run/1` as documented in `docs/ideation.md` ("The run export format") and as `run-export.schema.json` says.

Which names go where. The export file is JSON with three kinds of naming:
- `producer` uses the manifest's names (`id`, `script`, `inputs`, `artifacts[]` with `id`, `kind`, `path`, optional `selector` and `format`), copied from `Producer`.
- `run` uses the run record's own names, unchanged: `run_id`, `exit_code`, `timestamp`, `duration_ms`, `env_signature` (`python_version`, `interpreter_path`, `deps_hash`), `timed_out`, `cancelled`; plus `in_git` (false when the project is not under git). These are the snake_case `@SerialName`s `RunRecord` already writes, so the plugin copies the run record's fields without renaming them.
- `fingerprint` uses `Fingerprint`'s camelCase names (`producerId`, `inputsHash`, `outputsHash`, `producedAtCommit`, `producedAtIso`, `producedDirty`), exactly as `graph.json` writes them.
- Top level: `format` (`acadus-run/1`), `project`, `tests`.

1. **A stable run id.** `RunRecord` has none, but `ExecutionService.writeRunRecord` already makes a unique file prefix, `<producer id>-<UTC time to the millisecond>` (`uniqueRunPrefix`). Store it in the run record as `run_id` (and keep it as the file prefix), so `acadus:<project>/<producer id>/<run id>` is stable and unique per producer.
2. **The commit and the dirty flag on the run record.** `Fingerprint` has `producedAtCommit`, `producedAtIso`, and `producedDirty`, but they live in `graph.json` and the next run of the producer overwrites them. At the end of each run, write into the run record the fingerprint as it was after that run (`inputs_hash`, `outputs_hash`, `produced_at_commit`, `produced_at`, `produced_dirty`), so the export of an earlier run is still true. The export file maps those to the camelCase `fingerprint` object.
3. **The full commit id.** `VcsProvenanceService` truncates the commit to seven characters; the export needs the full object id (`git rev-parse HEAD`: 40 hex characters, or 64 in a SHA-256 repository), lower case. An abbreviated id is refused. When there is no commit (the project is not under git), write `producedAtCommit: null` and `run.in_git: false`; for a dirty tree write the commit and `producedDirty: true` (null with `producedDirty: true` is also accepted when no commit exists yet).
4. **Failed runs.** Copy `exit_code`, `timed_out`, and `cancelled` from the run record. A Kotlin serializer with `encodeDefaults = false` may leave out `exit_code` 0 and the false booleans; that is fine, absent means those defaults. Failed runs are refused by acadus-kb unless the person allows them.
5. **The project name.** `project` is the name the plugin's project declares (the manifest's, or the folder name), 1 to 128 characters of letters, digits, and `. _ : + -`, starting with a letter or digit.
6. **Paths.** `producer.script`, `producer.inputs`, and each artifact `path` are relative to the project root, with forward slashes, no leading `/`, no drive letter, and no `..`. Every key of `outputsHash` is a declared artifact id.
7. **The producer's `tests` declaration in its manifest.** Add an optional `tests` list to `Producer`: `[{"kb": "<kb id>", "idea": "<idea id>", "version": <n>}]` (`kb` is the knowledge base's id from `acadus-kb id`, and may be null). The plugin copies it into the export's `tests`. A producer with no declaration exports an empty `tests`, and the person gives `--tests` when recording.
8. **The export file.** An action on a finished run (and a command the plugin's agent tools can call) writes one JSON file, at most 1 MB, to `.acadus/exports/<run id>.json`. The full example is in `docs/ideation.md`.
9. **Recording.** The person (or the plugin's agent through the MCP tool `result_record`) runs `acadus-kb ideation result add --run <export file> --outcome ... --statement ...`. The plugin never writes into the knowledge base and acadus-kb never reads the project: each side holds the other's id.
10. **Out of scope on the plugin side:** the outcome and the statement (a person writes them), the status of an idea (acadus-kb proposes, a person decides), and any copy of the idea's text.
### Unit 5: sharing

**Personal and group knowledge bases.** A personal KB holds a person's private ideas and sessions. A group's ideas live in a shared KB with ideation enabled, on the org server or in a shared folder. An ideation-only personal KB subscribes to literature KBs and to the group's KB as upstreams, and reads their papers and ideas through layers.

**Who edits a shared idea (settles the second open question).**

- In a personal KB its owner does everything, as today.
- In a shared KB, an idea's authors and the KB's maintainers edit it directly: statement, type, title, status, grounding, links, notes. Any other contributor files an `ideation-edit` proposal (the changed fields, with a rationale), which an author or a maintainer accepts or drops; accepting makes the proposer an author. Readers read. Reason: the people who own an idea should not need permission to refine it, and a teammate's change to someone else's idea is a judgment call for its authors, the same rule the KB applies to every judgment call.
- A suggestion from a session may be accepted or dropped by anyone who spoke in that session, or by a maintainer. A suggestion with no session (an agent's, a recheck's) by a maintainer, or, for grounding on an existing idea, by that idea's authors. Reason: the people in a conversation decide what came out of it.

**Several authors and who said what.**

- `authors` is a list; each entry gains `since` (the time they became an author) and `how` (`created`, `accepted`, `edited`, `contributed`). The person who accepts a suggestion becomes an author, and so do the speakers of the turns it cites. Reason: an idea drawn out of a conversation belongs to the people who said it, and accepting it is authorship too.
- Every version entry keeps `by`, so who wrote each statement stays visible.

**Contributing an idea from a personal KB to a group KB.**

- `acadus-kb ideation contribute IDEA --to UPSTREAM [--plan]`, and the same from the web UI and MCP. It sends the type, title, current statement, its earlier versions, its authors, and the grounding that the group KB can check: entries on the upstream's own records become `local` there; entries on records of this KB or of a third KB are listed in the plan and left out. Sessions, notes, and turn text are never sent; an idea's `sources` become a note that it came from a conversation in the contributor's KB. Reason: the same privacy rule as paper contributions, where nothing personal leaves without a flag.
- It arrives as an `ideation-contribute` proposal through the core contribution path (checked by the same sanitizer rules, refused for personal state), which a maintainer of the group KB approves or rejects. Approving creates a new idea there, with `contributed_by`, `contributed_at`, and `contributed_from` (the sender's `acadus-kb:<kb id>/<idea id>@<n>`), and a `derived-from` link back is recorded on the contributor's side after their next pull. The core gains a seam for this: an extension can declare contribution kinds with their own payload check, filer, and applier, used by `contribute`, by the server's `/api/contributions`, and by folder upstreams.

**Reading a group's ideas.**

- A snapshot carries an enabled extension's public record folders (`ideas/`, `sessions/`, `results/`), and a mirror keeps them when this KB has the extension installed. The `ideas` tool and the ideation views take a `layer`, and `get` reaches an upstream's idea, as for papers.

#### Decided while building 5a

- One permission function, `ideation.sharing.may(kb, actor, role, action, idea=None, proposal=None)`, returns `(allowed, reason)`; `check` raises the reason as a `KBError`. The actions are `create_idea`, `create_session`, `say`, the edit actions on an idea (`edit`, `status`, `ground`, `unground`, `link`, `notes`), and `accept` and `drop` on a proposal. A personal KB, or a role of `None`, allows everything. Reason: one place holds the table, so a surface cannot drift from it.
- The role is known where the core already knows it: the web routes read `env.role` (the org server's `HostedEnv` has it, the local app has none), and the tools read `ctx.role`. The CLI on a folder has no role and treats the person as a maintainer, since a folder shared through git has no way to tell people apart. Appliers run inside the core's `approve`, which carries no role, so the check sits at the call sites (the routes and commands that call `approve` and `reject`), not in the appliers. The core's `proposals approve` stays maintainer-only on the server.
- The refusal of a direct edit by a contributor files the proposal on the web route (`status: filed`, with the reason in the note). Editing statement, type, title, status, and links can be proposed; grounding and notes on someone else's idea are refused outright, since `ideation-edit` carries neither (an agent can still file `idea_ground`). Reason: the patch kind in the plan lists exactly the fields that a teammate's change can mean.
- Forking is creation, so a contributor may fork any idea; the plan listed "fork-from" among the edits only an author may make, but a fork writes a new idea and touches nothing of the original. Flip `fork` to an `EDIT` action in `sharing.py` and the route's gate if that is unwanted.
- `idea_edit` is a new MCP tool that always files, whoever calls it. Reason: an agent never changes an idea (the plan's principle), and the MCP surface had no edit tool to guard.
- The proposer of an `ideation-edit` is the proposal's `created_by`, which the filing code sets to the acting person (not the transport name `mcp`). An edit proposal needs `base_version` only for the statement and type, the fields that move the version; a title, status, or link change still applies after the idea has moved on, and is obsolete only when it already holds.
- Authors: `author(who, how, since)`; the schema gains optional `since` and `how` (the core's additive schema merge lets an older KB copy accept them). Uniqueness by id is checked case-insensitively by the validator. A person who is both acceptor and cited speaker is listed once, as `spoke`. Accepting grounding or a status proposal does not make anyone an author.
- Speakers of cited turns only become authors for turns the suggestion names; deciding a suggestion needs only having spoken anywhere in the session. Reason: authorship follows what an idea draws on, and a decision follows who took part.
- Existing tests that compared `authors` with bare `{id}` entries now compare ids, and two tests that expected the tool list and proposal kinds were extended. No existing test encoded "any contributor may edit anything on a shared KB", since the CLI and local app had no roles.

Review fixes to 5a:

- Deciding a session suggestion: a person turn numbered at or before the highest turn the suggestion cites, by the actor, or a maintainer. Reason: whoever was in the conversation when the idea came up decides it; a later arrival did not take part. A suggestion counts as the session's only when the session's `suggested` lists it; `idea_suggest` and `propose` check that the acting person spoke every cited turn and append it under the filing lock (`ProposalKind.on_file`, a new optional core hook called with the store, the proposal, and the actor). Reason: a speaker rule that anyone can satisfy by naming a session is no rule.
- A filer that is not a person (the machine sources `mcp`, `ask`, `pipeline`, `ideation-extract`, `ideation-recheck`, or a name without `@` that is neither an author nor a participant here) is never an author. The acceptor is the version's `by` and an author (`accepted`), and the source stays in `suggested_by` or the decision's `proposed_by`.
- `file_edit` runs the applier's checks first (link targets, links to remove, no-op), drops fields that already hold, and records `base` (the current value of each field changed). Acceptance compares base values; `moved_fields` serves the applier and the idea page.
- Actions added to `may`: `record-result` (any contributor; authors still decide the status it proposes), `session-notes` (speakers and maintainers), `map-authors` (maintainers). A proposal's filer may drop their own `ideation-suggest` or `ideation-edit`, recorded as "withdrawn by". The web has no result write route, so only the CLI and `result_record` needed the gate.
- `ideation authors map OLD NEW [--plan]` rewrites ids through the Store. The validator relaxes two history rules for that one write only: earlier `versions` entries and `version_by` may change `by`, and earlier session turns may change `speaker`. The switch is `store.ideation_renaming`, set by `authors.map_ids` on the store it rewrites through and read by the ideation check (`check._renaming`), so the core Validator's signature is unchanged (the core's own pattern is `Validator(converting=True)` for `kind set`). Every other write, including a hand edit and the next write after a map, is held to the strict comparisons; a test covers each. Reason: those rules protect what was said and written, and only the hand-over should rename who said it.

### Decided while building 5b

**The core seam.** `Extension.contribution_kinds` maps a name to a `ContributionKind(build, sanitize, file, kind, item, title, followup)`. A payload is `{format, kind, extension, body}`; the envelope is the only thing the core fixes. `contributions.sanitize` runs the core's refusals first (personal state at any depth, the `## Notes` heading, text and payload size caps), then the envelope schema, then the extension's `sanitize(body)`, and only when the receiving KB enables the extension (an unknown or disabled extension is a 400 that does not echo the name into the audit log). The proposal patch is `{contributor, extension, contribution, body}`, so `payload_of(patch)` rebuilds the payload and approving re-checks it, as for papers. The proposal kind is the extension's own (`ideation-contribute`), declared with `agent_may_file=False`; extension validation refuses a contribution kind whose proposal kind is fileable through `propose`. Contribution kind names are at most 16 characters, since the server's `contributions.kind` column is 16 wide. Reason: one seam serves `contribute`, a folder upstream, `/api/contributions`, and the hosted `/api/contribute`, and nothing in the privacy rule depends on the extension remembering to apply it.

**Sending.** `contribute.contribute_extension(kb, extension, kind, ref, to, plan, user)` reuses the transport of a paper (token to `POST <url>/api/contributions`, or `receive` into the folder under its lock) and the local `contributions.json`; the log entry also records the extension and the version sent. The core CLI command `contribute` is unchanged for core kinds. The `LocalEnv` and the hosted env each gain `contribute_extension(request, extension, kind, ref, to, plan)` so an extension's web route can send without importing server code; the hosted one calls `server/contrib.from_hosted`, which now accepts an enabled extension's kind.

**What an idea sends.** Type, title, current statement with its version, time, and author, every earlier version, authors as ids, and the accepted grounding whose layer is the upstream's name (it becomes `local` at the receiver). `origin` is `{kb, idea, version}` and `conversation: true` replaces `sources`; the receiver turns that into a line in the new idea's notes. The notes are the receiver's own, so a contributed idea's notes say where it came from and nothing else. Reason: the receiver cannot check anything about the contributor's session, and a statement of where an idea came from is the part that stays true without it.

**Approving.** A new draft idea with a fresh id (seeded by the proposal id) and the versions as sent, so its version is the one sent; `ops.import_idea` is the one writer. Authors are those sent plus the contributor, with `{id}` only (5a adds `since` and `how`). Each grounding entry goes through `Grounder.check` against the receiver's records, and entries that fail go to `grounding_dropped` in the decision; accepted entries carry the approving maintainer as `accepted_by`. Filing is a no-op when an idea here already has the same `contributed_from` from the same contributor (a newer version has a different reference and is allowed), and the extension's `file` says so through `{"status": "no-op", ...}`. Reason: a contribution creates and a person decides; a second copy of the same version helps no one.

**Links may name a layer (settles the follow-up).** A link gains an optional `layer`, an upstream name; without it a link is local, so every existing link is unchanged. The validator checks that the layer is one of the KB's upstreams for a new link and leaves the existence of the idea unchecked (a mirror may not hold it yet, or may be gone), `view.idea_view` resolves it through the layer's mirror and shows `missing` when it cannot, the rendered body writes `` `<layer>:<id>` `` instead of a wikilink, and the index writes no edge for it (the edge table has no layer). The relation is `contributed-as`, where the plan said `derived-from`: `derived-from` means a fork of an idea of this KB, which the trajectory follows, and this link says the same idea now also lives in a group KB, so the trajectory leaves it out. The link carries `version` (the version sent, which is also the new idea's version) and is written after a pull once the mirror holds the new idea; until then the pull says it is waiting.

**Reading.** The server snapshot already carries every folder that is not private, so no server change was needed; the mirror is what filtered it. A mirror now keeps the public record folders of every installed extension (installed, not enabled: the files are harmless and a later enable needs them), never a private folder of any installed extension, in the folder snapshot and the `git archive` path alike. A pull records a signature of the extra folders in the mirror's meta (`keep`, only when an extension adds any), so installing an extension later makes the next pull fetch again instead of answering "unchanged". The mirror's index runs the extension hook through the mirror's own `acadus-kb.toml`, which the pull keeps, so the pulling KB does not need the extension enabled. `get` on an upstream idea goes through `layered.get`, which marks the mirror KB with `layer_name` (`layered.as_layer`); the ideation getter reads that to show the upstream as the layer of grounding on the upstream's own records (`local` inside the upstream). An entry on a third layer inside an upstream's idea is shown as `<upstream>/<layer>`, since that name is relative to the upstream's configuration. `ideas` and the web list take `layer` and return `layer` on each row only when the KB has upstreams, so a KB without them gets the same output as before.

**Review fixes.** (1) A mirror of a personal KB no longer publishes its owner's private ideation content: `Extension.strip_personal(rel, text)` is called by `upstreams._strip_personal_state` for the record folders of every installed extension when the upstream is personal (`None` removes the file, a hook that raises removes the file too). Ideation removes `sessions/`, empties an idea's `## Notes`, drops suggested grounding, and leaves results; a shared upstream is untouched. Reason: the same rule as paper notes, and a sender's conversation is the clearest case of what a subscriber was never meant to read. (2) The server's `contributions.item` (200) and `title` (1000) widths are enforced by the core for every extension kind on every path, and ideation's `origin.idea` has a `maxLength` (320, the longest id a 300-character title gives). (3) The follow-up treats an existing link with the same idea, relation, and layer as the link (`ops.link_contributed` sets its version when missing), so a pull can repeat. `result_of` now includes the `version` of the new idea so a hosted KB, which keeps no log, can version the link. (4) Only `contributed-as` may name a layer; the writer and the validator refuse any other relation with one. (5) The idea page of an upstream's idea says "a conversation in <layer>" instead of linking a session that is not in this KB, marks derived-from and other link chips with their layer, and shows grounding on a third layer (`<upstream>/<layer>`) as plain text. (6) Hosted KBs: `hosted_mappings` runs each extension kind's `followup` for approved contributions, from the DB rows, on the hosted Pull. The local web Pull runs `acadus-kb pull`, whose `after_pull` already runs them. (7) `contribute` asks `sharing.may` like every write: contributing an idea needs its authors or a maintainer (the `contribute` action, in `sharing.EDIT`), in the CLI, the MCP tool, and the web route (a plan is a read and is not gated); deciding an `ideation-contribute` proposal is a maintainer's, as for every kind `may` does not name. The first pull after upgrading fetches each mirror again (its recorded `keep` signature differs from none), and that is kept on purpose.

**Not done.** Nothing known.

### Unit 6: meeting transcripts

**Where a transcript lives (settles the third open question).**

- A transcript is imported into `transcripts/<id>/` (a private folder of the ideation extension): the raw file as given, and `review.json` with the speaker mapping and the redactions so far. A private folder is git-ignored, hidden from the index, and never in a snapshot, an export, an MCP resource, or a core route (1b), so nothing of the raw transcript is published by importing it.
- Only a published transcript reaches the records: `ideation transcript publish` writes a session of kind `transcript` from the reviewed turns, and deletes the raw folder unless `--keep-raw`. Reason: committing is publishing to every reader of the KB and its git history, so the commit must come after a person has read and cut it, never before.
- Import into a personal KB when only you were in the meeting's agreement; import into a group KB when the group agreed to keep its meetings there. The docs say so. `transcript discard` deletes the raw folder.

**Formats.** WebVTT, SRT, plain text with `Speaker: text` lines, and a JSON list of `{speaker, text, start?, end?}`. Consecutive cues of one speaker merge into one turn. A turn keeps its start time when the format has one.

**Review, in order.**

1. Speaker mapping: every label maps to a person id (an email, or a name given explicitly), or to `external` (shown as "External 1", "External 2"), or to `unknown`. Publishing needs every label mapped.
2. Redaction: a person marks whole turns to drop and spans to replace with `[redacted]`. Deterministic suggestions mark email addresses, phone numbers, URLs with credentials, and the names of speakers mapped to `external`; a person accepts or ignores each. An optional light-model pass (`[ideation] transcript_redact_model = true`, off by default) suggests further spans, never applies them.
3. Publish: needs `--participants-agreed` (or the web checkbox), recorded on the session as `consent: {by, at}` with the publisher. Reason: the KB cannot know whether the people in the room agreed; the person publishing says so, and the record keeps who said it.

**Extraction.** After publishing, `ideation transcript extract SESSION [--plan]` runs the extraction stage over batches of turns (no reply calls), files `ideation-suggest` proposals citing their turns, and makes the speakers of those turns authors when a suggestion is accepted (5a). `--plan` shows the batches and the estimated cost; it never runs on its own.

#### Decided while building 6

- **Files.** `review.json` holds the parsed turns (`{n, label, text, start?, end?}`), the labels in order of first appearance, the mapping, the redactions (`{id: r<n>, kind: span|drop-turn, turn, start?, end?, by, at, source}`), the ignored suggestion ids, the deterministic suggestions (recomputed whenever the mapping changes), the model's suggestions, who imported it and when, and `published` once a `--keep-raw` publish has happened. Spans are offsets in characters (code points) of the turn's raw text, so the page converts a selection from UTF-16 offsets. A suggestion's id is `s-` and twelve hex digits (48 bits) of `(turn, start, end)`, so the same place has the same id after a recompute; two places whose ids collide get `-2`, `-3` and none is dropped. Reason: a person accepts a suggestion by id, and an id that moved on every recompute would make the CLI and the page race the mapping.
- **Extra flag.** `transcript redact --ignore SUGGESTION_ID` exists beside the four the plan lists, because the page needs a persisted "keep it". `--undo` takes either a redaction id or a suggestion id (it removes the redactions that suggestion made).
- **The `.gitignore` line for a KB that enabled ideation earlier.** `update-assets` adds it (and lists `.gitignore` among the files written), `doctor` warns and names `update-assets`, and `transcript import` also adds it before it writes anything. Reason: `extensions enable` run again is a no-op that says "already enabled", so it cannot be the fix; `update-assets` is the command `doctor` already names for missing schema copies; and the import is the moment data first lands in the folder, so it must not depend on a person having run either.
- **Permissions.** `sharing.may` takes a `transcript` argument (a review record) and has `transcript-import` and `transcript-extract` (contributors, like `say`) and `transcript-review`, `transcript-publish`, `transcript-discard` (the importer by `imported_by`, case-insensitively, and the maintainers). Every operation in `transcripts.py` and `transcript_extract.py` asks `sharing.check` itself, so the CLI, the web routes, and the MCP tools cannot skip it. The CLI knows no role, as before. A transcript list for a person holds only what they may review, so a contributor does not learn that a colleague imported one.
- **Locking.** A review step takes a per-transcript lock file under `.acadus-kb/ideation/locks/` (waiting up to two seconds), not the KB's writer lock, so the page does not fail while a sync holds the KB lock. Publishing takes the transcript lock, then the writer lock for the session write.
- **The session.** Participants are the mapped people, not the publisher (a maintainer who published for someone else did not speak). The turns' `at` is the publish time (a meeting has no per-turn wall clock in most formats) and the new turn field `start` is seconds from the start of the recording; the rendered turn header adds "into the meeting" when a turn has one. Two labels mapped to one person stay two turns (merging after the mapping would renumber turns against what the reviewer saw). `external` numbering counts only labels that still have a turn after drops. A label cannot be mapped to a name that looks like `external-N` or `unknown`. The schema gains `consent`, `source`, and `turns[].start`; the validator requires `consent` and `source` on a transcript session and refuses them on the other kinds, and refuses a transcript session whose number of turns changes. `append_turn` refuses a transcript session, so `say` does too. Reason: a transcript records a meeting as published, and a later turn would be a statement nobody made in it.
- **Anonymous speakers.** `sharing.speakers_of` skips `external-N` and `unknown` (`sessions.is_anonymous`), so accepting a suggestion that cites their turns makes only the acceptor and the real speakers authors. Their turns can still be cited. Reason: an author is a person of this KB who can be asked about the idea; an outsider cannot.
- **Extraction.** It reuses `converse.FactPack`, `vet`, `file_items` (which gained a `created_by` argument; the filer here is `ideation-extract`, one of the machine sources), and the `ideation.extract` stage. The batch input has `batch` and a `task` sentence and no `new_turn`; the stage's prompt gained a section for it, and the `task` sentence repeats the point so a knowledge base whose own copy of `prompts/ideation/extract.md` is older still gets the right instruction (`update-assets` does not overwrite a copy). A transcript's batch is 30 turns with 3 overlapping by default; a batch size at or under 3 steps by one turn. The run files and writes per batch under the writer lock, so a person can drop suggestions while it runs, and the next batch is told about the pending and dropped ones. A batch the remaining budget cannot cover is not started (the `Runner` rule), so a run can stop early with a note and still be valid; `--plan` prints each batch's estimate from its real fact pack.
- **Who decides a transcript's suggestions.** Unchanged from 5a: whoever spoke in the session up to the cited turns, or a maintainer. A contributor who imported and published a meeting but did not speak in it cannot accept its suggestions; a participant or a maintainer does. Said in the docs.
- **The model redaction pass.** It sees the turns with the accepted redactions already applied (so it is not shown what a person cut) and skips dropped turns. Its answer is a turn number and the exact text; code finds every occurrence in the raw turn and drops what it cannot find. Suggestions are stored in `review.json` under `model_suggestions` and shown like the deterministic ones. It needs `[ideation] transcript_redact_model = true` for the CLI and the route alike. The light-model keys (`model_extract`, `effort_extract`) are used for it, as for the re-check.
- **MCP.** `transcripts` is a reader tool that lists status and counts of what the caller may review; `transcript_extract` is a contributor write with `plan`. Import, mapping, redaction, publishing, and discarding have no tool: they are the steps that put a person between a recording and the readers, and a tool that read raw text or decided who agreed would remove that person. Neither tool is offered to Ask.
- **Web.** Routes at the contributor role (the org server's gate), the importer rule inside the operations. The upload route takes `file`, `title`, `format`. Extraction has no web route (it is a long, paid run: the CLI and the MCP tool serve it, and the page links the session). `register` in `app.js` keeps one entry per extension name, so `transcripts.js` (loaded first) puts its views and two small helpers on `window.AcadusIdeation`, and `ideation.js` merges them: its three additive edits are the views, a link on the Sessions page, and the note on a transcript session's page. No core file changed.
- **Snapshot names.** Ideation declares a private folder, and the digest that named every snapshot and ETag covered every installed extension's private folders, so a server with ideation installed would have renamed every KB's snapshot with no change to what it holds. The digest is now built from the installed private folders that are present at the top level of the commit being archived (`git ls-tree --name-only <sha>`), through `hosting.snapshot_tag(root, sha)`, so the name and ETag change only when the snapshot's content does, and a cached tarball for the same commit with another tag is replaced (the cache keeps one file per KB). The exclusion itself (`installed_private_dirs`) is unchanged. One 1b test, `test_the_snapshot_etag_follows_the_private_folders`, expected a tag change for a registered extension whose folder the commit does not hold, which this rule cannot give; it now commits a file in the folder first. Every other server test holds unchanged.
- **Review fixes to 6.**
  - Publishing needs every suggestion decided, the title's included; `--accept-all-like` and `--ignore-all-like` decide every pending suggestion with the same text and kind. Reason: a suggestion that can be left pending is one a person never saw, and a name that occurs forty times needs one decision.
  - The title is turn 0 of the suggestions and can be redacted (`--turn 0`). The default title is "Meeting on <date of import>", never the file name.
  - Every redaction pattern is linear: bounded quantifiers, a bounded walk around each `@`, a one-pass containment filter, and a cap on a merged turn (`transcript_max_turn_chars`, default 20000; a longer run is split at a sentence or whitespace boundary). The VTT tag patterns are bounded too.
  - Import drops a start or end that is not a finite number of at least 0 (or an end before its start) with a note, and reads numeric or boolean JSON speakers as text with a note; only a missing or empty speaker is "(no speaker)".
  - New kinds: unseparated phones with `+` or a leading `0`, IBANs (mod 97), `user:password@` URLs of any scheme, secret-looking query parameters of any scheme, every word (two letters or more) of an external label with case-sensitive matching when it is capitalized in the label, and the parenthesised organisation as `external-org`. A phone needs `+`, a leading `0`, or a separator pattern typical of phones, so plain digit runs and dates stay out.
  - External numbering is one function (`speaker_names`) over the turns that are not dropped, recomputed on every read, used by the review page and by publish.
  - The extraction plan estimates each batch with the estimator `Runner.call` gates on, and `fits_budget` runs the gate's own rule (headroom included) over those estimates. Pending and dropped suggestions are read again before each batch.
  - `ignored_folders` treats `transcripts`, `transcripts/`, `/transcripts`, and `/transcripts/` as one `.gitignore` line for `doctor` and the writer. Redact selection on the page maps a boundary on the turn's element (triple-click) to the start or end of its text.
- **Not done.** No test drives the page in a browser (the screenshot is by hand); the web page has no extraction control; a transcript import over the org server is capped by the same `transcript_max_mb` as the CLI and by the core's upload limit, whichever is smaller.

### Unit 7: group sessions over time

- A group session is a session of kind `group` in a shared KB. Anyone with the contributor role may say something in it; one turn runs at a time (unit 3), and the page shows who is speaking while a turn runs.
- Iterating over time: a session stays open across days; the page refreshes its turns every 15 seconds while open, so a teammate's turns appear without a reload. Live streaming to every reader is left for later.
- A recap on request: `ideation session recap SESSION` (and a button) asks the model for a short "where we are" from the turns and the session's accepted ideas, stored as an assistant turn with `kind: recap`, citing turns. It costs a call, so it is never automatic.
- Private notes inside a shared session: each person's notes on a session are kept in their overlay (the core's per-person state, keyed by the session id), never in the record, and shown only to them, as the core does for a paper's personal notes. The session's `## Notes` stays the group's.
- Leaving and closing: a session can be marked `closed` by a maintainer or its first speaker; a closed session takes no new turns and its suggestions can still be decided.
