"""Result records: what a run, or several, showed about one version of an idea.

`results/<id>.md` holds the frontmatter (the idea version tested, the outcome, the statement a person wrote, and
the runs with the fingerprints that make them checkable without the project) and a body rendered from it, followed
by the human-owned `## Notes`. This module is the data: ids, the render, the mapping from the plugin's run export
to a run entry, the reproducibility note, and the writer that records a result and files the status proposal it
earns. Nothing here calls a model.

The run export is `acadus-run/1` or `acadus-run/2` (docs/agents/kb/ideation.md, "The run export format"; acadus-exp owns the
second). The one function that maps the export's camelCase fingerprint to the result's snake_case is `run_from_export`.
A result may also carry an `experiment` block (the id and the aggregate of an `acadus-experiment-bundle/1` manifest,
`experiment_block`), and a run entry may carry the `implementation` that stood behind its producer."""
from __future__ import annotations

import json
import re
from pathlib import Path

import jsonschema

from acadus_kb import index, kbid
from acadus_kb.kb import KBError, Lock, Store
from acadus_kb.markdown import join_doc, render_sections, split_doc, split_sections, table
from acadus_kb.proposals import file_proposal
from acadus_kb.util import normalize_label, short_hash
from acadus_kb.validate import Validator

from . import model, ops, refs

DIR = "results"
OUTCOMES = ("supports", "contradicts", "mixed", "inconclusive")
EXPORT_FORMAT = "acadus-run/1"
EXPORT_FORMAT_2 = "acadus-run/2"
EXPORT_SCHEMAS = {EXPORT_FORMAT: "run-export.schema.json", EXPORT_FORMAT_2: "run-export-2.schema.json"}
BUNDLE_FORMAT = "acadus-experiment-bundle/1"
BUNDLE_SCHEMA = "experiment-bundle.schema.json"
ID_RE = re.compile(r"^result-[a-z0-9-]+-[a-z2-7]{6}$")
TESTS_RE = re.compile(r"^(idea-[a-z0-9-]+-[a-z2-7]{6})@([1-9][0-9]*)$")
SECTIONS = ["Statement", "Runs", "Notes"]
DERIVED = ["Statement", "Runs"]
KEY_ORDER = ["result_id", "tests", "outcome", "statement", "runs", "experiment", "authors", "created_at", "created_by"]
RUN_KEY_ORDER = ["ref", "project", "producer_id", "script", "inputs", "run_id", "exit_code", "at", "duration_ms",
                 "timed_out", "cancelled", "failed", "in_git", "artifacts", "fingerprint", "env", "runner", "state", "experiment_id",
                 "environment_identity", "target", "params", "seed", "implementation"]
EXPERIMENT_KEY_ORDER = ["id", "producer", "aggregate"]
MAX_RUNS = 50
MAX_EXPORT_BYTES = 1_000_000
MAX_BUNDLE_BYTES = 200_000
MAX_CONFIGURATIONS = 50
MAX_METRICS = 50
TABLE_ROWS = 40
MAX_PARAMS_CHARS = 20_000


def rel_of(result_id: str) -> str:
    return f"{DIR}/{result_id}.md"


def id_of(rel: str) -> str:
    return rel.rsplit("/", 1)[-1][:-3]


def is_result_id(node_id: str) -> bool:
    return bool(ID_RE.match(node_id or ""))


def new_id(statement: str, seed: str, taken=()) -> str:
    slug = model.slug_words(statement)
    n = 0
    while True:
        result_id = f"result-{slug}-{short_hash(normalize_label(statement), seed, str(n))}"
        if result_id not in taken:
            return result_id
        n += 1


def order(fm: dict) -> dict:
    out = {k: fm[k] for k in KEY_ORDER if k in fm}
    out.update({k: v for k, v in fm.items() if k not in out})
    if isinstance(out.get("experiment"), dict):
        e = out["experiment"]
        out["experiment"] = {**{k: e[k] for k in EXPERIMENT_KEY_ORDER if k in e}, **{k: v for k, v in e.items() if k not in EXPERIMENT_KEY_ORDER}}
    if isinstance(out.get("runs"), list):
        out["runs"] = [{**{k: r[k] for k in RUN_KEY_ORDER if k in r}, **{k: v for k, v in r.items() if k not in RUN_KEY_ORDER}}
                       if isinstance(r, dict) else r for r in out["runs"]]
    return out


