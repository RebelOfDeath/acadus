"""The one door every model call goes through: stage versions, per-run and
per-call budgets, the run log entry for every call, and cost estimates."""
from __future__ import annotations

import json
import threading
import time

from .providers import ProviderError
from .util import estimate_tokens, hex_hash

# Bumped when the code that builds a stage's prompt or applies its output
# changes in a way that should mark earlier results stale.
CODE_VERSIONS = {
    "card": "3",
    "adjudicate": "1",
    "complete": "1",
    "claim_links": "1",
    "synth_concept": "1",
    "synth_challenge": "1",
    "brief": "1",
    "hygiene_pairs": "1",
    "hygiene_split": "1",
    "delta": "2",
}

THINKING_ALLOWANCE = {"low": 500, "medium": 3000, "high": 6000, "xhigh": 10000, "max": 16000}

STAGE_MODEL = {
    "card": ("model_card", "effort"),
    "adjudicate": ("model_light", "effort_light"),
    "complete": ("model_light", "effort_light"),
    "claim_links": ("model_light", "effort_light"),
    "hygiene_pairs": ("model_light", "effort_light"),
    "hygiene_split": ("model_light", "effort_light"),
    "synth_concept": ("model_synth", "effort"),
    "synth_challenge": ("model_synth", "effort"),
    "brief": ("model_synth", "effort"),
    "delta": ("model_synth", "effort"),
}


# Reported costs run above list-price estimates (one-hour cache writes,
# thinking); a call starts only if this multiple of its estimate is left.
BUDGET_HEADROOM = 1.5


class BudgetExhausted(RuntimeError):
    pass


def stage_model(kb, stage: str) -> tuple[str, str]:
    mkey, ekey = STAGE_MODEL[stage]
    return kb.config.get(f"provider.{mkey}"), kb.config.get(f"provider.{ekey}")


def stage_version(kb, stage: str) -> str:
    """`<stage>-<hash>` over the prompt file, the schema, the model id, and
    the prompt-building code version. The Claude Code version is logged
    per run and deliberately left out."""
    model, _ = stage_model(kb, stage)
    prompt = kb.load_prompt(stage)
    schema = json.dumps(kb.load_schema(stage), sort_keys=True)
    prefix = stage.split("_")[0] if stage in ("synth_concept", "synth_challenge") else stage
    prefix = {"claim_links": "claims", "hygiene_pairs": "hygiene", "hygiene_split": "split"}.get(stage, prefix)
    return f"{prefix}-{hex_hash(prompt, schema, model, CODE_VERSIONS[stage])}"


def price(kb, model: str) -> dict:
    table = kb.config.get("pricing") or {}
    return table.get(model) or table.get("claude-sonnet-5") or {"input": 2.0, "output": 10.0}


def estimate_cost(kb, stage: str, input_text: str, output_tokens: int | None = None) -> float:
    model, effort = stage_model(kb, stage)
    p = price(kb, model)
    in_tok = estimate_tokens(kb.load_prompt(stage)) + estimate_tokens(input_text)
    out_tok = (output_tokens or int(kb.config.get("card.expected_output_tokens") or 3000)) + THINKING_ALLOWANCE.get(effort, 3000)
    return (in_tok * p["input"] + out_tok * p["output"]) / 1_000_000


def calibration(kb) -> float | None:
    """Ratio of reported to estimated cost over earlier runs' calls."""
    from .kb import load_run_logs
    est = act = 0.0
    for run in load_run_logs(kb):
        for c in run.get("calls", []):
            if c.get("estimated_cost_usd") and c.get("total_cost_usd") is not None and c.get("ok"):
                est += c["estimated_cost_usd"]
                act += c["total_cost_usd"]
    return round(act / est, 4) if est > 0 and act > 0 else None


