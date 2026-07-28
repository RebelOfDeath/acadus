package com.jetbrains.acadus

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.adapters.AiRewriteService
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.settings.AiBackend

class AiRewriteFallbackTest : BasePlatformTestCase() {

    private var previousBackend: AiBackend = AiBackend.CLAUDE_CLI

    override fun setUp() {
        super.setUp()
        // These tests exercise the substitution-only fallback specifically, not whatever backend
        // happens to be configured on the machine running the suite -- pin it explicitly so a
        // real `claude` CLI on PATH is never invoked by a plain `./gradlew test` run.
        val state = AcadusSettings.getInstance().state
        previousBackend = state.aiBackend
        state.aiBackend = AiBackend.NONE
    }

    override fun tearDown() {
        try {
            AcadusSettings.getInstance().state.aiBackend = previousBackend
        } finally {
            super.tearDown()
        }
    }

    fun testNoOpRewriteSubstitutesValue() {
        val service = AiRewriteService(project)
        val sentence = "The model reached an accuracy of 92.40% on the held-out set."
        val result = service.proposeRewrite(sentence, "92.40%", "93.85%")

        assertEquals(
            "The model reached an accuracy of 93.85% on the held-out set.",
            result
        )
    }

    fun testNoOpRewritePreservesNonValueText() {
        val service = AiRewriteService(project)
        val sentence = "We achieved 85.00% precision and 90.00% recall."
        val result = service.proposeRewrite(sentence, "85.00%", "87.50%")

        assertEquals(
            "We achieved 87.50% precision and 90.00% recall.",
            result
        )
    }

    fun testNoOpRewriteHandlesNoMatch() {
        val service = AiRewriteService(project)
        val sentence = "The result was good."
        val result = service.proposeRewrite(sentence, "99.00%", "98.00%")

        assertEquals("The result was good.", result)
    }

    fun testIsAvailableWithNoneBackend() {
        val service = AiRewriteService(project)
        assertTrue("No-op backend should always be available", service.isAvailable())
    }
}
