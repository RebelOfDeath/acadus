package io.acadus.engine.slides

import junit.framework.TestCase
import java.nio.file.Path

/** The cases of `core/test/slides/themePart.test.ts`. */
class ThemePartTest : TestCase() {

    private fun doc(preamble: String) = "\\documentclass{beamer}\n$preamble\n\\begin{document}\n\\usetheme{NotHere}\n\\end{document}\n"

    fun testIsWhatStandsBetweenTheTwoComments() {
        val source = doc("% acadus:theme begin\n\\usetheme{A}\n% a note\n% acadus:theme end\n\\title{T}")
        assertEquals("\\usetheme{A}\n% a note", ThemePart.of(source))
        assertEquals(doc("% acadus:theme begin\n\\usetheme{B}\n% acadus:theme end\n\\title{T}"), ThemePart.replace(source, "\\usetheme{B}"))
    }

    fun testIsTheThemeCommandsOfADeckWithoutCommentsWithTheColorsTheyUse() {
        val source = doc(
            """\definecolor{mine}{HTML}{112233}
\definecolor{data}{HTML}{445566}
\usetheme[a={b]c}]{Madrid} % keep
% \usecolortheme{no}
\newcommand{\x}{\setbeamercolor{a}{fg=red}}
\setbeamercolor*{title}{fg=mine}
\setbeamertemplate{footline}[frame number]
\setbeamertemplate{frametitle}{%
  \insertframetitle}
\title{T}""",
        )
        assertEquals(
            """\definecolor{mine}{HTML}{112233}
\usetheme[a={b]c}]{Madrid}
\setbeamercolor*{title}{fg=mine}
\setbeamertemplate{footline}[frame number]
\setbeamertemplate{frametitle}{%
  \insertframetitle}""",
            ThemePart.of(source),
        )
        val next = ThemePart.replace(source, "\\usetheme{B}")
        assertEquals(
            doc(
                """\definecolor{mine}{HTML}{112233}
\definecolor{data}{HTML}{445566}

% acadus:theme begin
\usetheme{B}
% acadus:theme end
 % keep
% \usecolortheme{no}
\newcommand{\x}{\setbeamercolor{a}{fg=red}}
\title{T}""",
            ),
            next,
        )
        assertEquals("a second one changes only that block", next, ThemePart.replace(next, "\\usetheme{B}"))
    }

    fun testGoesAfterTheDocumentClassWhenTheDeckHasNoTheme() {
        assertEquals(
            doc("% acadus:theme begin\n\\usetheme{B}\n% acadus:theme end\n\\title{T}"), ThemePart.replace(doc("\\title{T}"), "\\usetheme{B}"),
        )
    }

    fun testAThemeLoadedOutsideTheCommentsGoesAndOtherSettingsStay() {
        val source = doc("% acadus:theme begin\n\\usetheme{A}\n% acadus:theme end\n\\usecolortheme{old}\n\\setbeamercolor{title}{fg=red}")
        assertEquals(
            doc("% acadus:theme begin\n\\usetheme{B}\n% acadus:theme end\n\\setbeamercolor{title}{fg=red}"),
            ThemePart.replace(source, "\\usetheme{B}"),
        )
    }

    fun testNamesTheFilesItLoadsWithoutOptionalOnes() {
        val source = doc(
            "\\usetheme{A}\\usecolortheme{c}\\usepackage[x]{one, two}% \\usepackage{no}\n\\IfFileExists{three.sty}{\\usepackage{three}}{}",
        )
        assertEquals(
            listOf("beamer.cls", "beamercolorthemec.sty", "beamerthemeA.sty", "one.sty", "two.sty"), ThemePart.neededFiles(source).sorted(),
        )
    }

    fun testFramesAreCountedOutsideCommentsAndVerbatimText() {
        val source = "\\documentclass{beamer}\n% \\begin{frame}\n\\begin{verbatim}\n\\begin{frame}\n\\end{verbatim}\n" +
            "\\begin{frame}[fragile]{A}\n\\end{frame}\n\\begin{frame}{B}\n\\end{frame}\n"
        assertTrue(SlideTex.isDeck(source))
        assertFalse(SlideTex.isDeck("\\documentclass{article}\n% beamer {frame}"))
        assertFalse(SlideTex.isDeck("\\documentclass{article}\n\\begin{frame}\\end{frame}"))
        assertTrue("a part of a deck", SlideTex.isDeck("\\begin{frame}\n\\end{frame}\n"))
        assertEquals(2, SlideTex.slides(source).size)
        assertEquals(0, SlideTex.slideAt(source, 0))
        assertEquals(0, SlideTex.slideAt(source, source.indexOf("{A}")))
        assertEquals(1, SlideTex.slideAt(source, source.length))
    }

    fun testSlidesAreThoseThatThePageCounts() {
        val source = """\documentclass{beamer}
\newcommand{\two}{\begin{frame}x\end{frame}}
\begin{document}
\maketitle
\iffalse \begin{frame}off\end{frame} \fi
\begin{frame}\maketitle\end{frame}
\frame<1->[plain]{\begin{itemize}\item a\end{itemize}}
\end{document}
\begin{frame}after\end{frame}
"""
        val starts = SlideTex.slides(source).map { source.substring(it).substringBefore('\n').take(13) }
        assertEquals(listOf("\\maketitle", "\\begin{frame}", "\\frame<1->[pl"), starts)
    }

    fun testOnlyFilesThatADeckMayReadCompileItAgain() {
        val deck = Path.of("/p/slides/talk.tex")
        fun reads(changed: String) =
            SlideTex.reads("\\usetheme{house}\\includegraphics{plot}\\bibliography{refs}", deck, Path.of("/p/slides"), Path.of(changed))
        listOf("/p/figures/plot.pdf", "/p/slides/beamerthemehouse.sty", "/p/refs.bib", "/p/slides/logo.png").forEach { assertTrue(it, reads(it)) }
        listOf("/p/slides/talk.pdf", "/p/main.pdf", "/p/other/photo.png", "/p/slides/.cache/photo.png", "/p/slides/plot.log").forEach { assertFalse(it, reads(it)) }
    }
}
