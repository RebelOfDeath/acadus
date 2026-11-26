import type { ReviewRequest } from '@acadus/core';

const filler = (from: number, to: number): string =>
  Array.from({ length: to - from + 1 }, (_, i) => `% preamble line ${from + i}\n`).join('');

const currentMain = String.raw`\documentclass{article}
\usepackage{acadus}
\title{Provenance for research code}
\author{A. Researcher}
${filler(1, 24)}\begin{document}
\maketitle

\begin{abstract}
We train a small classifier on the Iris data and report its accuracy as \acadusvalue{accuracy}.
\end{abstract}

\section{Introduction}
Keeping a manuscript in step with the code that produced its numbers is tedious and error prone.
We show that a model reaches an accuracy of 94 percent on the held out split.

\section{Method}
The model is a logistic regression with default settings.
We use five fold cross validation.
${filler(25, 40)}
\section{Results}
Figure~\ref{fig:loss} shows the training loss.

\bibliographystyle{plain}
\bibliography{references}
\end{document}
`;

const incomingMain = String.raw`\documentclass{article}
\usepackage{acadus}
\usepackage{booktabs}
\title{Provenance for research code}
\author{A. Researcher}
${filler(1, 24)}\begin{document}
\maketitle

\begin{abstract}
We train a small classifier on the Iris data and report its accuracy as \acadusvalue{accuracy}.
\end{abstract}

\section{Introduction}
Keeping a manuscript in step with the code that produced its numbers is tedious and error prone.
We show that a model reaches an accuracy of 96 percent on the held out split, measured on three seeds.

\section{Method}
The model is a logistic regression with default settings.
${filler(25, 40)}
\section{Results}
Figure~\ref{fig:loss} shows the training loss, and Table~\ref{tab:acc} lists the accuracy per seed.

\bibliographystyle{plain}
\bibliography{references}
\end{document}
`;

/** Overleaf conflicts: one modified file with three changes, one file added and one removed on Overleaf, one binary file. */
export const overleafConflicts: ReviewRequest = {
  title: 'Acadus: Review Changes',
  summary: 'Four files changed on Overleaf since the last sync.',
  files: [
    { path: 'paper/main.tex', current: currentMain, incoming: incomingMain },
    {
      path: 'paper/sections/results-table.tex',
      current: null,
      incoming: String.raw`\begin{table}[t]
  \centering
  \begin{tabular}{lr}
    \toprule
    Seed & Accuracy \\
    \midrule
    1 & 0.95 \\
    2 & 0.96 \\
    3 & 0.97 \\
    \bottomrule
  \end{tabular}
  \caption{Accuracy per seed.}
  \label{tab:acc}
\end{table}
`,
    },
    { path: 'paper/notes.txt', current: 'Remember to rerun the baseline before submitting.\nAsk Anna about the appendix.\n', incoming: null },
    { path: 'paper/figures/loss.png', current: 'PNG\u0000old', incoming: 'PNG\u0000new' },
  ],
};

/** A migration review with a CRLF file and a missing final newline. */
export const lineEndings: ReviewRequest = {
  title: 'Acadus: Review Template Migration',
  summary: 'The migrated manuscript compiles. Review the changes before they replace main.tex.',
  files: [
    {
      path: 'paper/main.tex',
      current: '\\documentclass{article}\r\n\\begin{document}\r\nHello\r\n\\end{document}\r\n',
      incoming: '\\documentclass[sigconf]{acmart}\n\\begin{document}\nHello\n\\end{document}',
    },
  ],
};
