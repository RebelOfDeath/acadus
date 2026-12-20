package com.jetbrains.acadus.engine.latex

import com.intellij.openapi.components.service
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.settings.AcadusProjectSettings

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
}
