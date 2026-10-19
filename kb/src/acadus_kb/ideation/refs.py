"""Names that cross systems: an idea version (`acadus-kb:<kb id>/<idea id>@<n>`, or inside one KB the short form
`<idea id>@<n>`) and a plugin run (`acadus:<project>/<producer id>/<run id>`). Pure functions; nothing here reads a KB."""
from __future__ import annotations

import re

from acadus_kb import kbid

from . import model

IDEA_URI = "acadus-kb:"
RUN_URI = "acadus:"
_IDEA_REF = re.compile(rf"^(?:{re.escape(IDEA_URI)}(?P<kb>{kbid.ID_RE.pattern[1:-1]})/)?(?P<idea>idea-[a-z0-9-]+-[a-z2-7]{{6}})@(?P<n>[1-9][0-9]*)$")
_PART = r"[A-Za-z0-9][A-Za-z0-9._:+-]*"
_RUN_REF = re.compile(rf"^{re.escape(RUN_URI)}(?P<project>{_PART})/(?P<producer>{_PART})/(?P<run>{_PART})$")


def idea_ref(idea_id: str, version: int, kb_id: str | None = None) -> str:
    """The reference to one version of an idea: the long form when `kb_id` is given, else the short form."""
    return f"{IDEA_URI}{kb_id}/{idea_id}@{version}" if kb_id else f"{idea_id}@{version}"


def parse_idea_ref(text: str) -> tuple[str | None, str, int]:
    """`(kb id or None, idea id, version)` of a long or short reference. ValueError when it is neither."""
    m = _IDEA_REF.match((text or "").strip())
    if not m:
        raise ValueError(f"{text!r} is not an idea version reference: write <idea id>@<n>, or "
                         f"{IDEA_URI}<kb id>/<idea id>@<n>")
    return m.group("kb"), m.group("idea"), int(m.group("n"))


def run_ref(project: str, producer_id: str, run_id: str) -> str:
    return f"{RUN_URI}{project}/{producer_id}/{run_id}"


def parse_run_ref(text: str) -> tuple[str, str, str]:
    """`(project, producer id, run id)` of a run reference. ValueError when it is not one."""
    m = _RUN_REF.match((text or "").strip())
    if not m:
        raise ValueError(f"{text!r} is not a run reference: write {RUN_URI}<project>/<producer id>/<run id>")
    return m.group("project"), m.group("producer"), m.group("run")


def is_idea_id(text: str) -> bool:
    return model.is_idea_id(text)
