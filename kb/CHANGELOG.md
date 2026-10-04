# Changelog

## 1.1.0 (2026-10-04)

Fixes and additions for running several knowledge bases side by side, as
the Acadus IDE plugin does with one per project.

- The web UI's session cookie is named per port (`acadus_token_<port>`).
  Browsers share cookies across ports, so two servers on 127.0.0.1 used to
  sign each other out. A request is now accepted when any one of its
  cookie or `X-Acadus-Token` header matches, so a stale cookie no longer
  hides a valid header.
- `agent install claude --scope local` registers the MCP server for the
  current directory only, in the user's own Claude Code config, so the
  knowledge base's absolute path is never committed in `.mcp.json`.
- `add --plan` runs the duplicate check and prints how many papers would be
  added and what they would cost, without adding anything.

## 1.0.0 (2026-10-02)

The first release for use across JetBrains Research.

- The pipeline: intake from `inbox/`, `add`, and Zotero; the text ladder;
  one evidence-checked card per paper; the concept and challenge vocabulary
  with promotion and proposals; citations and typed links; "What's new here"
  deltas; concept and challenge synthesis; an incremental SQLite index.
- Completion of candidates at the promotion threshold: a light call drafts
  the definition and parents a well-known concept is missing.
- Challenges promote on a paper that raises, evidences, or reframes them; one
  that only addressing papers support becomes a `promote-challenge` proposal.
- `acadus-kb heal` and the web UI's Source panel for papers without full
  text: retry, a PDF, a DOI, an arXiv id, a PDF URL, or pasted text, with an
  attempt log for every source tried.
- Duplicate checks before anything is added (`add --on-duplicate`, the Drop
  page) and `acadus-kb dedupe` over the library.
- The MCP server, the `acadus-kb` agent skill, `acadus-kb agent install` for
  Claude Code and Codex, and a Claude Code plugin.
- The web UI, with bundled fonts, and a Docker image.
- The documentation and its site.
