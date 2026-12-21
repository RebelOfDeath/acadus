"""Ideation: questions, ideas, hypotheses, assumptions, and decisions as records of a knowledge base, grounded on
its claims, papers, concepts, and challenges (or an upstream's), with versions, statuses, and typed links, and
conversations (sessions) that draw them out as suggestions.

An extension of acadus-kb (`acadus_kb.extensions`), registered through the entry point group
`acadus_kb.extensions`. Machines suggest and a person decides: the tools file proposals, and a person accepts them
in the CLI. This package imports from the core only what an external package could import.
See design/ideation.md and docs/agents/kb/ideation.md."""
from acadus_kb.extensions import Extension, Stage

from . import cli, converting, recheck, tools, transcript_web, webapi
from .contribute import CONTRIBUTION, strip_personal
from .check import check, check_result_evidence
from .indexhook import INDEX
from .proposals import PROPOSAL_KINDS

def on_enable(kb) -> dict:
    """Results and the links to them from outside name this KB by its id, so enabling ideation gives it one."""
    from acadus_kb import kbid
    had = kbid.get(kb) is not None
    clean = getattr(kb, "config_clean_before_enable", kbid.config_clean(kb))
    value = kbid.ensure(kb)
    out = {"kb_id": value, "kb_id_created": not had}
    if not had:
        out["git"] = kbid.commit_config(kb, "Give this knowledge base a stable id", clean)
    return out


EXTENSION = Extension(
    name="ideation",
    version="0.1.0",
    requires=">=3.0,<4",
    description="Questions, ideas, hypotheses, assumptions, and decisions, grounded on the knowledge base",
    record_dirs=("ideas", "sessions", "results", "transcripts"),
    private_dirs=("transcripts",),
    schemas=("idea", "session", "result", "run-export", "run-export-2", "experiment-bundle", "extract", "recheck", "redact", "recap"),
    defaults={"model": "", "effort": "", "model_extract": "", "effort_extract": "", "context_turns": 20,
              "turn_budget_usd": 0.5, "recheck": False, "recheck_budget_usd": 0.25, "reply_lock_wait_s": 120,
              "max_turn_chars": 8000, "max_seed_chars": 8000, "get_turns": 40, "transcript_max_mb": 5, "transcript_max_turns": 5000, "transcript_max_turn_chars": 20000,
              "transcript_batch_turns": 30, "transcript_budget_usd": 2.0, "transcript_redact_model": False, "recap_budget_usd": 0.10,
              "extract_timeout_s": 300, "recap_timeout_s": 300},
    stages={"converse": Stage("model", "effort", "model_ask", "effort_ask"),
            "extract": Stage("model_extract", "effort_extract", "model_light", "effort_light"),
            "recheck": Stage("model_extract", "effort_extract", "model_light", "effort_light"),
            "redact": Stage("model_extract", "effort_extract", "model_light", "effort_light"),
            "recap": Stage("model_extract", "effort_extract", "model_light", "effort_light")},
    hooks={"after_sync": recheck.after_sync},
    schema_package="acadus_kb.ideation",
    validators=(check,),
    index=INDEX,
    tools=tools.TOOLS,
    ask_tools=tools.ASK_TOOLS,
    mcp_instructions=tools.INSTRUCTIONS,
    proposal_kinds=PROPOSAL_KINDS,
    cli=cli.register,
    node_kinds={"idea": tools.get_idea, "session": tools.get_session, "result": tools.get_result},
    on_enable=on_enable,
    on_convert=converting.on_convert,
    evidence_kinds={"result": check_result_evidence},
    contribution_kinds={"idea": CONTRIBUTION},
    strip_personal=strip_personal,
    node_kind_of=tools.node_kind_of,
    web_routes=(*webapi.routes(), *transcript_web.routes()),
    web_assets_package="acadus_kb.ideation.pages",
    web_scripts=("transcripts.js", "ideation.js"),
    nav=(("ideas", "Ideas"), ("sessions", "Sessions")),
)
