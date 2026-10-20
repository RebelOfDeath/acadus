"""The one door every model call goes through: stage versions, per-run and
per-call budgets, the run log entry for every call, and cost estimates."""
from __future__ import annotations

import json
import threading
import time

from .kb import KBError
from .providers import ProviderError, reports_cost
from .util import estimate_tokens, hex_hash

# Bumped when the code that builds a stage's prompt or applies its output
# changes in a way that should mark earlier results stale.
CODE_VERSIONS = {
    "card": "3",
    "adjudicate": "1",
    "map": "1",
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
    "card": ("model_card", "effort_card"),
    "adjudicate": ("model_light", "effort_light"),
    "map": ("model_light", "effort_light"),
    "complete": ("model_light", "effort_light"),
    "claim_links": ("model_light", "effort_light"),
    "hygiene_pairs": ("model_light", "effort_light"),
    "hygiene_split": ("model_light", "effort_light"),
    "synth_concept": ("model_synth", "effort_synth"),
    "synth_challenge": ("model_synth", "effort_synth"),
    "brief": ("model_synth", "effort_synth"),
    "delta": ("model_synth", "effort_synth"),
}

# `effort_card` and `effort_synth` fall back to the older `effort` key, so a
# config written before the per-stage keys keeps its meaning, and then to
# these defaults. `effort_light` has its own default in config.DEFAULTS.
STAGE_EFFORT_DEFAULTS = {"effort_card": "high", "effort_synth": "medium"}


# Reported costs run above list-price estimates (one-hour cache writes,
# thinking); a call starts only if this multiple of its estimate is left.
BUDGET_HEADROOM = 1.5


class BudgetExhausted(RuntimeError):
    pass


def stage_effort(kb, key: str) -> str:
    cfg = kb.config
    if key in STAGE_EFFORT_DEFAULTS:
        return cfg.get(f"provider.{key}") or cfg.get("provider.effort") or STAGE_EFFORT_DEFAULTS[key]
    return cfg.get(f"provider.{key}") or cfg.get("provider.effort") or "medium"


def stage_model(kb, stage: str) -> tuple[str, str]:
    if "." in stage:      # `<extension>.<stage>`: resolved from the extension's declaration
        from . import extensions
        ext, short, _ = extensions.split_stage(stage)
        return extensions.stage_model(kb, ext, short), extensions.stage_effort(kb, ext, short)
    mkey, ekey = STAGE_MODEL[stage]
    return kb.config.get(f"provider.{mkey}"), stage_effort(kb, ekey)


def code_version(stage: str) -> str:
    """The prompt-building code version of a stage: the core's table, or the
    declaration of an extension stage (`<extension>.<stage>`)."""
    if "." in stage:
        from . import extensions
        return extensions.split_stage(stage)[2].code_version
    return CODE_VERSIONS[stage]


def _version_parts(kb, stage: str) -> tuple[str, str, str]:
    prompt = kb.load_prompt(stage)
    schema = json.dumps(kb.load_schema(stage), sort_keys=True)
    prefix = stage.split("_")[0] if stage in ("synth_concept", "synth_challenge") else stage
    prefix = {"claim_links": "claims", "hygiene_pairs": "hygiene", "hygiene_split": "split"}.get(stage, prefix)
    return prefix, prompt, schema


def stage_version(kb, stage: str) -> str:
    """`<stage>-<hash>` over the prompt file, the schema, and the
    prompt-building code version. The model id is not part of it: changing
    a model must not mark finished work stale (`recard` re-runs work on
    purpose). The Claude Code version is logged per run and left out."""
    prefix, prompt, schema = _version_parts(kb, stage)
    return f"{prefix}-{hex_hash(prompt, schema, code_version(stage))}"


def legacy_stage_version(kb, stage: str, model: str) -> str:
    """The version string earlier releases wrote, with the model id in the
    hash. Kept so existing knowledge bases stay current."""
    return legacy_versions(kb, stage, model)[model]


def legacy_model_candidates(kb, stage: str) -> list[str]:
    """Models an old-style version may have been computed with when the
    record does not say: every priced model and the configured stage model."""
    models = list((kb.config.get("pricing") or {}))
    configured = stage_model(kb, stage)[0]
    if configured and configured not in models:
        models.append(configured)
    return models


def legacy_versions(kb, stage: str, model: str | None = None) -> dict[str, str]:
    """model -> old-style version, for the recorded model alone or, when
    none is recorded, for every candidate. The prompt and schema are read once."""
    prefix, prompt, schema = _version_parts(kb, stage)
    models = [model] if model else legacy_model_candidates(kb, stage)
    return {m: f"{prefix}-{hex_hash(prompt, schema, m, code_version(stage))}" for m in models}


