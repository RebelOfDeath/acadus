"""A provider that answers from a Python callable. Used by the test suite
and by anyone who wants to exercise the pipeline with no model at all."""
from __future__ import annotations

import jsonschema

from . import Provider, ProviderError, Usage


class ScriptedProvider(Provider):
    name = "scripted"

    def __init__(self, respond, cost_per_call: float = 0.01):
        """respond(stage, system_prompt, user_text, schema, anchor) -> dict,
        where stage is the schema's $id without '.schema.json'."""
        self.respond = respond
        self.cost = cost_per_call
        self.calls: list[dict] = []

    def version(self) -> str:
        return "scripted"

    def complete_structured(self, system_prompt, user_text, schema, model, effort, budget_usd, anchor):
        stage = (schema.get("$id") or "").replace(".schema.json", "")
        self.calls.append({"stage": stage, "anchor": anchor, "model": model, "effort": effort, "user_text": user_text})
        try:
            out = self.respond(stage, system_prompt, user_text, schema, anchor)
        except ProviderError:
            raise
        except Exception as e:
            raise ProviderError(f"scripted provider raised: {e}", [{"attempt": 1, "error": str(e)}])
        jsonschema.validate(out, schema)
        return out, Usage(input_tokens=len(user_text) // 4, output_tokens=500, total_cost_usd=self.cost,
                          session_id=f"scripted-{len(self.calls)}", provider=self.name)
