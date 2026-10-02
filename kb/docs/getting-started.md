# Getting started

This page takes you from nothing to a knowledge base you can query, in about
fifteen minutes plus the time the first cards take.

## 1. Install

You need Python 3.12 or later, git, and the
[Claude Code](https://code.claude.com) CLI (version 2.1.274 or later).

```sh
uv tool install git+ssh://git@github.com/JetBrains-Research/acadus-kb.git
acadus-kb --version
```

The repository is internal to the JetBrains Research organization, so the
install needs a GitHub account with access to it. `pipx install
git+ssh://...` works the same way.

Model calls go through `claude -p`. Either log in once with `claude auth
login`, or set `ANTHROPIC_API_KEY` (and `ANTHROPIC_BASE_URL` for a gateway).
With an API key set, calls run with `--bare`, which keeps your own Claude Code
settings, hooks, and `CLAUDE.md` out of the extraction context.

## 2. Create a knowledge base

```sh
acadus-kb init ~/research/code-translation --name "Code translation"
cd ~/research/code-translation
acadus-kb doctor
```

`init` writes `acadus-kb.toml`, the folders, the prompts and schemas the
stages use, and a git repository with a first commit. `doctor` checks the
`claude` binary, its version and authentication, the context isolation mode,
the Python dependencies, and, when enabled, the Zotero paths. `doctor
--smoke` also makes four small real calls (a few cents) to confirm the CLI
behaves as the cards need.

Set a contact email so Crossref, OpenAlex, and Unpaywall answer politely
(Unpaywall requires one):

```toml
# acadus-kb.toml
[sources]
email = "you@jetbrains.com"
```

## 3. Add papers

Any mix of these works:

```sh
cp ~/Downloads/*.pdf inbox/                       # PDFs and .bib files in inbox/
acadus-kb add 10.1145/3597503.3639226             # a DOI
acadus-kb add 2308.10620 https://example.org/a.pdf  # an arXiv id, a URL
acadus-kb add refs.bib reading-list.txt           # BibTeX, or a file with one id per line
```

`add` runs the pipeline for those items right away. Files in `inbox/` wait
for the next `sync`. Before `add` writes anything, it checks each item
against the library; if one likely duplicates a paper you have, it asks
whether to skip it, attach it to the existing paper, or add it anyway. Pass
`--on-duplicate skip|attach|add` to decide up front.

## 4. Sync

```sh
acadus-kb sync --plan     # papers to intake, texts to fetch, cards to compute, estimated cost
acadus-kb sync
```

A sync runs every stage over whatever is new or stale: intake, acquire,
card, resolve, link, delta, synthesize, and index. A card costs about $0.25
with Sonnet 5; the plan's estimate is calibrated against the costs earlier
runs recorded. `--budget-usd 5` stops starting model calls once five dollars
are spent. Every run writes a log under `.acadus-kb/runs/` with the cost of
each call and every quote the evidence check rejected.

With `team.auto_commit = true` (the default), each sync ends with a commit,
so `git log` is the history of your knowledge base.

## 5. Look at what you have

```sh
acadus-kb serve web --open           # the web UI
acadus-kb search "functional equivalence"
acadus-kb challenges --status open
acadus-kb contradictions
acadus-kb queue                      # what to read next, and why
acadus-kb get pan2024losttranslation-crf7kd --format md
```

Or open the folder as an Obsidian vault: every record is Markdown with
wikilinks between papers, concepts, and challenges.

## 6. Connect your agent

```sh
acadus-kb agent install claude      # or: codex
```

Then ask Claude Code or Codex about your papers. See [agents.md](agents.md).

## Zotero

acadus-kb reads Zotero, never writes to it. The local mode reads
`~/Zotero/zotero.sqlite` read-only, so Zotero may stay open:

```toml
[sources.zotero]
enabled = true
mode = "local"                     # or "api" with user_id and ZOTERO_API_KEY
collections = ["Thesis/Reading"]   # names or collection keys; empty means the whole library
```

Each sync then picks up items added or changed since the last one, with
their PDFs. A paper's `source_ids.zotero` is its Zotero item key, which
zotero-mcp uses too.

## The daily loop

1. Drop new PDFs on the web UI's Drop page, or let Zotero feed the sync.
2. Read Today: what to read next, which challenges moved, what waits for you.
3. Decide proposals on Review: merges, aliases, duplicates, challenge status.
4. Fix papers without full text from the Papers view's "needs attention"
   filter (see [web-ui.md](web-ui.md#healing-a-paper)).
5. Mark what you read (`acadus-kb mark <id> read`, or the paper page), and
   write your own notes under `## Notes` in the paper's file.
