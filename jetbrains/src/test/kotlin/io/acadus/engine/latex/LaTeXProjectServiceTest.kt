package io.acadus.engine.latex

import com.intellij.openapi.components.service
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import io.acadus.settings.AcadusProjectSettings

class LaTeXProjectServiceTest : BasePlatformTestCase() {

    private var previousRoot = ""

    override fun setUp() {
        super.setUp()
        previousRoot = AcadusProjectSettings.getInstance(project).state.latexRootDocument
    }

    override fun tearDown() {
        try {
            AcadusProjectSettings.getInstance(project).state.latexRootDocument = previousRoot
        } finally {
            super.tearDown()
        }
    }

    private fun setRoot(path: String) {
        AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state.latexRootDocument = path
    }

    fun testConfiguredRootDocumentWinsOverDetection() {
        myFixture.addFileToProject("a/draft.tex", "\\documentclass{article}\n% !TEX root = draft.tex\n")
        myFixture.addFileToProject("paper/main.tex", "\\documentclass{article}\n")
        setRoot("paper/main.tex")

        assertEquals("main.tex", project.service<LaTeXProjectService>().findRootDocument()?.name)
    }

    fun testMissingConfiguredRootFallsBackToDetection() {
        myFixture.addFileToProject("paper/main.tex", "\\documentclass{article}\n")
        setRoot("paper/renamed.tex")

        assertEquals("main.tex", project.service<LaTeXProjectService>().findRootDocument()?.name)
    }

    fun testFileMagicCommentStillWinsForThatFile() {
        val chapter = myFixture.addFileToProject("paper/ch1.tex", "% !TEX root = book.tex\nText.\n").virtualFile
        myFixture.addFileToProject("paper/book.tex", "\\documentclass{book}\n\\input{ch1}\n")
        myFixture.addFileToProject("paper/main.tex", "\\documentclass{article}\n")
        setRoot("paper/main.tex")

        assertEquals("book.tex", project.service<LaTeXProjectService>().resolveRootFor(chapter)?.name)
    }

    fun testADeckBesideTheManuscriptIsNotTakenForItAndIsItsOwnRoot() {
        val deck = "\\documentclass[aspectratio=169]{beamer}\n\\begin{document}\n\\end{document}\n"
        val talk = myFixture.addFileToProject("a/talk.tex", deck).virtualFile
        val part = myFixture.addFileToProject("a/part.tex", "% !TEX root = talk.tex\nText").virtualFile
        val latex = project.service<LaTeXProjectService>()
        assertEquals("the only document", talk, latex.findRootDocument())

        myFixture.addFileToProject("thesis.tex", "% \\documentclass{beamer}\n\\documentclass{book}\n")
        assertEquals("thesis.tex", latex.findRootDocument()?.name)
        assertEquals(talk, latex.resolveRootFor(part))
        setRoot("thesis.tex")
        assertEquals(talk, latex.resolveRootFor(talk))
    }
}