def parse_tests(tests: str) -> tuple[str, int]:
    """`(idea id, version)` of a stored `tests` value (the short form). ValueError when it is not one."""
    m = TESTS_RE.match(tests or "")
    if not m:
        raise ValueError(f"{tests!r} is not <idea id>@<n>")
    return m.group(1), int(m.group(2))


# The run export ----------------------------------------------------------------------------

_EXPORT_SCHEMAS: dict = {}
_DRIVE = re.compile(r"^[A-Za-z]:")


def _fail(where: str, why: str):
    raise KBError(f"{where}: {why}")


def export_schema(fmt: str = EXPORT_FORMAT) -> dict:
    """The packaged schema for one export format (`acadus-run/1` by default)."""
    if fmt not in _EXPORT_SCHEMAS:
        _EXPORT_SCHEMAS[fmt] = json.loads((Path(__file__).parent / "schema" / EXPORT_SCHEMAS[fmt]).read_text(encoding="utf-8"))
    return _EXPORT_SCHEMAS[fmt]


def path_problem(path) -> str | None:
    """Why a path from a run export is not a plain relative path inside the project, or None."""
    if not isinstance(path, str) or not path.strip():
        return "is empty"
    if "\x00" in path or "\\" in path:
        return "has a NUL or a backslash; write it with forward slashes"
    if path.startswith("/") or _DRIVE.match(path):
        return "is absolute; write it relative to the project"
    if any(part == ".." for part in path.split("/")):
        return "leaves the project with `..`"
    return None


def _field(error) -> str:
    """The dotted name of the field a schema error is about (a missing property names the property)."""
    parts = [str(p) for p in error.absolute_path]
    if error.validator == "required":
        missing = [k for k in error.validator_value if k not in (error.instance or {})]
        parts.append(missing[0] if missing else "?")
    return ".".join(parts) or "(the export)"


def schema_problems(export, where: str) -> None:
    """Validates one export against the schema its `format` names (`run-export.schema.json` for `acadus-run/1`,
    `run-export-2.schema.json` for `acadus-run/2`) and raises a KBError that names the field. The format value is
    checked first, so an unknown format is reported as such."""
    if not isinstance(export, dict):
        _fail(where, "a run export is one JSON object")
    fmt = export.get("format")
    if fmt not in EXPORT_SCHEMAS:
        _fail(where, f"unknown run export format {fmt!r}; this acadus-kb reads {EXPORT_FORMAT!r} and {EXPORT_FORMAT_2!r}")
    cls = jsonschema.Draft7Validator if fmt == EXPORT_FORMAT else jsonschema.Draft202012Validator
    errs = sorted(cls(export_schema(fmt)).iter_errors(export), key=lambda e: [str(p) for p in e.absolute_path])
    if errs:
        e = errs[0]
        field = _field(e)
        msg = f"{field} is required" if e.validator == "required" else f"{field}: {e.message}"
        if e.validator == "pattern":
            msg = f"{field} {e.instance!r} does not match {e.validator_value}"
        _fail(where, msg + (f" (and {len(errs) - 1} more problems)" if len(errs) > 1 else ""))


def run_failed(run: dict) -> bool:
    """A run that exited nonzero, timed out, or was cancelled."""
    return bool(run.get("exit_code")) or bool(run.get("timed_out")) or bool(run.get("cancelled"))


def commit_problem(run: dict) -> str | None:
    """A null commit is allowed only when the tree was dirty or the project is not under git (`in_git: false`), and
    a project that is not under git has no commit."""
    fp = run.get("fingerprint") or {}
    commit = fp.get("produced_at_commit")
    if commit is None and not fp.get("produced_dirty") and run.get("in_git") is not False:
        return ("a null commit needs `producedDirty: true` (a dirty tree) or `in_git: false` in the run object "
                "(a project not under git)")
    if commit is not None and run.get("in_git") is False:
        return "`in_git: false` and a commit contradict each other"
    return None


