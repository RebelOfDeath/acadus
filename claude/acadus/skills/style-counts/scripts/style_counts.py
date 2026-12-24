#!/usr/bin/env python3
"""Counts a few style features in .tex files, per 1,000 words, with line numbers.

    python3 style_counts.py paper/main.tex [more.tex ...] [--json]

The matching is rough and needs no parser. The output lists places to reread. It is no evidence of who
wrote a text. Standard library only, Python 3.9 or newer.
"""

from __future__ import annotations

import argparse
import bisect
import json
import re
import sys
from pathlib import Path

NOTE = (
    "These are places to look at, found by rough word matching. They say nothing about who wrote the text.\n"
    "Compare with your own earlier papers. Sources and limits are in the skill's SKILL.md."
)

# Parts that are not prose. One expression, so that whichever starts first wins: a "$" in a comment is a
# comment, and a "%" in verbatim text is not one.
OPAQUE = re.compile(
    r"(?P<keep>\\[\\$%])"
    r"|%[^\n]*"
    r"|\\begin\{(?P<verb>verbatim\*?|lstlisting|minted|filecontents\*?|comment)\}.*?\\end\{(?P=verb)\}"
    r"|\\(?:verb|lstinline)\*?(?P<delim>[^A-Za-z*\s{\[]).*?(?P=delim)"
    r"|\$\$.*?\$\$|\$(?:\\.|[^$\\])*\$|\\\[.*?\\\]|\\\(.*?\\\)",
    re.S,
)
SKIPPED_ENVIRONMENTS = re.compile(
    r"\\begin\{(?P<env>(?:equation|align|alignat|flalign|gather|multline|eqnarray|math|displaymath|tikzpicture|"
    r"tabular|tabularx|tabulary|longtable|algorithmic|thebibliography|quote|quotation)\*?)\}.*?\\end\{(?P=env)\}",
    re.S,
)
QUOTED = re.compile(r"``.{0,600}?''|\u201c[^\u201d]{0,600}\u201d", re.S)
# Commands whose arguments are keys, paths, code or settings. The value is how many {...} to skip.
SKIPPED_COMMANDS = re.compile(
    r"\\(?P<name>[A-Za-z]*cite[A-Za-z]*|[A-Za-z]*ref|label|url|path|texttt|includegraphics|input|include|"
    r"bibliography|bibliographystyle|addbibresource|usepackage|documentclass|acadusvalue|begin|end|vspace|hspace|"
    r"color|textcolor|href|setlength|setcounter|[A-Za-z]*author|[A-Za-z]*affiliation|[A-Za-z]*keywords|email)"
    r"(?![A-Za-z])\*?"
)
TWO_ARGUMENTS = {"setlength", "setcounter", "icmlauthor", "icmlaffiliation", "icmlcorrespondingauthor"}

WORD = re.compile(r"[A-Za-z][A-Za-z'\u2019-]*")
SENTENCE_END = re.compile(r"[.!?](?=\s|$)|\n[ \t]*\n")

PARTICIPLE_AFTER_COMMA = re.compile(
    r",\s+(?:(?:thereby|thus|hence|further|also|effectively|ultimately|while)\s+)?([A-Za-z]{2,}ing)\b(?!\s*,)"
)
# A sentence that opens with an -ing clause goes on with a subject after the comma. "Training minimizes the
# loss, by ..." does not.
PARTICIPLE_OPENING = re.compile(r"\A\s*([A-Z][a-z]+ing)\b[^,]*,\s+(?:we|the|our|it|this|these|a|an|each|they)\b")
NOT_PARTICIPLES = set(
    "according concerning considering during evening following including king learning meaning morning nothing "
    "regarding something anything everything spring string thing".split()
)
NOMINALIZATION = re.compile(r"[A-Za-z-]{3,}(?:tions?|sions?|ments?|ness(?:es)?|ity|ities)\Z")
NOT_NOMINALIZATIONS = set(
    "city comment comments dimension dimensions equation equations function functions moment moments "
    "section sections version versions".split()
)
PAIR = re.compile(r"\b([A-Za-z-]{3,})\s+and\s+(?=([A-Za-z-]{3,})\b)")
NOT_PAIRED = set(
    "the then that this these those their there its our his her for with from each all any can could may will "
    "would should has have had are was were also thus hence not".split()
)

# Overused by GPT-4o in Reinhart et al. (2025), Table 1, or in excess in PubMed abstracts of 2024 in
# Kobak et al. (2025).
DISTINCTIVE = re.compile(
    r"(?:delv(?:e|es|ed|ing)|underscor(?:e|es|ed|ing)|showcas(?:e|es|ed|ing)|intricate(?:ly)?|intricacies|"
    r"tapestry|camaraderie|palpable|amidst|unravel(?:s|ed|ing)?|unspoken|solace|fleeting|crucial|pivotal|"
    r"meticulous(?:ly)?|realm|comprehensive|insights|enhancing)\Z",
    re.I,
)
# Ordinary words in a paper that also rose. Only their count is of interest.
COMMON = set("across additionally exhibited findings notably particularly potential within".split())

LABELS = {
    "participial": "Participial clauses (-ing)",
    "nominalizations": "Nominalizations",
    "pairs": "Pairs joined by 'and'",
    "distinctive": "Words that models overuse",
    "common": "Common words that rose in 2024",
}


def blank(chars: list, start: int, end: int) -> None:
    for i in range(start, end):
        if chars[i] != "\n":
            chars[i] = " "


def closing(text: str, start: int, opening: str, close: str) -> int:
    """The index after the group that opens at `start`, or `start` when it never closes."""
    depth = 0
    i = start
    while i < len(text):
        if text[i] == "\\":
            i += 2
            continue
        if text[i] == opening:
            depth += 1
        elif text[i] == close:
            depth -= 1
            if depth == 0:
                return i + 1
        i += 1
    return start