class Runner:
    def __init__(self, kb, provider, log, budget_usd: float | None = None):
        self.kb = kb
        self.provider = provider
        self.log = log
        self.budget = budget_usd
        self.spent = 0.0
        self.lock = threading.Lock()
        self.failures = 0
        self.fatal_error: str | None = None
        if log is not None and log.data.get("claude_version") is None:
            log.data["claude_version"] = provider.version()
            log.data["provider"] = provider.name

    def remaining(self) -> float | None:
        return None if self.budget is None else self.budget - self.spent

    def call(self, stage: str, user_text: str, anchor: str, label: str, estimate_text: str | None = None) -> dict:
        model, effort = stage_model(self.kb, stage)
        per_call = float(self.kb.config.get("provider.max_budget_usd_per_call") or 0.5)
        if self.fatal_error:
            raise ProviderError(f"provider unavailable earlier in this run: {self.fatal_error}", fatal=True)
        est = estimate_cost(self.kb, stage, estimate_text if estimate_text is not None else user_text)
        with self.lock:
            rem = self.remaining()
            # A call cut off by --max-budget-usd is still billed for reading
            # its input, so one that the rest of the budget cannot cover is
            # not started at all.
            if rem is not None and (rem <= 0 or rem < est * BUDGET_HEADROOM):
                raise BudgetExhausted(f"run budget of ${self.budget:.2f} spent (${max(rem, 0):.2f} left)")
            call_budget = per_call if rem is None else min(per_call, rem)
        system_prompt = self.kb.load_prompt(stage)
        schema = self.kb.load_schema(stage)
        started = time.time()
        entry = {"stage": stage, "label": label, "model": model, "effort": effort, "version": stage_version(self.kb, stage),
                 "estimated_cost_usd": round(est, 6), "started_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
        try:
            parsed, usage = self.provider.complete_structured(system_prompt, user_text, schema, model, effort,
                                                              call_budget, anchor)
        except ProviderError as e:
            cost = sum((a.get("total_cost_usd") or 0) for a in e.attempts)
            with self.lock:
                self.spent += cost
                self.failures += 1
                if e.fatal:
                    self.fatal_error = str(e)[:300]
                if self.log:
                    self.log.call({**entry, "ok": False, "error": str(e), "attempts": e.attempts,
                                   "total_cost_usd": cost, "duration_s": round(time.time() - started, 2)})
            raise
        with self.lock:
            self.spent += usage.total_cost_usd or 0.0
            if self.log:
                self.log.call({**entry, "ok": True, "total_cost_usd": usage.total_cost_usd, "usage": usage.as_dict(),
                               "session_id": usage.session_id, "duration_s": round(time.time() - started, 2)})
        return parsed

    def call_batch(self, stage: str, items: list[dict]) -> dict:
        """Submits many calls as one Message Batch (providers with
        supports_batch). items: [{custom_id, user_text, anchor, label,
        estimate_text}]. Returns custom_id -> parsed dict or ProviderError;
        items dropped to stay inside the run budget are absent."""
        model, effort = stage_model(self.kb, stage)
        system_prompt = self.kb.load_prompt(stage)
        schema = self.kb.load_schema(stage)
        version = stage_version(self.kb, stage)
        chosen, planned = [], 0.0
        for it in items:
            est = estimate_cost(self.kb, stage, it.get("estimate_text") or it["user_text"]) * 0.5
            rem = self.remaining()
            if rem is not None and planned + est > rem:
                break
            planned += est
            chosen.append({**it, "estimated_cost_usd": round(est, 6)})
        if not chosen:
            raise BudgetExhausted(f"run budget of ${self.budget:.2f} cannot cover one batched call")
        started = time.time()
        raw = self.provider.complete_structured_batch([
            {"custom_id": c["custom_id"], "system_prompt": system_prompt, "user_text": c["user_text"], "schema": schema,
             "model": model, "anchor": c["anchor"]} for c in chosen])
        out = {}
        with self.lock:
            for c in chosen:
                parsed, usage, error = raw.get(c["custom_id"], (None, None, "missing"))
                entry = {"stage": stage, "label": c["label"], "model": model, "effort": effort, "version": version,
                         "estimated_cost_usd": c["estimated_cost_usd"], "batch": True,
                         "duration_s": round(time.time() - started, 2)}
                if error:
                    self.failures += 1
                    out[c["custom_id"]] = ProviderError(error)
                    if self.log:
                        self.log.call({**entry, "ok": False, "error": error, "total_cost_usd": 0.0})
                    continue
                self.spent += usage.total_cost_usd or 0.0
                out[c["custom_id"]] = parsed
                if self.log:
                    self.log.call({**entry, "ok": True, "total_cost_usd": usage.total_cost_usd, "usage": usage.as_dict(),
                                   "session_id": usage.session_id})
        return out