def entry_problems(run: dict) -> list[str]:
    """What is wrong with the paths and hashes of one run entry (shared by the export mapping and the validator)."""
    out = []
    for label, value in [("script", run.get("script"))] + [(f"inputs[{i}]", v) for i, v in enumerate(run.get("inputs") or [])] \
            + [(f"artifact {a.get('id')} path", a.get("path")) for a in run.get("artifacts") or []]:
        if value is None:
            continue
        why = path_problem(value)
        if why:
            out.append(f"{label} {value!r} {why}")
    declared = {a.get("id") for a in run.get("artifacts") or []}
    stray = sorted(set((run.get("fingerprint") or {}).get("outputs_hash") or {}) - declared)
    if stray:
        out.append(f"fingerprint.outputs_hash names artifacts the producer does not declare: {', '.join(stray)}")
    why = commit_problem(run)
    if why:
        out.append(why)
    if bool(run.get("failed")) != run_failed(run):
        out.append("`failed` must be true exactly when the exit code is nonzero or the run timed out or was cancelled")
    why = state_problem(run)
    if why:
        out.append(why)
    fp = run.get("fingerprint") or {}
    if fp.get("patch_hash") and not fp.get("produced_dirty"):
        out.append("fingerprint.patch_hash names uncommitted changes, but the run says the tree was clean")
    if run.get("params") is not None and len(json.dumps(run["params"], default=str)) > MAX_PARAMS_CHARS:
        out.append(f"params are over {MAX_PARAMS_CHARS} characters")
    return out


def state_problem(run: dict) -> str | None:
    """`state` (acadus-run/2) must agree with the failed rule: `failed` and `cancelled` exactly when the exit code is
    nonzero or the run timed out or was cancelled. A run without a `state` has nothing to disagree with."""
    state = run.get("state")
    if state is None or (state in ("failed", "cancelled")) == run_failed(run):
        return None
    detail = (f"exit_code is {run.get('exit_code', 0)}, timed_out is {bool(run.get('timed_out'))}, "
              f"cancelled is {bool(run.get('cancelled'))}")
    verdict = "does not count as failed" if state in ("failed", "cancelled") else "counts as failed"
    return f"state is {state!r} but {detail}, so the run {verdict}; the fields state and exit_code, timed_out, cancelled disagree"


def _target_summary(target) -> dict | None:
    """The name and the three kinds of a run's target, nothing else (the export already holds no more)."""
    if not isinstance(target, dict):
        return None
    out = {}
    if target.get("name"):
        out["name"] = target["name"]
    for part in ("host", "scheduler", "environment"):
        if isinstance(target.get(part), dict) and target[part].get("kind"):
            out[part] = {"kind": target[part]["kind"]}
    return out or None


def run_from_export(export, where: str = "run export", allow_failed: bool = False) -> tuple[dict, list[dict]]:
    """Maps one `acadus-run/1` or `acadus-run/2` export to `(run entry, tests entries)`. The export is validated against
    the schema its `format` names first. This is the only place the plugin's names (`inputsHash`, `producedAtCommit`, ...)
    become the result's (`inputs_hash`, `produced_at_commit`, ...). Absent keys mean what a Kotlin serializer that
    omits defaults means: `exit_code` 0, `timed_out`, `cancelled`, and `producedDirty` false, `in_git` true. A failed run
    (a nonzero exit code, a timeout, a cancellation) is refused unless `allow_failed`. Each output hash is kept once,
    in the fingerprint. The keys only `acadus-run/2` has (`runner`, `state`, `experiment_id`, `environment_identity`,
    `target`, `params`, `seed`, `implementation`, `fingerprintVersion`, `patchHash`) are kept when present, under the same names in
    snake_case, and a v1 export maps exactly as before."""
    schema_problems(export, where)
    producer, run, fp = export["producer"], export["run"], export["fingerprint"]
    project, producer_id, run_id = export["project"], producer["id"], run["run_id"]
    if fp.get("producerId") not in (None, producer_id):
        _fail(where, f"fingerprint.producerId {fp.get('producerId')!r} is not producer.id {producer_id!r}")
    ref = refs.run_ref(project, producer_id, run_id)
    out = {"ref": ref, "project": project, "producer_id": producer_id}
    if producer.get("script"):
        out["script"] = producer["script"]
    if producer.get("inputs"):
        out["inputs"] = list(producer["inputs"])
    out["run_id"] = run_id
    out["exit_code"] = run.get("exit_code", 0)
    if run.get("timestamp"):
        out["at"] = str(run["timestamp"])
    if run.get("duration_ms") is not None:
        out["duration_ms"] = run["duration_ms"]
    if run.get("timed_out"):
        out["timed_out"] = True
    if run.get("cancelled"):
        out["cancelled"] = True
    if run_failed(out):
        out["failed"] = True
    if run.get("in_git") is False:
        out["in_git"] = False
    for key in ("runner", "state", "experiment_id", "seed"):
        if run.get(key) is not None:
            out[key] = run[key]
    impl = run.get("implementation")
    if isinstance(impl, dict):
        out["implementation"] = {k: impl[k] for k in ("id", "plan", "idea", "base_commit", "head_commit")}
    ident = run.get("environment_identity")
    if isinstance(ident, dict):
        out["environment_identity"] = {"kind": ident["kind"], "identity": ident["identity"]}
    target = _target_summary(run.get("target"))
    if target:
        out["target"] = target
    if run.get("params"):
        out["params"] = run["params"]
    out["artifacts"] = [{"id": a["id"], "kind": a["kind"], "path": a["path"]} for a in producer.get("artifacts") or []]
    out["fingerprint"] = {"inputs_hash": fp["inputsHash"], "outputs_hash": dict(fp.get("outputsHash") or {}),
                          "produced_at_commit": fp["producedAtCommit"], "produced_at": fp.get("producedAtIso"),
                          "produced_dirty": bool(fp.get("producedDirty", False))}
    if fp.get("fingerprintVersion") is not None:
        out["fingerprint"]["fingerprint_version"] = fp["fingerprintVersion"]
    if fp.get("patchHash"):
        out["fingerprint"]["patch_hash"] = fp["patchHash"]
    env = run.get("env_signature")
    if isinstance(env, dict):
        kept = {k: env[k] for k in ("python_version", "deps_hash") if env.get(k)}
        if kept:
            out["env"] = kept
    problems = entry_problems(out)
    if problems:
        _fail(where, problems[0])
    if out.get("failed") and not allow_failed:
        why = ("timed out" if out.get("timed_out") else "was cancelled" if out.get("cancelled")
               else f"exited with code {out['exit_code']}")
        _fail(where, f"the run {ref} {why}; a failed run backs no result unless you allow it "
                     f"(--allow-failed-runs, or `allow_failed_runs: true` for the tool)")
    named = [{"kb": t.get("kb"), "idea": t["idea"], "version": t["version"]} for t in export.get("tests") or []]
    return out, named


