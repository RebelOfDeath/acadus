"""`acadus-kb mark`: the write path for a person's reading block. A personal KB
keeps it in the paper's frontmatter; a shared KB keeps it in the user's
overlay (see personal.py)."""
from __future__ import annotations

from .personal import STATUSES, for_kb


def mark(kb, paper_id: str, status: str, priority: float | None = None, user=None) -> dict:
    return for_kb(kb, user).mark(paper_id, status, priority)


__all__ = ["STATUSES", "mark"]
