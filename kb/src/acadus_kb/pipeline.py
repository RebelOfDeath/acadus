"""`acadus-kb sync`: intake -> acquire -> card -> resolve -> link
-> delta -> synthesize -> index, each stage staging its writes and passing the
validation gate before anything moves into place."""
from __future__ import annotations

import shutil
import time

from . import acquire as acq
from . import index as idx
from .intake import consume_inbox, intake
from .kb import KBError, Lock, RunLog, Store
from .net import Net
from .render import Labels
from .validate import Validator, limit_reached, record_failure, reset_attempts


class ValidationFailed(KBError):
    def __init__(self, stage: str, errors: list[str], staging: str | None):
        super().__init__(f"validation failed after the {stage} stage ({len(errors)} errors); staging left in {staging}")
        self.stage = stage
        self.errors = errors
        self.staging = staging


class Context:
    def __init__(self, kb, log: RunLog, offline: bool = False, provider=None, budget_usd: float | None = None,
                 user=None, cache_extra=None):
        self.kb = kb
        self.user = user
        self.store = Store(kb)
        self.log = log
        self.net = Net(kb.config, offline=offline)
        self.validator = Validator(kb)
        self._provider = provider
        self._runner = None
        self.budget_usd = budget_usd
        self.delta_for: list[str] = []
        self.metadata_warnings: list[dict] = []   # enrichment records the identity guard dropped, from intake
        self.recard: set[str] = set()
        self.near_origins: dict[str, str] = {}   # candidate origin -> reuse | fresh | different, chosen on the Drop page
        self.near_choice: dict[str, str] = {}    # paper id -> the same, once intake has made the paper
        self._cache = None
        self.cache_extra = cache_extra   # a read-only cache backend for this run (the mirror of an upstream, for `copy`)

    @property
    def runner(self):
        if self._runner is None:
            from .llm import Runner
            from .providers import get_provider
            self._runner = Runner(self.kb, self._provider or get_provider(self.kb), self.log, self.budget_usd)
        return self._runner

    @property
    def cache(self):
        """The paper cache as this run sees it (a no-op session when none is configured)."""
        if self._cache is None:
            from .papercache import CacheSession
            self._cache = CacheSession(self.kb, self.log, self.user, extra=self.cache_extra)
        return self._cache

    def labels(self) -> Labels:
        return Labels.from_store(self.store)

    def commit(self, stage: str) -> dict:
        res = self.store.commit(self.validator)
        if res["status"] == "failure":
            record_failure(self.kb)
            self.log.event("validation-failed", stage=stage, errors=res["errors"][:200])
            raise ValidationFailed(stage, res["errors"], res.get("staging"))
        if res["written"] or res["deleted"]:
            self.log.event("commit", stage=stage, written=len(res["written"]), deleted=len(res["deleted"]))
            reset_attempts(self.kb)
        if self._cache is not None:
            self._cache.flush()
        return res


def set_aside_staging(kb) -> str | None:
    """A previous run's rejected staging is moved under runs/ for inspection
    so this run starts clean."""
    if kb.staging.exists() and any(kb.staging.iterdir()):
        dest = kb.runs / f"rejected-staging-{time.strftime('%Y%m%dT%H%M%S', time.gmtime())}"
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(kb.staging), str(dest))
        return str(dest.relative_to(kb.root))
    return None


def discover(ctx: Context, extra=None, include_sources: bool = True) -> tuple[list, dict | None]:
    from .sources import folder
    cands = list(extra or [])
    sources_state = None
    if include_sources:
        cands += folder.discover(ctx.kb)
        if ctx.kb.config.get("sources.zotero.enabled"):
            from .sources import zotero
            try:
                zc, sources_state = zotero.discover(ctx.kb, ctx.store, ctx.net)
                cands += zc
            except Exception as e:
                ctx.log.event("zotero-failed", error=str(e))
    return cands, sources_state


