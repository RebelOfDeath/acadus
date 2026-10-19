"""Ideation: questions, ideas, hypotheses, assumptions, and decisions as records of a knowledge base, grounded on
its claims, papers, concepts, and challenges (or an upstream's), with versions, statuses, and typed links.

An extension of acadus-kb (`acadus_kb.extensions`), registered through the entry point group
`acadus_kb.extensions`. Machines suggest and a person decides: the tools file proposals, and a person accepts them
in the CLI. This package imports from the core only what an external package could import.
See design/ideation.md and docs/ideation.md."""
from acadus_kb.extensions import Extension

from . import cli, tools
from .check import check
from .indexhook import INDEX
from .proposals import PROPOSAL_KINDS

EXTENSION = Extension(
    name="ideation",
    version="0.1.0",
    requires=">=2.0,<3",
    description="Questions, ideas, hypotheses, assumptions, and decisions, grounded on the knowledge base",
    record_dirs=("ideas",),
    schemas=("idea",),
    schema_package="acadus_kb.ideation",
    validators=(check,),
    index=INDEX,
    tools=tools.TOOLS,
    ask_tools=tools.ASK_TOOLS,
    mcp_instructions=tools.INSTRUCTIONS,
    proposal_kinds=PROPOSAL_KINDS,
    cli=cli.register,
    node_kinds={"idea": tools.get_idea},
    node_kind_of=tools.node_kind_of,
)
