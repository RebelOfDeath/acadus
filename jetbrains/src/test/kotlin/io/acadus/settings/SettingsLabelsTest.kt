package io.acadus.settings

import com.intellij.testFramework.fixtures.BasePlatformTestCase

class SettingsLabelsTest : BasePlatformTestCase() {

    /** The settings showed CLAUDE_CLI, LATEXMK and NOTIFY. */
    fun testChoicesHaveReadableNames() {
        assertEquals("Claude Code CLI", SettingsLabels.aiBackend(AiBackend.CLAUDE_CLI))
        assertEquals("None (substitute values only)", SettingsLabels.aiBackend(AiBackend.NONE))
        assertEquals("latexmk", SettingsLabels.latexEngine(LaTeXEngine.LATEXMK))
        assertEquals("XeLaTeX", SettingsLabels.latexEngine(LaTeXEngine.XELATEX))
        assertEquals("Say it is out of date", SettingsLabels.pdfSync(LatexPdfSync.NOTIFY))
        for (backend in AiBackend.entries) assertFalse(SettingsLabels.aiBackend(backend).contains('_'))
    }
}
