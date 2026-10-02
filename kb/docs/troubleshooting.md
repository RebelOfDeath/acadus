# Troubleshooting

Start with `acadus-kb doctor`, and `doctor --smoke` when model calls fail.
Every run leaves a log in `.acadus-kb/runs/` with each call's outcome, cost,
and error, and every quote the evidence check rejected.

## Model calls

**`claude` not found, or "Not logged in".** Install Claude Code and run
`claude auth login`, or set `ANTHROPIC_API_KEY`. `provider.claude_bin`
takes a full path when `claude` is not on `PATH`.

**A sync ends with `status: partial` and "model provider unavailable".** The
first call failed in a way retrying cannot fix (authentication, a missing
binary), so the remaining model stages were skipped. Intake and acquire
still ran. Fix the cause and sync again; nothing is lost.

**Cards end with `error_max_turns`.** A card's structured answer is itself a
tool call, so it needs at least two turns. `provider.max_turns` defaults to
2 and rises by one on each retry; set it to 3 if a model keeps running out.

**Cards cost more than the plan said.** The first estimate uses list
prices. Later plans are calibrated against what runs actually reported. A
long paper is capped at `card.max_input_tokens`; lower it to cap the cost
per card, and raise `provider.max_budget_usd_per_call` if long cards are
cut off.

**Many quotes are rejected.** The run log lists each rejected quote with its
best match ratio. A PDF with a broken text layer (scans, two-column layouts
that interleave) produces text the model quotes faithfully but code cannot
find. Heal the paper with a better PDF or pasted text.

## Papers

**A paper is `abstract-only` or `failed`.** Open it in the web UI: the
Source panel shows what each source returned. Common causes are no DOI or
arXiv id (set one), no open-access copy (upload the PDF), no
`sources.email` (Unpaywall refuses requests without one), or a sync that ran
offline (retry). `acadus-kb heal --list` lists them all.

**A PDF I dropped in was ignored.** If it matched a paper that already has
full text, its ids were merged and its text was not used. If it matched a
`human_reviewed` paper, nothing was attached and the file stays in
`inbox/`. The intake summary in the run log says which.

**Two records for the same paper.** Run `acadus-kb dedupe` and approve the
`dedupe-papers` proposal it files. The kept record is the one with more
extracted work.

## Vocabulary

**A concept has enough papers but does not promote.** The Concepts view
lists what blocks each candidate. `acadus-kb promote` completes missing
definitions and parents; a candidate the model declined is offered again
once it gains papers, or at once with `promote --kind concept --key <key>`.

**A challenge does not promote.** It needs a statement, one scope concept in
the registry, and a paper that raises, evidences, or reframes it. One that
only addressing papers support waits as a `promote-challenge` proposal.

## The knowledge base

**`sync` says the validation attempt budget is exhausted.** Five runs in a
row failed the gate. Run `acadus-kb validate` to see the errors, fix them
(usually a hand edit to a machine-owned field), and run `validate` again; a
pass resets the budget. A rejected run's staged files are kept under
`.acadus-kb/runs/rejected-staging-*` for inspection.

**"another acadus-kb writer holds .acadus-kb/lock".** A sync is running. If
the process named in the message is gone, the next writer removes the stale
lock itself; inside a container, check with `docker exec <name> ps`.

**"human_reviewed record differs from its committed version".** Only the
`reading` block of a reviewed record may change. Commit your own edits to it
first, or set `human_reviewed: false` to let the pipeline write it again.

**The web UI shows old data.** Every read brings the index up to date with
the files; if a sync holds the lock, reads use the index as it stood. Reload
when the sync finishes, or run `acadus-kb reindex`.