def arguments_end(text: str, i: int, count: int) -> int:
    """The index after a command's optional [...] arguments and its first `count` {...} arguments."""
    while True:
        j = i
        while j < len(text) and text[j] in " \t":
            j += 1
        if j < len(text) and text[j] == "[":
            end = closing(text, j, "[", "]")
        elif j < len(text) and text[j] == "{" and count:
            end = closing(text, j, "{", "}")
            count -= 1
        else:
            return i
        if end == j:
            return i
        i = end


def prose(source: str) -> str:
    """The source with everything that is not prose blanked. Lengths and line breaks stay, so offsets hold."""
    chars = list(source)
    for match in OPAQUE.finditer(source):
        if not match.group("keep"):
            blank(chars, *match.span())

    text = "".join(chars)
    begin = text.find("\\begin{document}")
    if begin >= 0:
        blank(chars, 0, begin)
    end = text.find("\\end{document}")
    if end >= 0:
        blank(chars, end, len(chars))
    for pattern in (SKIPPED_ENVIRONMENTS, QUOTED):
        for match in pattern.finditer("".join(chars)):
            blank(chars, *match.span())

    text = "".join(chars)
    for match in SKIPPED_COMMANDS.finditer(text):
        name = match.group("name")
        # An environment's name is skipped, and the text inside the environment stays.
        count = 2 if name in TWO_ARGUMENTS else 1
        blank(chars, match.start(), arguments_end(text, match.end(), count))

    text = "".join(chars)
    text = re.sub(r"\\[A-Za-z@]+\*?|\\.", lambda m: " " * len(m.group()), text, flags=re.S)
    return re.sub(r"[{}~&]", " ", text)


def sentences(text: str):
    start = 0
    for match in SENTENCE_END.finditer(text):
        yield start, text[start : match.end()]
        start = match.end()
    yield start, text[start:]


def count(source: str) -> dict:
    """The counts for one file. `lines` holds the places worth reading, which for nominalizations are only
    the sentences with three or more."""
    text = prose(source)
    breaks = [i for i, c in enumerate(source) if c == "\n"]

    def line(offset: int) -> int:
        return bisect.bisect_left(breaks, offset) + 1

    words = list(WORD.finditer(text))
    total = len(words)
    counts = {name: 0 for name in LABELS}
    lines: dict = {name: [] for name in LABELS}
    found: dict = {}

    def hit(name: str, offset: int) -> None:
        counts[name] += 1
        lines[name].append(line(offset))

    for start, sentence in sentences(text):
        for match in PARTICIPLE_AFTER_COMMA.finditer(sentence):
            if match.group(1).lower() not in NOT_PARTICIPLES:
                hit("participial", start + match.start(1))
        opening = PARTICIPLE_OPENING.match(sentence)
        if opening and opening.group(1).lower() not in NOT_PARTICIPLES:
            hit("participial", start + opening.start(1))
        nouns = [
            m
            for m in WORD.finditer(sentence)
            if len(m.group()) > 6 and NOMINALIZATION.match(m.group()) and m.group().lower() not in NOT_NOMINALIZATIONS
        ]
        counts["nominalizations"] += len(nouns)
        if len(nouns) >= 3:
            lines["nominalizations"].append(line(start + nouns[0].start()))
        for match in PAIR.finditer(sentence):
            if not {match.group(1).lower(), match.group(2).lower()} & NOT_PAIRED:
                hit("pairs", start + match.start())

    for match in words:
        word = match.group()
        if DISTINCTIVE.match(word):
            hit("distinctive", match.start())
            found.setdefault(line(match.start()), []).append(word.lower())
        elif word.lower() in COMMON:
            counts["common"] += 1

    def rate(n: int) -> float:
        return round(1000 * n / total, 1) if total else 0.0

    features = {
        name: {"count": counts[name], "per1000": rate(counts[name]), "lines": sorted(set(lines[name]))}
        for name in LABELS
    }
    return {
        "words": total,
        "meanWordLength": round(sum(len(m.group()) for m in words) / total, 2) if total else 0.0,
        "features": features,
        "distinctiveWords": {str(n): found[n] for n in sorted(found)},
    }


def report(path: str, result: dict) -> str:
    out = [f"{path}: {result['words']} words, mean word length {result['meanWordLength']}"]
    for name, label in LABELS.items():
        feature = result["features"][name]
        out.append(f"  {label}: {feature['count']} ({feature['per1000']} per 1,000 words)")
        if name == "distinctive":
            out += [f"    line {n}: {', '.join(w)}" for n, w in result["distinctiveWords"].items()]
        elif feature["lines"]:
            what = "sentences with 3 or more start at lines" if name == "nominalizations" else "lines"
            out.append(f"    {what} {', '.join(map(str, feature['lines']))}")
    return "\n".join(out)


def main(argv: list | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("files", nargs="+", help=".tex files")
    parser.add_argument("--json", action="store_true", help="print one JSON object")
    args = parser.parse_args(argv)
    results = {}
    for name in args.files:
        if not name.lower().endswith(".tex"):
            print(f"error: {name} is not a .tex file", file=sys.stderr)
            return 2
        try:
            results[name] = count(Path(name).read_text(encoding="utf-8", errors="replace"))
        except OSError as e:
            print(f"error: {e}", file=sys.stderr)
            return 2
    if args.json:
        print(json.dumps({"files": results, "note": NOTE}))
    else:
        print("\n\n".join(report(name, result) for name, result in results.items()))
        print("\n" + NOTE)
    return 0


if __name__ == "__main__":
    sys.exit(main())
