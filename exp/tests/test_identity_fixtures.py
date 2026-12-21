"""`fixtures/identity/cases.json` is what its generator writes, and its expected identities hold the rules."""
import importlib.util
import json
import re
from pathlib import Path

import pytest

FOLDER = Path(__file__).resolve().parents[1] / "fixtures" / "identity"
spec = importlib.util.spec_from_file_location("identity_generate", FOLDER / "generate.py")
generate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(generate)

CASES = json.loads((FOLDER / "cases.json").read_text(encoding="utf-8"))["cases"]


def test_the_committed_cases_are_the_generator_output():
    assert (FOLDER / "cases.json").read_text(encoding="utf-8") == generate.render(), "run `uv run python fixtures/identity/generate.py`"


def test_every_language_kind_and_the_toolchain_have_cases():
    assert {c["kind"] for c in CASES} == {"r", "julia", "matlab", "octave", "stata", "command"}
    assert len({c["name"] for c in CASES}) == len(CASES)


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_identity_pairs_are_sorted_and_separated(case):
    identity = case["expect"]["identity"]
    pairs = identity.split(";")
    keys = [p.split("=", 1)[0] for p in pairs]
    assert keys == sorted(keys) and all("=" in p for p in pairs)
    if case["kind"] != "command":
        assert case["kind"] in keys
    else:
        assert "python" in keys and re.fullmatch(r"tool\d+", keys[-1])