def load_export(path: str | Path) -> dict:
    p = Path(path)
    try:
        if p.stat().st_size > MAX_EXPORT_BYTES:
            raise KBError(f"{p}: a run export is a small JSON file (this one is over {MAX_EXPORT_BYTES // 1000} KB)")
        return json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise KBError(f"{p}: cannot read the run export: {e}")


# The experiment bundle ---------------------------------------------------------------------

_BUNDLE_SCHEMA: dict = {}


def bundle_schema() -> dict:
    if not _BUNDLE_SCHEMA:
        _BUNDLE_SCHEMA.update(json.loads((Path(__file__).parent / "schema" / BUNDLE_SCHEMA).read_text(encoding="utf-8")))
    return _BUNDLE_SCHEMA


def load_bundle(path: str | Path) -> dict:
    """Reads a bundle manifest (`bundle.json`, written by `acadus-exp experiment export`). At most MAX_BUNDLE_BYTES."""
    p = Path(path)
    try:
        if p.stat().st_size > MAX_BUNDLE_BYTES:
            raise KBError(f"{p}: an experiment bundle manifest is a small JSON file (this one is over {MAX_BUNDLE_BYTES // 1000} KB)")
        return json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise KBError(f"{p}: cannot read the experiment bundle manifest: {e}")


