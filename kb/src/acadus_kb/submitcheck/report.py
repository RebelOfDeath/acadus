"""The report of a submission check and its findings."""
from __future__ import annotations

from dataclasses import dataclass, field

LABELS = ("wrong", "looks_wrong", "could_not_verify")
CHECKS = ("pages", "format", "anonymity", "sections", "references", "leftovers", "results")
MAX_EVIDENCE = 300


@dataclass
class Findings:
    venue: dict
    items: list[dict] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)

    def add(self, check: str, code: str, label: str, message: str, rule: dict | None = None, *,
            file: str | None = None, line: int | None = None, page: int | None = None, evidence: str | None = None) -> None:
        """`rule` is a rule object of the venue file. Without one, the finding
        names the venue's author instructions and says it publishes no rule."""
        if rule is None:
            rule = {"text": f"{short_name(self.venue)} publishes no rule for this. A reviewer would see it.", "url": self.venue["guide"]}
        if evidence:
            evidence = " ".join(evidence.split())
            if len(evidence) > MAX_EVIDENCE:
                evidence = evidence[:MAX_EVIDENCE - 3] + "..."
        self.items.append({"check": check, "code": code, "label": label, "message": message,
                           "rule": {"text": rule["text"], "url": rule["url"]},
                           "file": file, "line": line, "page": page, "evidence": evidence})

    def sorted(self) -> list[dict]:
        return sorted(self.items, key=lambda f: (LABELS.index(f["label"]), CHECKS.index(f["check"]),
                                                 f["file"] or "", f["line"] or 0, f["page"] or 0))


def short_name(venue: dict) -> str:
    return venue["name"].split(",")[0]


def summarise(items: list[dict]) -> dict:
    return {label: sum(1 for f in items if f["label"] == label) for label in LABELS}


def where(finding: dict) -> str:
    if finding.get("file"):
        return finding["file"] + (f":{finding['line']}" if finding.get("line") else "")
    return f"page {finding['page']}" if finding.get("page") else ""


def render_human(report: dict) -> list[str]:
    venue = report["venue"]
    lines = [f"{venue['name']} (rules read {venue['read']})"]
    lines += [f"warning: {w}" for w in report["warnings"]]
    for f in report["findings"]:
        at = where(f)
        lines.append(f"{f['label']:<17}{at + ': ' if at else ''}{f['message']}")
        if f["evidence"]:
            lines.append(f"{'':<17}{f['evidence']}")
        lines.append(f"{'':<17}rule: {f['rule']['text']} {f['rule']['url']}")
    lines += [f"note: {n}" for n in report["notes"]]
    s = report["summary"]
    lines.append(f"{len(report['findings'])} finding{'' if len(report['findings']) == 1 else 's'}: {s['wrong']} wrong, {s['looks_wrong']} looks wrong, "
                 f"{s['could_not_verify']} could not be verified")
    lines.append("not checked: " + "; ".join(report["not_checked"]))
    return lines