def stage_intake(ctx: Context, candidates, sources_state) -> dict:
    res = intake(ctx.kb, ctx.store, candidates, ctx.net, ctx.log)
    ctx.metadata_warnings = res.pop("metadata_warnings", [])
    for w in ctx.metadata_warnings:
        ctx.log.event("metadata-identity-mismatch", **w)
    origins = res.pop("origins", {})
    ctx.near_choice = {pid: ctx.near_origins[o] for pid, o in origins.items() if o in ctx.near_origins}
    requests = res.pop("reading_requests", {})
    if sources_state is not None:
        ctx.store.write_json("registry/sources.json", sources_state)
    ctx.commit("intake")
    if requests:
        # A shared KB keeps reading statuses per person. A status a source
        # asked for goes to the person running this sync; with nobody
        # identified it is dropped, and the run says so.
        from .personal import for_kb, user_email
        if user_email(ctx.user):
            state = for_kb(ctx.kb, ctx.user)
            for pid, status in requests.items():
                state.mark(pid, status)
            res["reading_marked"] = len(requests)
        else:
            res["reading_status_dropped"] = len(requests)
            ctx.log.event("reading-status-dropped", papers=sorted(requests),
                          reason="shared knowledge base and no user given; pass --user EMAIL")
    res["inbox_emptied"] = consume_inbox(ctx.kb, res.pop("consumed"))
    return res


def stage_acquire(ctx: Context, only: set[str] | None = None, retry: bool | set[str] = False) -> dict:
    """`retry` (True, or a set of paper ids) re-runs the ladder for papers
    without full text even when nothing about their sources changed."""
    labels = ctx.labels()
    out = {"acquired": [], "failed": [], "merged_duplicates": [], "duplicate_proposals": []}
    todo = []
    for rel, fm, _ in ctx.store.papers():
        if only is not None and fm["paper_id"] not in only:
            continue
        again = retry is True or (isinstance(retry, set) and fm["paper_id"] in retry)
        reason = acq.needs_acquire(ctx.kb, fm, retry=again)
        if reason:
            todo.append(fm["paper_id"])
    for i, pid in enumerate(todo):
        r = acq.acquire_paper(ctx.kb, ctx.store, pid, ctx.net, labels)
        (out["failed"] if r["status"] == "failed" else out["acquired"]).append({"paper_id": pid, **r})
        dup = acq.dedupe_by_text(ctx.store, pid)
        if dup:
            from .ops import merge_papers
            fm, _ = ctx.store.doc(ctx.store.paper_rel(pid))
            if not ((fm.get("extraction") or {}).get("stages") or {}).get("card"):
                merge_papers(ctx.store, keep=dup, drop=pid, labels=labels)
                out["merged_duplicates"].append({"kept": dup, "dropped": pid, "by": "text_hash"})
            else:
                from .dedupe import file_proposals
                out["duplicate_proposals"] += file_proposals(
                    ctx.store, [{"a": dup, "b": pid, "level": "same", "reasons": ["same text"]}])
        if (i + 1) % 10 == 0:
            ctx.commit("acquire")
    ctx.commit("acquire")
    return out


