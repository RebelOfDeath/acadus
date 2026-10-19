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
