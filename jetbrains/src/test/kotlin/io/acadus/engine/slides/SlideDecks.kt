package io.acadus.engine.slides

import io.acadus.engine.tikz.TestTikzWorkspace
import io.acadus.engine.tikz.TikzProcessResult
import io.acadus.engine.tikz.TikzTex
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.TimeUnit

/** Decks and real programs for the tests of the slide services. */
object SlideDecks {

    const val DECK = """\documentclass[aspectratio=169]{beamer}
\usetheme{Madrid}
\usepackage{booktabs}
\title{A talk}
\author{Someone}
\begin{document}
\maketitle
\begin{frame}{Outline}
  \tableofcontents
\end{frame}
\section{First part}
\begin{frame}{Numbers}
  \begin{itemize}
    \item<1-> Accuracy \acadusvalue{test_acc}
    \item<2-> Unknown \acadusvalue{not_there}
  \end{itemize}
\end{frame}
\section{Second part}
\begin{frame}[fragile]{Code}
\begin{verbatim}
x_y = 1
\end{verbatim}
\end{frame}
\end{document}
"""

    /** The deck without marks, in the two parts a compile takes. The page does this with marks. */
    fun plain(source: String): MarkedSource {
        val start = TikzTex.documentStart(source)
        val before = source.substring(0, start).count { it == '\n' }
        return MarkedSource(source.substring(0, start), "%\n".repeat(before) + source.substring(start))
    }

    fun installed(vararg programs: String) =
        programs.all { program -> System.getenv("PATH").orEmpty().split(':').any { Files.isExecutable(Path.of(it, program)) } }

    /** Runs the programs of this machine in [workspace], stopped when cancelled. */
    fun runPrograms(workspace: TestTikzWorkspace) {
        workspace.run = { argv, cwd, env, cancel ->
            val log = Files.createTempFile("slides-run-", ".log")
            try {
                val builder = ProcessBuilder(argv).directory(cwd.toFile()).redirectErrorStream(true).redirectOutput(log.toFile())
                builder.environment().putAll(env)
                val process = builder.start()
                val stop = cancel.onCancel { process.destroyForcibly() }
                if (!process.waitFor(120, TimeUnit.SECONDS)) process.destroyForcibly()
                stop()
                TikzProcessResult(process.waitFor(), Files.readString(log, Charsets.ISO_8859_1), cancelled = cancel.isCancelled)
            } catch (_: java.io.IOException) {
                TikzProcessResult(-1, startError = true)
            } finally {
                Files.deleteIfExists(log)
            }
        }
    }
}