def experiment_block(bundle, runs: list[dict], where: str = "experiment bundle") -> dict:
    """The `experiment` block of a result, from an `acadus-experiment-bundle/1` manifest and the run entries the result
    cites: the experiment id, its producer, and the aggregate (the metrics and, per configuration, the runs it covers
    and `n`, `mean`, `std`, `min`, `max` of each metric). Refuses a manifest that is not valid, a cited run that does not
    carry the experiment's id, and an aggregate that covers other runs than the ones cited."""
    if not isinstance(bundle, dict):
        _fail(where, "an experiment bundle manifest is one JSON object")
    if bundle.get("format") != BUNDLE_FORMAT:
        _fail(where, f"unknown experiment bundle format {bundle.get('format')!r}; this acadus-kb reads {BUNDLE_FORMAT!r}")
    if len(json.dumps(bundle, default=str)) > MAX_BUNDLE_BYTES:
        _fail(where, f"the manifest is over {MAX_BUNDLE_BYTES // 1000} KB")
    errs = sorted(jsonschema.Draft202012Validator(bundle_schema()).iter_errors(bundle), key=lambda e: [str(p) for p in e.absolute_path])
    if errs:
        e = errs[0]
        field = _field(e)
        msg = f"{field} is required" if e.validator == "required" else f"{field}: {e.message}"
        _fail(where, msg + (f" (and {len(errs) - 1} more problems)" if len(errs) > 1 else ""))
    exp_id = bundle["experiment_id"]
    for r in runs:
        got = r.get("experiment_id")
        if got != exp_id:
            _fail(where, f"the run {r['ref']} " + (f"carries experiment_id {got!r}" if got else "carries no experiment_id")
                  + f", not the bundle's experiment {exp_id!r}; a result cites the runs of one experiment")
    block: dict = {"id": exp_id}
    if bundle.get("producer"):
        block["producer"] = bundle["producer"]
    agg = bundle.get("aggregate")
    if agg:
        covered = {rid for c in agg["configurations"] for rid in c["run_ids"]}
        cited = {r["run_id"] for r in runs}
        if covered != cited:
            extra, missing = sorted(covered - cited), sorted(cited - covered)
            why = "; ".join(x for x in ((f"it covers runs that are not cited: {', '.join(extra[:5])}" if extra else ""),
                                        (f"the cited runs {', '.join(missing[:5])} are not in it" if missing else "")) if x)
            _fail(where, f"the aggregate does not match the cited runs ({why}); cite every finished run of the experiment")
        block["aggregate"] = {"metrics": list(agg["metrics"]),
                              "configurations": [{"id": c["id"], "key": c["key"], **({"params": c["params"]} if c.get("params") else {}),
                                                  "run_ids": list(c["run_ids"]),
                                                  "metrics": {m: {k: v[k] for k in ("n", "mean", "std", "min", "max")}
                                                              for m, v in c["metrics"].items()}} for c in agg["configurations"]]}
    return block


# Reproducibility ---------------------------------------------------------------------------

def reproducibility(run: dict) -> dict:
    """What a reader may expect when rerunning this run: `reproducible` is true only for a run produced from a
    clean tree at a recorded commit. A dirty run is allowed and says so; a run with no commit is marked
    "not reproducible from a commit"."""
    note = _reproducibility(run)
    _v2_note(run, note)
    failed = bool(run.get("failed")) or run_failed(run)
    note["failed"] = failed
    if failed:
        how = ("timed out" if run.get("timed_out") else "was cancelled" if run.get("cancelled")
               else f"exited with code {run.get('exit_code')}")
        note["note"] = f"This run failed ({how}). " + note["note"]
    return note


def _v2_note(run: dict, note: dict) -> None:
    """Adds what an `acadus-run/2` run carries to the note: the environment identity, the patch hash of a dirty run,
    and which fingerprint rules made the inputs hash. A run without those fields keeps its note as it was. Nothing in
    acadus-kb recomputes an inputs hash, so a run with `fingerprint_version` 2 is never read with the version 1 rules."""
    fp = run.get("fingerprint") or {}
    ident, patch, version = run.get("environment_identity"), fp.get("patch_hash"), fp.get("fingerprint_version")
    extra = []
    if ident:
        note["environment_identity"] = dict(ident)
        extra.append(f"Environment: {ident['kind']} {ident['identity']}.")
    if patch and fp.get("produced_dirty"):
        note["patch_hash"] = patch
        extra.append(f"The patch hash {patch} identifies the uncommitted changes.")
    if version is not None:
        note["fingerprint_version"] = version
        extra.append(f"The inputs hash follows version {version} of the fingerprint rules.")
    if extra:
        note["note"] += " " + " ".join(extra)


def _reproducibility(run: dict) -> dict:
    fp = run.get("fingerprint") or {}
    commit, dirty = fp.get("produced_at_commit"), bool(fp.get("produced_dirty"))
    if not commit:
        why = ("the working tree had uncommitted changes and no commit was recorded" if dirty
               else "the project is not under git" if run.get("in_git") is False else "no commit was recorded")
        return {"reproducible": False, "commit": None, "dirty": dirty, "note": f"Not reproducible from a commit: {why}."}
    if dirty:
        return {"reproducible": False, "commit": commit, "dirty": True,
                "note": f"Produced with uncommitted changes on top of commit {commit[:12]}; the commit alone does not reproduce it."}
    return {"reproducible": True, "commit": commit, "dirty": False,
            "note": f"Produced from a clean tree at commit {commit[:12]}; check out that commit, rerun, and compare the hashes."}


# Rendering ---------------------------------------------------------------------------------

def _line(text) -> str:
    return " ".join(str(text if text is not None else "").split())


