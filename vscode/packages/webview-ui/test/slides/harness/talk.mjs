// A deck like that of a research talk, for screenshots. The study in it is made up.
export const TALK = String.raw`\documentclass[aspectratio=169]{beamer}
\usetheme{metropolis}
\usepackage{booktabs}
\usepackage[absolute,overlay]{textpos}
\usepackage{tikz}
\input{acadus-values}
\title{When Do Developers Trust Code Suggestions?}
\subtitle{A field study in three open source projects}
\author{Ada Lovelace \and Charles Babbage}
\institute{Analytical Society}
\date{May 2026}
\begin{document}
\maketitle

\section{Motivation}
\begin{frame}{Suggestions are read more often than written}
  \begin{itemize}
    \item Developers spend most of their time reading code
    \item A suggestion has to be checked before it helps
    \begin{itemize}
      \item Is it correct?
      \item Does it fit the project?
    \end{itemize}
    \item We ask \textbf{when} people check, and what makes them stop
  \end{itemize}
  \note{Start with the story of the null check. Then ask who has accepted a suggestion without reading it.}
\end{frame}

\section{Study}
\begin{frame}{How we collected the data}
  \begin{textblock*}{13.4cm}(1.3cm,2.9cm)
    \begin{tikzpicture}[box/.style={draw, rounded corners=3pt, minimum width=3cm, minimum height=1.2cm, align=center}]
      \node[box, fill=blue!10] (a) at (0,0) {Editor\\plugin};
      \node[box, fill=orange!18] (b) at (5,0) {Event\\log};
      \node[box, fill=green!12] (c) at (10,0) {Analysis};
      \draw[->, thick] (a) -- (b);
      \draw[->, thick] (b) -- (c);
    \end{tikzpicture}
  \end{textblock*}
  \begin{textblock*}{5.6cm}(1.3cm,5.2cm)
    \textbf{Participants}

    \acadusvalue{people} developers over eight weeks
  \end{textblock*}
  \begin{textblock*}{5.6cm}(8.6cm,5.9cm)
    \textbf{Events}

    Shown, accepted, edited, reverted
  \end{textblock*}
\end{frame}

\begin{frame}{Checking takes longer in unfamiliar files}
  \begin{columns}
    \begin{column}{0.5\textwidth}
      \begin{tabular}{lrr}
        \toprule
        Files & Seconds & Accepted \\
        \midrule
        Own & 3.1 & \acadusvalue{own} \\
        Team & 4.8 & \acadusvalue{team} \\
        Unfamiliar & 9.6 & \acadusvalue{new} \\
        \bottomrule
      \end{tabular}
    \end{column}
    \begin{column}{0.45\textwidth}
      \begin{itemize}
        \item<1-> People slow down where they know less
        \item<2-> They still accept every third suggestion
        \item<3-> Half of those are edited within a day
      \end{itemize}
    \end{column}
  \end{columns}
  \note<1>{The table is about medians.}
\end{frame}

\section{Outlook}
\begin{frame}{What this means for tools}
  \begin{block}{Show where a suggestion comes from}
    A link to similar code in the project shortened checking.
  \end{block}
  \[ P(\text{accept}) = \frac{1}{1 + e^{-(\beta_0 + \beta_1 f + \beta_2 s)}} \]
\end{frame}
\end{document}
`;

export const TALK_VALUES = [
  { id: 'people', value: '148', stale: false, description: 'Participants after exclusions' },
  { id: 'own', value: '41%', stale: false, description: 'Accepted in own files' },
  { id: 'team', value: '37%', stale: false, description: 'Accepted in files of the team' },
  { id: 'new', value: '33%', stale: true, description: 'Accepted in unfamiliar files' },
];
