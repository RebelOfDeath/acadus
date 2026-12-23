package io.acadus.engine.tikz

import junit.framework.TestCase

class TikzTexTest : TestCase() {

    fun testPicturesSkipCommentsVerbatimAndTemplates() {
        val source = """
            % \begin{tikzpicture} in a comment
            \begin{verbatim}
            \begin{tikzpicture}\end{tikzpicture}
            \end{verbatim}
            \newcommand{\dot}[1]{\begin{tikzpicture}\node {#1};\end{tikzpicture}}
            \begin{tikzpicture}
              \begin{scope}\end{scope}
            \end{tikzpicture}
            \verb|\begin{tikzpicture}|
            \begin{tikzpicture}\draw (0,0) -- (1,1);\end{tikzpicture}
        """.trimIndent()
        val pictures = TikzTex.findPictures(source)
        assertEquals(2, pictures.size)
        assertEquals(listOf(0, 1), pictures.map { it.index })
        assertEquals(6, pictures[0].startLine)
        assertEquals(8, pictures[0].endLine)
        assertTrue(source.substring(pictures[1].from, pictures[1].to).endsWith("\\end{tikzpicture}"))
        assertEquals(1, TikzTex.pictureAt(pictures, pictures[0].to + 1))
        assertEquals(1, TikzTex.pictureAt(pictures, source.length + 10))
    }

    fun testCommentsAndEscapedPercent() {
        assertEquals("a \\% b \nc", TikzTex.stripComments("a \\% b % gone\nc"))
    }

    fun testDefinitionsAtTopLevelOnly() {
        val source = "\\definecolor{a}{HTML}{000000}\n\\tikzset{box/.style={draw}}\n\\tikzstyle{x} = [fill]\n" +
            "\\def\\y#1{#1}\n{\\newcommand{\\hidden}{}}\n\\newcommand*\\z[1][d]{#1}"
        assertEquals(
            listOf("\\definecolor", "\\tikzset", "\\tikzstyle", "\\def", "\\newcommand"),
            TikzTex.collectDefinitions(source).map { it.command },
        )
    }

    fun testDocumentStartAndOwnPreamble() {
        val source = "\\documentclass{article}\n% \\begin{document}\n\\begin{document}\n"
        assertEquals(source.lastIndexOf("\\begin"), TikzTex.documentStart(source))
        assertTrue(TikzTex.hasOwnPreamble(source))
        assertFalse(TikzTex.hasOwnPreamble("\\begin{tikzpicture}\\end{tikzpicture}"))
    }

    fun testKeepLinesPreservesLineNumbers() {
        val source = "one\ntwo KEEP\nthree\nfour"
        val from = source.indexOf("KEEP")
        assertEquals("%\nKEEP\nthree\n%", TikzTex.keepLines(source, listOf(TikzTex.Span(from, source.indexOf("\nfour")))))
    }

    fun testGraphicsNamesAndPaths() {
        val source = "\\graphicspath{{old/}}\\graphicspath{{figs}{img/}}\n\\includegraphics[width=2cm]{a}\\pgfimage{b}\\includegraphics{a}"
        assertEquals(listOf("a", "b"), TikzTex.graphicsNames(source))
        assertEquals(listOf("figs/", "img/"), TikzTex.graphicsPaths(source))
    }

    fun testLibraries() {
        assertEquals(listOf("calc"), TikzTex.missingLibraries("\\usetikzlibrary{ fit , arrows.meta}", listOf("fit", "calc", "calc")))
        val source = "\\documentclass{article}\n\\usepackage{tikz}\n\\begin{document}\n"
        val insertion = TikzTex.preambleInsertion(source, "\\usetikzlibrary{fit}")
        assertEquals(source.indexOf("\\begin"), insertion.offset)
        assertEquals("\\usetikzlibrary{fit}\n", insertion.text)
        assertTrue(TikzTex.loadsTikz(source))
        assertTrue(TikzTex.LIBRARY_NAME.matches("arrows.meta"))
        assertFalse(TikzTex.LIBRARY_NAME.matches("fit}\\input{x"))
    }

    fun testPaperWidths() {
        assertEquals(listOf("Text width"), TikzPaperWidths.of("\\usepackage[preprint]{neurips_2025}").map { it.label })
        assertEquals(2, TikzPaperWidths.of("\\usepackage{icml2026}").size)
        assertEquals(397.49, TikzPaperWidths.of("\\usepackage{iclr2026_conference}").single().widthPt, 0.02)
        assertTrue(TikzPaperWidths.of("\\usepackage{neurips_2025}\\usepackage{geometry}").isEmpty())
    }
}