def target_text(target: dict) -> str:
    parts = [f"{p} {target[p]['kind']}" for p in ("host", "scheduler", "environment") if (target.get(p) or {}).get("kind")]
    return " ".join(x for x in [target.get("name") or "", f"({', '.join(parts)})" if parts else ""] if x)


def implementation_text(impl: dict) -> str:
    """`impl-id (plan, idea@v, base..head)` with the commits cut to 12 characters."""
    return f"{_line(impl['id'])} (plan {_line(impl['plan'])}, {_line(impl['idea'])}, {impl['base_commit'][:12]}..{impl['head_commit'][:12]})"


def run_details(r: dict, params_width: int = 120) -> str:
    """One compact line for the `acadus-run/2` fields of a run entry (experiment, environment, target summary, params,
    seed), empty for a run that has none, so a result of v1 runs renders as it always did."""
    out = []
    if r.get("experiment_id"):
        out.append(f"experiment {_line(r['experiment_id'])}")
    if r.get("implementation"):
        out.append(f"implementation {implementation_text(r['implementation'])}")
    if r.get("environment_identity"):
        out.append(f"environment {_line(r['environment_identity']['kind'])} {_line(r['environment_identity']['identity'])}")
    if r.get("target"):
        out.append(f"target {_line(target_text(r['target']))}")
    if r.get("params"):
        text = json.dumps(r["params"], sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)
        out.append(f"params {_line(text[:params_width] + ('...' if len(text) > params_width else ''))}")
    if r.get("seed") is not None:
        out.append(f"seed {r['seed']}")
    return "; ".join(out)


def _num(x) -> str:
    return "" if x is None else f"{x:.6g}"


def experiment_text(exp: dict) -> str:
    """The experiment's line and its aggregate as a table (a row per configuration and metric, at most TABLE_ROWS)."""
    agg = exp.get("aggregate")
    if not agg:
        return f"Experiment `{exp['id']}`."
    runs = sum(len(c["run_ids"]) for c in agg["configurations"])
    head = (f"Experiment `{exp['id']}`: aggregate over {runs} run{'s' if runs != 1 else ''} "
            f"in {len(agg['configurations'])} configuration{'s' if len(agg['configurations']) != 1 else ''}.")
    rows = [[c["key"], m, v["n"], _num(v["mean"]), _num(v["std"]), _num(v["min"]), _num(v["max"])]
            for c in agg["configurations"] for m, v in c["metrics"].items()]
    if not rows:
        return head
    more = f"\n\n_{len(rows) - TABLE_ROWS} more rows are in the frontmatter._" if len(rows) > TABLE_ROWS else ""
    return head + "\n\n" + table(["Configuration", "Metric", "n", "Mean", "Std", "Min", "Max"], rows[:TABLE_ROWS]) + more


def derived_sections(fm: dict) -> dict[str, str]:
    """The machine-owned sections, from the frontmatter alone (whether the idea still exists is left to `get`)."""
    names = ", ".join(a["id"] for a in fm.get("authors") or [])
    try:
        idea, n = parse_tests(fm["tests"])
        tests = f"Tests [[ideas/{idea}]] version {n}."
    except ValueError:
        tests = f"Tests {fm['tests']}."
    head = f"*Outcome: {fm['outcome']}. {tests} Authors: {names or 'none'}.*"
    out = {"Statement": f"{head}\n\n{fm['statement'].strip()}"}
    rows = []
    for r in fm.get("runs") or []:
        fp = r.get("fingerprint") or {}
        commit = fp.get("produced_at_commit")
        hashes = fp.get("outputs_hash") or {}
        arts = ", ".join(f"{a['id']} ({a['kind']}) {(hashes.get(a['id']) or '')[:12]}".rstrip() for a in r.get("artifacts") or [])
        exit_ = "" if r.get("exit_code") is None else str(r["exit_code"])
        if r.get("timed_out"):
            exit_ += " timed out"
        if r.get("cancelled"):
            exit_ += " cancelled"
        if r.get("failed"):
            exit_ = (exit_ + " FAILED").strip()
        rows.append([f"`{r['ref']}`", r["producer_id"], exit_, r.get("at") or "",
                     commit[:12] if commit else "none", "yes" if fp.get("produced_dirty") else "no", arts])
    out["Runs"] = table(["Run", "Producer", "Exit", "At", "Commit", "Dirty", "Artifacts"], rows) if rows else "_No runs._"
    lines = [f"- `{r['ref']}`: {detail}" for r in fm.get("runs") or [] if (detail := run_details(r))]
    if rows and lines:
        out["Runs"] += "\n\n" + "\n".join(lines)
    if fm.get("experiment"):
        out["Runs"] += "\n\n" + experiment_text(fm["experiment"])
    return out


