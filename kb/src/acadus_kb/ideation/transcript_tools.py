"""The MCP tools for meeting transcripts: `transcripts` lists what is waiting for review (state and counts, never
text) and `transcript_extract` draws ideas out of a published transcript session.

There is no tool to import, map, redact, publish, or read a transcript: those are person actions (the CLI and the web
page), because an agent that reads raw meeting text, or decides what to cut and whether the people in the room agreed,
would be doing the part of the work that exists to put a person between a recording and everyone who can read the KB.
This module must not use `from __future__ import annotations`: a tool's schema is read from real annotations."""

from acadus_kb.kb import KBError
from acadus_kb.tools import ext_tool

from . import ops
from . import transcript_extract as tx
from . import transcripts as store


@ext_tool("List the meeting transcripts waiting to be reviewed, newest first: each has an id, a title, its state "
          "(`unmapped` while a speaker label is not mapped to a person, `ready` when every one is, `published` when the "
          "raw folder was kept after publishing), how many turns, speaker labels, redactions, and pending suggested "
          "redactions it has, and who imported it. On a shared knowledge base only the transcripts the caller may review "
          "(their own, or all for a maintainer) are listed. This never returns any transcript text; a person imports, "
          "maps, redacts, and publishes a transcript in the CLI or the web page.")
def transcripts(kb, ctx) -> dict:
    who = ops.who(kb, ctx.user) if ctx.role is not None and kb.is_shared else None
    return {"transcripts": store.list_rows(kb, who, ctx.role)}


@ext_tool("Draw questions, ideas, hypotheses, assumptions, and decisions out of a published meeting transcript (a "
          "session of kind `transcript`), in batches of turns, and file them as suggestions that cite their turns, for a "
          "person to accept or drop; nothing is created. With `plan` set it only lists the batches and the estimated "
          "cost and calls no model. `budget_usd` caps the spend (default `[ideation] transcript_budget_usd`). Speakers "
          "who are external or unknown never become authors. The result has `suggested`, `dropped` (what was refused "
          "and why), `notes`, and `cost_usd`.", writes=True, min_role="contributor", paid=True)
def transcript_extract(kb, ctx, session: str, plan: bool = False, budget_usd: float | None = None) -> dict:
    try:
        who = ops.who(kb, ctx.user)
        if plan:
            return tx.plan(kb, session, who=who, role=ctx.role, budget_usd=budget_usd)
        return tx.extract(kb, session, who=who, role=ctx.role, budget_usd=budget_usd)
    except KBError as e:
        return {"status": "failure", "error": str(e)}


TOOLS = (transcripts, transcript_extract)
