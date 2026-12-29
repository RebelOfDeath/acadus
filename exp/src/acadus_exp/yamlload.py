"""Reading YAML with the C parser of PyYAML when it is there, which is about ten times as fast."""

from __future__ import annotations

import re
from typing import Any

import yaml

_FAST = getattr(yaml, "CSafeLoader", None)
# The C parser accepts some text with these that the Python one refuses. Such text goes to the Python one, so a file
# is valid or not whichever parser an installation has.
_PYTHON_ONLY = re.compile(r"[\t?!]|[|>][-+0-9]*#|[^\n\x20-\x7e\xa0-\ud7ff]")


def load_yaml(text: str) -> Any:
    """`yaml.safe_load`. Text that the C parser refuses goes to the Python one, which words the error."""
    if _FAST is not None and not _PYTHON_ONLY.search(text):
        try:
            return yaml.load(text, Loader=_FAST)
        except (yaml.YAMLError, ValueError):
            pass
    return yaml.safe_load(text)
