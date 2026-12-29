// The deck of the end to end test.
export const DECK = (theme) => String.raw`\documentclass[aspectratio=169]{beamer}
\usetheme{${theme}}
\usepackage{booktabs}
\usepackage[absolute,overlay]{textpos}
\usepackage{tikz}
\input{acadus-values}
\title{Learning from Small Data}
\author{Ada Lovelace}
\institute{Analytical Society}
\date{May 2026}
\begin{document}
\maketitle
\section{Results}
\begin{frame}{Why it works}
  \begin{itemize}
    \item<1-> First point with \textbf{bold} text
    \item<2-> Accuracy is \acadusvalue{acc} on $x^2$
    \begin{itemize}
      \item<2-> Nested \emph{point}
    \end{itemize}
    \item<3-> Third point
  \end{itemize}
  \note{Say hello to everyone.}
\end{frame}
\begin{frame}{Diagram and table}
  \begin{columns}
    \begin{column}{0.5\textwidth}
      \begin{tikzpicture}
        \node[draw,fill=blue!15,rounded corners] (a) at (0,0) {Encoder};
        \node[draw,fill=orange!25] (b) at (3,0) {Decoder};
        \draw[->] (a) -- (b);
      \end{tikzpicture}
    \end{column}
    \begin{column}{0.5\textwidth}
      \begin{tabular}{lr}
        \toprule
        Model & Accuracy \\
        \midrule
        Base & 81.0 \\
        Ours & \textbf{91.2} \\
        \bottomrule
      \end{tabular}
    \end{column}
  \end{columns}
  \[ E = mc^2 \]
\end{frame}
\section{Outlook}
\begin{frame}{Free placement}
  \begin{textblock*}{6cm}(1cm,3cm)
    Placed text in a box
  \end{textblock*}
  \begin{textblock*}{5cm}(9cm,5cm)
    \begin{block}{Key idea}
      Blocks stand out.
    \end{block}
  \end{textblock*}
\end{frame}
\end{document}
`;
export const VALUES = [
  { id: 'acc', value: '91.2%', stale: false, description: 'Accuracy on the test set' },
  { id: 'loss', value: '0.13', stale: true },
];
