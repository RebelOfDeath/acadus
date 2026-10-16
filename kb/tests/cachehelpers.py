"""Shared scaffolding for the paper cache tests: two or more knowledge bases
on one folder cache, papers with controllable text, and a scripted model
that counts its card calls."""
from __future__ import annotations

import random
import re
from pathlib import Path

from helpers import FakeModel, make_pdf

from acadus_kb.acquire import load_text, text_path
from acadus_kb.init import init
from acadus_kb.kb import KB, Store
from acadus_kb.markdown import join_doc, split_doc
from acadus_kb.pipeline import sync
from acadus_kb.providers.scripted import ScriptedProvider
from acadus_kb.util import sha256_text

WORDS = ("reliance trust assistant developer suggestion acceptance session observed condition novice expert latency "
         "review completion prompt context repository task study measure outcome correctness confidence interval "
         "participant interview survey tooling workflow quality defect refactoring testing debugging").split()

TITLE = "Trust Calibration in Code Assistants"
AUTHORS = ["Ada Lovelace"]
RESULTS = "Developers over-relied on suggestions in 41 percent of observed sessions across both teams."
RESULTS_V2 = "Reliance fell sharply once the retraining period ended for every participant in the cohort."
METHOD = "Participants were twelve professional developers recruited from three companies."
INTRO = "Trust calibration describes how well reliance on an assistant matches its actual reliability."
EXTRA = "Appendix material covers a replication with students and reports the interview protocol in detail."

DEF = "How well a person's reliance on an AI system matches the system's actual reliability."

SPECS = {
    "Calibration": {
        "concepts": [{"label": "Trust calibration", "needle": "Trust calibration describes", "relation": "introduces",
                      "definition": DEF, "parents": ["Human-AI interaction"]}],
        "claims": [{"text": "Over-reliance on suggestions appeared in 41% of sessions.", "needle": "Developers over-relied",
                    "strength": "reported-statistic"},
                   {"text": "The study had twelve participants.", "needle": "Participants were twelve",
                    "kind": "finding", "strength": "qualitative"}],
    },
    "Annual": {
        "claims": [{"text": "Adoption grew in every region.", "needle": "Adoption grew in every region"},
                   {"text": "Spending doubled.", "needle": "Spending doubled across the industry"}],
    },
}


def filler(seed: int, n: int = 260) -> str:
    rng = random.Random(seed)
    out = []
    for _ in range(n // 9):
        out.append(" ".join(rng.choice(WORDS) for _ in range(8)) + ".")
    return " ".join(out)


def sections(results: str = RESULTS, extra: str | None = None) -> dict[str, str]:
    s = {
        "Abstract": "We examine trust in assistants. " + filler(1, 90),
        "1 Introduction": INTRO + " " + filler(2),
        "2 Method": METHOD + " " + filler(3),
        "3 Results": results + " " + filler(4),
        "4 Limitations": "The sample of twelve developers limits generalization. " + filler(5, 90),
    }
    if extra:
        s["5 Appendix"] = extra + " " + filler(6, 40)
    return s


def paper_pdf(folder: Path, name: str, title: str = TITLE, authors=None, arxiv: str | None = "2401.00001v1",
              doi: str | None = None, **kw) -> Path:
    affiliation = "Delft University of Technology, Netherlands"
    if arxiv:
        affiliation += f"  arXiv:{arxiv} [cs.SE]"
    return make_pdf(folder / f"{name}.pdf", title, authors or AUTHORS, sections(**kw), doi=doi, affiliation=affiliation)


def make_kb(tmp_path: Path, name: str, cache: Path | None, near_hit: str = "ask", publish: bool = True,
            on_text_change: str | None = None, **extra) -> KB:
    root = tmp_path / name
    init(root, name=name)
    cfg = root / "acadus-kb.toml"
    text = cfg.read_text().replace('claude_bin = "claude"', 'claude_bin = "/nonexistent/claude"')
    if cache is not None:
        text += f'\n[cache]\nbackend = "folder"\npath = "{cache}"\nnear_hit = "{near_hit}"\npublish = {str(publish).lower()}\n'
        for k, v in extra.items():
            text += f'{k} = {v}\n'
    if on_text_change:
        text += f'\n[card]\non_text_change = "{on_text_change}"\n'
    cfg.write_text(text)
    return KB(root)


def provider(specs=SPECS) -> ScriptedProvider:
    return ScriptedProvider(FakeModel(specs))


def card_calls(p) -> int:
    return sum(1 for c in p.calls if c["stage"] == "card")


def run_sync(kb: KB, p=None, **kw) -> tuple[dict, ScriptedProvider]:
    p = p or provider()
    res = sync(kb, offline=True, provider=p, **kw)
    assert res["status"] == "success", res
    return res, p


def only_paper(kb: KB) -> tuple[str, dict]:
    papers = [(fm["paper_id"], fm) for _, fm, _ in Store(kb).papers()]
    assert len(papers) == 1, [p for p, _ in papers]
    return papers[0]


def card_record(kb: KB, pid: str | None = None) -> dict:
    store = Store(kb)
    pid = pid or only_paper(kb)[0]
    return store.doc(store.paper_rel(pid))[0]["extraction"]["stages"]["card"]


def replace_text(kb: KB, pid: str, new_text: str) -> str:
    """What acquire does when a paper's text changes: the new text goes into
    the text cache and the record's text_hash moves to it."""
    store = Store(kb)
    rel = store.paper_rel(pid)
    th = sha256_text(new_text)
    text_path(kb, th).write_text(new_text, encoding="utf-8")
    path = kb.root / rel
    fm, body = split_doc(path.read_text())
    fm["extraction"]["text_hash"] = th
    path.write_text(join_doc(fm, body))
    kb.git("add", "-A")
    kb.git("commit", "-qm", "text changed")
    return th


def edited_text(kb: KB, pid: str, old: str, new: str) -> str:
    fm = Store(kb).doc(Store(kb).paper_rel(pid))[0]
    text = load_text(kb, fm)
    flat = re.sub(r"\s+", " ", text)
    assert old in flat, old
    return flat.replace(old, new)


def proposals(kb: KB, folder: str = "open") -> list[dict]:
    store = Store(kb)
    return [store.read_json(r) for r in store.list(f"proposals/{folder}", ".json")]


def intake_only(kb):
    """Intake and acquire without the model stages, to look at a plan with local text."""
    from acadus_kb.kb import RunLog
    from acadus_kb.pipeline import Context, discover, stage_acquire, stage_intake
    ctx = Context(kb, RunLog(kb, "t"), offline=True)
    cands, state = discover(ctx)
    stage_intake(ctx, cands, state)
    stage_acquire(ctx)