def version_is_current(kb, stage: str, record: dict) -> bool:
    """True when a stage record's version equals the current model-free
    hash, or the old-style hash for its model."""
    version = record.get("version")
    if version == stage_version(kb, stage):
        return True
    return version in legacy_versions(kb, stage, record.get("model")).values()


def record_model(kb, stage: str, record: dict) -> str | None:
    """The model a stage record was produced with: the recorded one, else
    the candidate whose old-style hash equals its version, else None."""
    if record.get("model"):
        return record["model"]
    for model, version in legacy_versions(kb, stage).items():
        if version == record.get("version"):
            return model
    return None


def listed_price(kb, model: str) -> dict | None:
    """The [pricing] entry for a model, or None when it is not listed."""
    entry = (kb.config.get("pricing") or {}).get(model)
    if isinstance(entry, dict) and "input" in entry and "output" in entry:
        return entry
    return None


def price(kb, model: str) -> dict:
    """The price used for estimates. A model that is not listed is estimated
    at the Sonnet 5.5 price; `listed_price` tells whether it was listed."""
    return listed_price(kb, model) or listed_price(kb, "claude-sonnet-5-5") or {"input": 2.0, "output": 10.0}


class UnpricedModel(KBError):
    pass


def unpriced_models(kb) -> list[str]:
    models = []
    for key in ("model_card", "model_light", "model_synth"):
        model = kb.config.get(f"provider.{key}")
        if model and listed_price(kb, model) is None and model not in models:
            models.append(model)
    return models


def require_priced(kb, budget_usd: float | None, provider=None) -> None:
    """A budget needs costs. The Claude CLI reports its own; the other
    providers compute cost from [pricing], so a run with a budget and a model
    that is not listed does not start."""
    if budget_usd is None:
        return
    needs_pricing = (not getattr(provider, "reports_cost", True)) if provider is not None \
        else not reports_cost(kb.config.get("provider.kind") or "claude-cli")
    if not needs_pricing:
        return
    missing = unpriced_models(kb)
    if missing:
        m = missing[0]
        raise UnpricedModel(
            f"--budget-usd needs a price for every model the run uses, and {m!r} is not in [pricing]. "
            f"Add it to acadus-kb.toml, for example:\n\n[pricing.\"{m}\"]\ninput = 1.0   # USD per million input tokens\n"
            f"output = 5.0  # USD per million output tokens")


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
        require_priced(kb, budget_usd, provider)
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
            if rem is not None and not (rem > 0 and rem >= est * BUDGET_HEADROOM):       # written so that NaN does not fit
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
            usage = e.usage
            cost = usage.total_cost_usd if usage is not None and usage.total_cost_usd is not None else \
                sum((a.get("total_cost_usd") or 0) for a in e.attempts)
            with self.lock:
                self.spent += cost
                self.failures += 1
                if e.fatal:
                    self.fatal_error = str(e)[:300]
                if self.log:
                    # A call that reached the model is billed even when its output is unusable.
                    self.log.call({**entry, "ok": False, "error": str(e), "attempts": e.attempts,
                                   "total_cost_usd": cost, "duration_s": round(time.time() - started, 2),
                                   **({"usage": usage.as_dict(), "session_id": usage.session_id} if usage else {})})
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
            if rem is not None and not (rem >= planned + est):       # written so that NaN does not fit
                break
            planned += est
            chosen.append({**it, "estimated_cost_usd": round(est, 6)})
        if not chosen:
            raise BudgetExhausted(f"run budget of ${self.budget:.2f} cannot cover one batched call")
        started = time.time()
        raw = self.provider.complete_structured_batch([
            {"custom_id": c["custom_id"], "system_prompt": system_prompt, "user_text": c["user_text"], "schema": schema,
             "model": model, "effort": effort, "anchor": c["anchor"]} for c in chosen])
        out = {}
        with self.lock:
            for c in chosen:
                parsed, usage, error = raw.get(c["custom_id"], (None, None, "missing"))
                entry = {"stage": stage, "label": c["label"], "model": model, "effort": effort, "version": version,
                         "estimated_cost_usd": c["estimated_cost_usd"], "batch": True,
                         "duration_s": round(time.time() - started, 2)}
                if error:
                    self.failures += 1
                    out[c["custom_id"]] = ProviderError(error, usage=usage)
                    cost = (usage.total_cost_usd or 0.0) if usage is not None else 0.0
                    self.spent += cost
                    if self.log:
                        self.log.call({**entry, "ok": False, "error": error, "total_cost_usd": cost,
                                       **({"usage": usage.as_dict(), "session_id": usage.session_id} if usage else {})})
                    continue
                self.spent += usage.total_cost_usd or 0.0
                out[c["custom_id"]] = parsed
                if self.log:
                    self.log.call({**entry, "ok": True, "total_cost_usd": usage.total_cost_usd, "usage": usage.as_dict(),
                                   "session_id": usage.session_id})
        return out