def render(fm: dict, notes: str = "") -> str:
    fm = order(fm)
    return join_doc(fm, render_sections({**derived_sections(fm), "Notes": notes}, SECTIONS, tail="Notes"))


def parse(text: str) -> tuple[dict, dict[str, str]]:
    fm, body = split_doc(text)
    return fm, split_sections(body, SECTIONS, tail="Notes")


def drift(fm: dict, sections: dict[str, str]) -> list[str]:
    fresh = derived_sections(fm)
    return [n for n in DERIVED if sections.get(n, "").strip() != fresh[n].strip()]


# Reading and writing -----------------------------------------------------------------------

def ids(store) -> list[str]:
    return [id_of(r) for r in store.list(DIR)]


def load(store, result_id: str) -> tuple[dict, str]:
    text = store.read(rel_of(result_id)) if is_result_id(result_id) else None
    if text is None:
        raise KBError(f"no result {result_id!r}")
    try:
        fm, sections = parse(text)
    except ValueError as e:
        raise KBError(f"{rel_of(result_id)}: {e}")
    return fm, sections.get("Notes", "")


def idea_problem(store, idea_id: str, version: int) -> str | None:
    """Why `<idea id>@<version>` does not exist in this KB, or None."""
    try:
        fm, _ = ops.load(store, idea_id)
    except KBError:
        return f"no idea {idea_id!r} in this knowledge base"
    if version != fm["version"] and version not in {v["version"] for v in fm.get("versions") or []}:
        return f"{idea_id} has no version {version} (it is at version {fm['version']})"
    return None


def orphan_reason(store, tests: str) -> str | None:
    """Why a result's idea version cannot be found now (computed on read; never an error)."""
    try:
        idea_id, n = parse_tests(tests)
    except ValueError:
        return f"{tests!r} is not an idea version reference"
    return idea_problem(store, idea_id, n)


def _tests_target(kb, store, tests: str | None, exports: list[dict], allow_failed: bool = False) -> tuple[list[dict], tuple[str, int]]:
    """Maps the exports to run entries and settles which idea version they test, refusing a mismatch."""
    kb_id = kbid.get(kb)
    want = None
    if tests:
        try:
            other, idea_id, n = refs.parse_idea_ref(tests)
        except ValueError as e:
            raise KBError(str(e))
        if other and other != kb_id:
            raise KBError(f"--tests names knowledge base {other}, but this knowledge base is {kb_id or 'without an id'}")
        want = (idea_id, n)
    runs, named_all = [], []
    for i, export in enumerate(exports, 1):
        where = f"run export {i}"
        run, named = run_from_export(export, where, allow_failed)
        runs.append(run)
        if not named:
            continue
        mine = [t for t in named if t["kb"] in (None, kb_id)]
        if not mine:
            other = sorted({t["kb"] for t in named})
            raise KBError(f"{where} ({run['ref']}) names knowledge base {', '.join(other)} in its tests, but this "
                          f"knowledge base is {kb_id or 'without an id (`acadus-kb id --create` gives it one)'}")
        pairs = {(t["idea"], t["version"]) for t in mine}
        if want and want not in pairs:
            raise KBError(f"{where} ({run['ref']}) says it tests {', '.join(f'{a}@{b}' for a, b in sorted(pairs))}, "
                          f"which is not {want[0]}@{want[1]}")
        named_all.append(pairs)
    if want is None:
        pairs = set().union(*named_all) if named_all else set()
        if len(pairs) != 1:
            raise KBError("pass --tests IDEA@N: " + ("the run exports name no idea version" if not pairs else
                          "the run exports name several (" + ", ".join(f"{a}@{b}" for a, b in sorted(pairs)) + ")"))
        want = next(iter(pairs))
    seen = set()
    for run in runs:
        if run["ref"] in seen:
            raise KBError(f"the run {run['ref']} is given twice")
        seen.add(run["ref"])
    return runs, want


