package io.acadus.settings

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import io.acadus.startup.shouldShowSetupWizard

class SettingsLabelsTest : BasePlatformTestCase() {

    /** The settings and the setup wizard showed CLAUDE_CLI, LATEXMK and NOTIFY. */
    fun testChoicesHaveReadableNames() {
        assertEquals("Claude Code CLI", SettingsLabels.aiBackend(AiBackend.CLAUDE_CLI))
        assertEquals("None (substitute values only)", SettingsLabels.aiBackend(AiBackend.NONE))
        assertEquals("latexmk", SettingsLabels.latexEngine(LaTeXEngine.LATEXMK))
        assertEquals("XeLaTeX", SettingsLabels.latexEngine(LaTeXEngine.XELATEX))
        assertEquals("Say it is out of date", SettingsLabels.pdfSync(LatexPdfSync.NOTIFY))
        for (backend in AiBackend.entries) assertFalse(SettingsLabels.aiBackend(backend).contains('_'))
    }

    fun testSetupWizardWaitsForAnAcadusProject() {
        assertFalse("not in a project without a manifest", shouldShowSetupWizard(hasManifest = false, alreadyShown = false))
        assertTrue(shouldShowSetupWizard(hasManifest = true, alreadyShown = false))
        assertFalse("once per install", shouldShowSetupWizard(hasManifest = true, alreadyShown = true))
    }
}
