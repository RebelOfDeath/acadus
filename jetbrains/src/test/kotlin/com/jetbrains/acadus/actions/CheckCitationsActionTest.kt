package com.jetbrains.acadus.actions

import com.jetbrains.acadus.model.CitationReport
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CheckCitationsActionTest {

    @Test
    fun `a failed check is reported as a failure, not as all citations resolved`() {
        val message = CheckCitationsAction.summarize(CitationReport.failed("ARS check failed: claude not found"))

        assertTrue(message, message.contains("did not complete"))
        assertTrue(message, message.contains("claude not found"))
        assertFalse(message, message.contains("resolved successfully"))
    }

    @Test
    fun `a check that looked at nothing says so`() {
        val message = CheckCitationsAction.summarize(CitationReport(0, emptyList(), raw = "{}"))

        assertTrue(message, message.contains("without checking any citations"))
        assertFalse(message, message.contains("resolved successfully"))
    }

    @Test
    fun `a clean check reports the count`() {
        val message = CheckCitationsAction.summarize(CitationReport(3, emptyList(), raw = "{}"))

        assertTrue(message, message.startsWith("All 3 citations resolved successfully."))
    }
}