def status_proposal(store, idea: dict, result: dict, who: str) -> dict | None:
    """Files the `ideation-status` proposal a result earns: a draft or active idea to `tested`, a tested idea whose
    result `contradicts` to `revised`, nothing otherwise, and nothing for a result with a failed run. Never sets the
    status. The result's id is in the patch, so each result has its own proposal and a person's rejection of one never
    suppresses another's."""
    if any(r.get("failed") for r in result["runs"]):
        return None
    status = idea["status"]
    if status in ("draft", "active"):
        new = "tested"
    elif status == "tested" and result["outcome"] == "contradicts":
        new = "revised"
    else:
        return None
    n = parse_tests(result["tests"])[1]
    at_version = f" (the idea is at version {idea['version']})" if n != idea["version"] else ""
    p = file_proposal(
        store, "ideation-status", summary=f"Mark {idea['idea_id']} {new}: result {result['result_id']} ({result['outcome']})",
        rationale=f"Result {result['result_id']} ({result['outcome']}) tests {result['tests']}{at_version}: "
                  f"{_line(result['statement'])[:300]}",
        evidence=[{"paper_id": result["result_id"], "kind": "result", "quote": result["statement"]}],
        patch={"idea_id": idea["idea_id"], "status": new, "result": result["result_id"]}, created_by="ideation-result")
    return {"proposal": p["id"], "status": new, "previous": status, "filed": not p.get("decision"),
            **({"already": p["decision"]["outcome"]} if p.get("decision") else {})}


def create(kb, store, *, tests: str | None, outcome: str, statement: str, exports: list[dict], who: str,
           now: str | None = None, allow_failed: bool = False, experiment: dict | None = None) -> dict:
    """Writes a result onto `store` and files its status proposal. Returns `{frontmatter, status_proposal}`. `experiment`
    is an `acadus-experiment-bundle/1` manifest; the result then carries its `experiment` block."""
    if outcome not in OUTCOMES:
        raise KBError(f"outcome must be one of {', '.join(OUTCOMES)}, not {outcome!r}")
    bad = model.check_text(statement=statement)
    if bad:
        raise KBError(bad)
    if not exports:
        raise KBError("a result cites at least one run: pass --run FILE")
    if sum(len(json.dumps(e, default=str)) for e in exports) > MAX_EXPORT_BYTES:
        raise KBError(f"the run exports are over {MAX_EXPORT_BYTES // 1000} KB together")
    if len(exports) > MAX_RUNS:
        raise KBError(f"a result cites at most {MAX_RUNS} runs")
    runs, (idea_id, n) = _tests_target(kb, store, tests, exports, allow_failed)
    why = idea_problem(store, idea_id, n)
    if why:
        raise KBError(why)
    block = experiment_block(experiment, runs) if experiment is not None else None
    now = now or model.stamp()
    rid = new_id(statement, f"{now}|{who}|{idea_id}@{n}", taken=set(ids(store)))
    fm = {"result_id": rid, "tests": f"{idea_id}@{n}", "outcome": outcome, "statement": statement.strip(),
          "runs": runs, "authors": [model.author(who)], "created_at": now, "created_by": who}
    if block is not None:
        fm["experiment"] = block
    fm = order(fm)
    store.write(rel_of(rid), render(fm))
    idea, _ = ops.load(store, idea_id)
    return {"frontmatter": fm, "status_proposal": status_proposal(store, idea, fm, who)}


def record(kb, *, tests: str | None, outcome: str, statement: str, exports: list[dict], who: str,
           allow_failed: bool = False, experiment: dict | None = None) -> dict:
    """The whole write: lock, stage the result and its proposal, pass the validation gate, update the index. Used
    by the CLI and by the `result_record` tool. Does not commit to git (like every ideation write)."""
    with Lock(kb, "ideation result add"):
        store = Store(kb)
        made = create(kb, store, tests=tests, outcome=outcome, statement=statement, exports=exports, who=who, allow_failed=allow_failed,
                      experiment=experiment)
        res = store.commit(Validator(kb))
        if res["status"] != "success":
            return {"status": "failure", "errors": res["errors"][:50], "staging": res.get("staging")}
    index.update(kb)
    fm = made["frontmatter"]
    out = {"status": "success", "result": brief(fm, kb), "status_proposal": made["status_proposal"]}
    return out


def brief(fm: dict, kb=None) -> dict:
    kb_id = kbid.get(kb) if kb is not None else None
    idea_id, n = parse_tests(fm["tests"])
    return {"id": fm["result_id"], "tests": fm["tests"], "tests_ref": refs.idea_ref(idea_id, n, kb_id),
            "outcome": fm["outcome"], "statement": fm["statement"], "runs": len(fm.get("runs") or []),
            **({"experiment": fm["experiment"]["id"]} if fm.get("experiment") else {})}