def sync(kb, plan: bool = False, stale_limit: int | None = None, budget_usd: float | None = None,
         offline: bool = False, pr: bool = False, extra_candidates=None, only: set[str] | None = None,
         include_sources: bool = True, provider=None, command: str = "sync", retry_failed: bool | set[str] = False,
         delta_also: set[str] | None = None, recard: set[str] | None = None, user=None, cache_extra=None,
         near_choices: dict[str, str] | None = None) -> dict:
    """`recard` is a set of paper ids whose current cards are re-run on
    purpose (the `recard` command); it implies `only`. `user` matters only in
    a shared KB, where it receives the reading statuses that sources set on
    the papers this run creates."""
    if plan:
        from .plan import make_plan
        return make_plan(kb, offline=offline, stale_limit=stale_limit, extra_candidates=extra_candidates,
                         include_sources=include_sources, provider=provider, only=only, recard=recard,
                         cache_extra=cache_extra)
    from .llm import require_priced
    require_priced(kb, budget_usd, provider)
    if limit_reached(kb):
        return {"status": "limit_reached", "reason": "validation attempt budget exhausted; fix the errors and run "
                "`acadus-kb validate`, which resets the budget when it passes", "attempts": kb.config.get("validate.max_attempts")}
    with Lock(kb, command):
        log = RunLog(kb, command)
        ctx = Context(kb, log, offline=offline, provider=provider, budget_usd=budget_usd, user=user,
                      cache_extra=cache_extra)
        ctx.recard = set(recard or ())
        ctx.near_origins = dict(near_choices or {})
        if provider is None and kb.config.get("provider.kind") == "claude-cli":
            from .providers.claude_cli import ClaudeCLI
            log.data["claude_version"] = ClaudeCLI(kb.config).version()
        summary: dict = {"status": "success"}
        moved = set_aside_staging(kb)
        if moved:
            summary["previous_staging_moved_to"] = moved
        try:
            cands, sources_state = discover(ctx, extra_candidates, include_sources)
            from .delta import has_card
            carded_before = sum(1 for _, fm, _ in ctx.store.papers() if has_card(fm))
            log.event("stage", stage="intake", state="start")
            res = stage_intake(ctx, cands, sources_state)
            log.event("stage", stage="intake", state="done", new=res["new"])
            if kb.config.get("delta.auto") and carded_before >= int(kb.config.get("delta.min_existing") or 3):
                ctx.delta_for = list(res["new"]) + sorted(set(delta_also or ()) - set(res["new"]))
            summary["intake"] = {k: (len(v) if isinstance(v, list) else v) for k, v in res.items()}
            summary["new_papers"] = res["new"]
            if ctx.metadata_warnings:
                summary["metadata_warnings"] = ctx.metadata_warnings
            if only is not None:
                only = set(only) | set(res["new"]) | {m["paper_id"] for m in res["merged"]}
            log.event("stage", stage="acquire", state="start")
            acquired = stage_acquire(ctx, only, retry=retry_failed)
            summary["acquire"] = _counts(acquired)
            if acquired["merged_duplicates"]:
                summary["merged_duplicates"] = acquired["merged_duplicates"]
            log.event("stage", stage="acquire", state="done")
            from .stages import run_model_stages
            summary.update(run_model_stages(ctx, only=only, stale_limit=stale_limit))
            log.event("stage", stage="index", state="start")
            summary["index"] = idx.update(kb, Store(kb))
            log.event("stage", stage="index", state="done")
            from . import extensions
            if extensions.has_hook(kb, "after_sync"):
                log.data["budget_usd"] = budget_usd      # in the run log only, so a plain KB's summary and log are unchanged
            ext_results = extensions.run_hook(kb, "after_sync", summary, log)
            if ext_results:
                summary["extensions"] = ext_results
            if ctx._runner is not None and ctx._runner.fatal_error:
                summary["status"] = "partial"
                summary["reason"] = f"model provider unavailable, model stages skipped: {ctx._runner.fatal_error}"
            if kb.config.get("team.auto_commit") or pr or kb.config.get("team.mode") == "pr":
                from .team import finish_run
                summary["git"] = finish_run(kb, summary, pr=pr or kb.config.get("team.mode") == "pr")
        except ValidationFailed as e:
            summary = {"status": "failure", "stage": e.stage, "errors": e.errors[:50], "error_count": len(e.errors),
                       "staging": e.staging}
        finally:
            summary["cost_usd"] = log.total_cost()
            summary["run_log"] = str(log.path.relative_to(kb.root))
            log.finish(summary)
        return summary


def _counts(d: dict) -> dict:
    return {k: (len(v) if isinstance(v, list) else v) for k, v in d.items()}
