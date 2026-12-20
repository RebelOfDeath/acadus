package com.jetbrains.acadus.engine.latex

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LaTeXBibliographyCheckTest {

    @Test
    fun `lists every declared bib file in order with the extension added`() {
        val sources = listOf(
            "\\bibliography{refs, extra}",
            "\\addbibresource[datatype=bibtex]{more.bib}"
        )

        org.junit.Assert.assertEquals(
            listOf("refs.bib", "extra.bib", "more.bib"),
            LaTeXBibliographyCheck.declaredBibFiles(sources)
        )
    }

    @Test
    fun `detects a plain bibtex bibliography command`() {
        val source = "\\documentclass{article}\\begin{document}\\bibliography{references}\\end{document}"

        assertTrue(LaTeXBibliographyCheck.isDeclared(listOf(source), "references.bib"))
    }

    @Test
    fun `detects the target among a comma-separated bibliography list`() {
        val source = "\\bibliography{extra,references,more}"

        assertTrue(LaTeXBibliographyCheck.isDeclared(listOf(source), "references.bib"))
    }

    @Test
    fun `detects a biblatex addbibresource command with the bib extension`() {
        val source = "\\addbibresource{references.bib}"

        assertTrue(LaTeXBibliographyCheck.isDeclared(listOf(source), "references.bib"))
    }

    @Test
    fun `detects addbibresource with bracketed options`() {
        val source = "\\addbibresource[location=remote]{references.bib}"

        assertTrue(LaTeXBibliographyCheck.isDeclared(listOf(source), "references.bib"))
    }

    @Test
    fun `checks across multiple sources such as an included file`() {
        val main = "\\documentclass{article}\\input{bibliography-section}"
        val included = "\\bibliography{references}"

        assertTrue(LaTeXBibliographyCheck.isDeclared(listOf(main, included), "references.bib"))
    }

    @Test
    fun `does not match a different bib file name`() {
        val source = "\\bibliography{other}"

        assertFalse(LaTeXBibliographyCheck.isDeclared(listOf(source), "references.bib"))
    }

    @Test
    fun `returns false when nothing declares a bibliography`() {
        val source = "\\documentclass{article}\\begin{document}Hello\\end{document}"

        assertFalse(LaTeXBibliographyCheck.isDeclared(listOf(source), "references.bib"))
    }
}
