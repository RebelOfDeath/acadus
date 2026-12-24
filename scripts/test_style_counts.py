"""Tests for the style_counts.py script of the style-counts skill. Run: python3 -m unittest discover -s scripts"""

import importlib.util
import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "claude/acadus/skills/style-counts/scripts/style_counts.py"

spec = importlib.util.spec_from_file_location("style_counts", SCRIPT)
style = importlib.util.module_from_spec(spec)
# No __pycache__ inside the plugin, which is shipped as it is.
written, sys.dont_write_bytecode = sys.dont_write_bytecode, True
try:
    spec.loader.exec_module(style)
finally:
    sys.dont_write_bytecode = written

PAPER = r"""\documentclass{article}
\newcommand{\x}{delve}
\begin{document}
We delve into the data. % crucial comment
The model converges, highlighting its value.
The evaluation of the implementation needs an explanation.
Math $delve = crucial$ and
\begin{equation}
  crucial = 1
\end{equation}
\citep{delve2020crucial} \ref{sec:crucial} \acadusvalue{crucial} ``a crucial quote''
\begin{verbatim}
crucial
\end{verbatim}
A rate of 5\% is crucial. \emph{Intricate} parts remain.
\href{https://example.org/delve}{Our findings} are clear and robust.
\begin{thebibliography}{9}
\bibitem{a} A crucial title.
\end{thebibliography}
\end{document}
crucial
"""


def run(argv):
    out, err = io.StringIO(), io.StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        code = style.main(argv)
    return code, out.getvalue(), err.getvalue()


class StyleCounts(unittest.TestCase):
    def test_prose_keeps_offsets_and_drops_markup(self):
        text = style.prose(PAPER)
        self.assertEqual(len(text), len(PAPER))
        self.assertEqual(text.count("\n"), PAPER.count("\n"))
        for gone in ("documentclass", "comment", "equation", "crucial =", "verbatim", "quote", "title", "sec:"):
            self.assertNotIn(gone, text)
        for kept in ("Intricate", "Our findings", "clear and robust"):
            self.assertIn(kept, text)

    def test_counts_and_line_numbers(self):
        result = style.count(PAPER)
        self.assertEqual(result["distinctiveWords"], {"4": ["delve"], "15": ["crucial", "intricate"]})
        features = result["features"]
        self.assertEqual(features["participial"]["lines"], [5])
        self.assertEqual(features["nominalizations"], {"count": 3, "per1000": features["nominalizations"]["per1000"],
                                                       "lines": [6]})
        self.assertEqual(features["pairs"]["lines"], [16])
        self.assertEqual(features["common"]["count"], 1)
        self.assertEqual(features["distinctive"]["per1000"], round(3000 / result["words"], 1))

    def test_a_list_of_nouns_is_no_participial_clause(self):
        result = style.count("We cover preprocessing, training, and testing, including tuning.")
        self.assertEqual(result["features"]["participial"]["count"], 0)

    def test_an_ing_subject_opens_no_participial_clause(self):
        subject = "Training minimizes the loss, by gradient descent."
        clause = "Using a fixed seed, we split the data."
        self.assertEqual(style.count(subject)["features"]["participial"]["count"], 0)
        self.assertEqual(style.count(clause)["features"]["participial"]["count"], 1)

    def test_authors_and_keywords_are_no_prose(self):
        text = style.prose(r"\icmlauthor{Ada Lovelace}{ac} \icmlkeywords{Provenance} Body.")
        self.assertEqual(text.split(), ["Body."])

    def test_an_empty_file(self):
        self.assertEqual(style.count("")["words"], 0)

    def test_command_line(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "main.tex"
            path.write_text(PAPER, encoding="utf-8")
            code, out, _ = run([str(path)])
            self.assertEqual(code, 0)
            self.assertIn("line 4: delve", out)
            self.assertIn("places to look at", out)
            code, out, _ = run([str(path), "--json"])
            self.assertEqual(json.loads(out)["files"][str(path)]["features"]["distinctive"]["count"], 3)
            code, _, err = run([str(Path(folder) / "references.bib")])
            self.assertEqual(code, 2)
            self.assertIn("not a .tex file", err)


if __name__ == "__main__":
    unittest.main()
