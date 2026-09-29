package com.jetbrains.acadus.adapters

import com.intellij.openapi.components.service
import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.settings.ArsMode

class ArsAdapterTest : BasePlatformTestCase() {

    private var previousMode = ArsMode.CLAUDE_CLI
    private var previousPath = ""

    override fun setUp() {
        super.setUp()
        val state = AcadusSettings.getInstance().state
        previousMode = state.arsMode
        previousPath = state.arsExecutablePath
        // Never shell out to a real `claude` from the unit suite.
        state.arsMode = ArsMode.CLAUDE_CLI
        state.arsExecutablePath = "/nonexistent/acadus-test/claude"
    }

    override fun tearDown() {
        try {
            val state = AcadusSettings.getInstance().state
            state.arsMode = previousMode
            state.arsExecutablePath = previousPath
        } finally {
            super.tearDown()
        }
    }

    fun testCliThatCannotStartIsAFailure() {
        val report = project.service<ArsAdapter>().checkCitations("references.bib", EmptyProgressIndicator())

        assertNotNull(report.failure)
        assertEquals(0, report.checked)
    }

    fun testMissingBibliographyIsAFailureBeforeArsRuns() {
        val report = project.service<ArsAdapter>().checkProjectCitations(EmptyProgressIndicator())

        assertTrue(report.failure, report.failure!!.contains("No bibliography found"))
    }

    fun testOffModeIsAFailure() {
        AcadusSettings.getInstance().state.arsMode = ArsMode.OFF

        assertNotNull(project.service<ArsAdapter>().checkCitations("references.bib", EmptyProgressIndicator()).failure)
    }
}
