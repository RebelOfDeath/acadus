"""Packaged defaults copied into a knowledge base by `acadus-kb init`:
stage prompts, JSON schemas, and the optional Quartz configuration."""
from __future__ import annotations

from importlib import resources


def asset_text(rel: str) -> str:
    return resources.files(__package__).joinpath(rel).read_text(encoding="utf-8")


def asset_names(folder: str) -> list[str]:
    return sorted(p.name for p in resources.files(__package__).joinpath(folder).iterdir() if p.is_file())
