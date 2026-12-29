"""The fast YAML reader accepts, refuses and returns exactly what `yaml.safe_load` does."""

import pytest
import yaml

from acadus_exp import yamlload

SAME = [
    "",
    "version: 2\nproducers:\n  - id: train\n    params: {lr: 0.1, seed: 7, on: yes, when: 2026-01-01, n: 0x1f, big: 1_000}\n",
    "a: &x {b: 1}\nc:\n  <<: *x\n  d: |\n    text # kept\n    more\n",
    "a: \"caf\u00e9\"\nb: 'it''s'\nc: ~\n",
    # Valid for both parsers only when the Python one reads them.
    "a: what is this?\n",
    "a: !!str 12\n",
]
REFUSED = [
    "a: [1, 2\n",
    "a: b: c\n",
    "a: 1\n\tb: 2\n",
    # The C parser accepts these.
    "inputs: [data/?raw.csv]\n",
    "a: |# text\n  b\n",
    "{'a\\tb': 1}\tc: 2\n",
]


@pytest.mark.parametrize("text", SAME)
def test_the_value_is_the_one_of_safe_load(text):
    assert repr(yamlload.load_yaml(text)) == repr(yaml.safe_load(text))


@pytest.mark.parametrize("text", REFUSED)
def test_a_refused_text_has_the_same_message(text):
    with pytest.raises(yaml.YAMLError) as expected:
        yaml.safe_load(text)
    with pytest.raises(yaml.YAMLError) as given:
        yamlload.load_yaml(text)
    assert str(given.value) == str(expected.value)


def test_it_works_without_the_c_parser(monkeypatch):
    monkeypatch.setattr(yamlload, "_FAST", None)
    assert yamlload.load_yaml("a: [1, 2]\n") == {"a": [1, 2]}
