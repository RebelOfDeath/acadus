"""The venue rules, one JSON file per venue and year in `venues/`. Every rule
carries the URL it was read from, and the file the date it was read."""
from __future__ import annotations

import json
import re
from datetime import date
from pathlib import Path

from ..kb import KBError

VENUE_DIR = Path(__file__).parent / "venues"

# The style packages that mark a manuscript as written for a venue family.
FAMILIES = {
    "neurips": re.compile(r"^(neurips|nips)_?\d{4}$"),
    "icml": re.compile(r"^icml\d{4}$"),
    "iclr": re.compile(r"^iclr\d{4}_conference$"),
    "acl": re.compile(r"^(acl|acl\d{4}|aclarxiv|emnlp\d{4}|naacl\d{4}|naaclhlt\d{4}|eacl\d{4})$"),
}


def venues() -> list[dict]:
    """Every rule file, the newest year of a venue first."""
    out = [json.loads(p.read_text(encoding="utf-8")) for p in sorted(VENUE_DIR.glob("*.json"))]
    return sorted(out, key=lambda v: (v["style"]["family"], -v["year"], v["id"]))


def is_old(venue: dict, today: date | None = None) -> bool:
    return (today or date.today()).year > venue["year"]


def find(name: str) -> dict:
    """The rules for a venue id (`icml-2027`) or a short name (`icml`), which
    means its newest year."""
    every = venues()
    wanted = (name or "").strip().lower()
    for v in every:
        if v["id"] == wanted:
            return v
    for v in every:
        if wanted in v["aliases"]:
            return v
    raise KBError(f"no venue {name!r}; the venues are {', '.join(v['id'] for v in every)}")


def guess(packages: list[str]) -> dict | None:
    """The venue whose style family a manuscript loads."""
    for package in packages:
        for family, pattern in FAMILIES.items():
            if pattern.match(package.lower()):
                return next((v for v in venues() if v["style"]["family"] == family), None)
    return None


def listing(today: date | None = None) -> list[dict]:
    return [{"id": v["id"], "name": v["name"], "year": v["year"], "read": v["read"], "old": is_old(v, today),
             "page_limit": v["page_limit"]["pages"], "guide": v["guide"], "style": v["style"]["package"]} for v in venues()]
