package io.acadus

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import io.acadus.adapters.AiRewriteService
import io.acadus.settings.AcadusSettings
import io.acadus.settings.AiBackend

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

    fun testSubstitutionWithoutAModelIsNotReportedAsAModelAnswer() {
        val service = AiRewriteService(project)
        service.proposeRewrite("We achieved 85.00% precision.", "85.00%", "87.50%")
        assertEquals(AiRewriteService.ProposalKind.NO_AI, service.lastProposal())
    }

    /** A model that cannot be reached is a failure, which the regeneration summary reports as such. */
    fun testUnreachableModelIsReportedAsAFailure() {
        val state = AcadusSettings.getInstance().state
        val previousPath = state.claudeCliExecutablePath
        state.aiBackend = AiBackend.CLAUDE_CLI
        state.claudeCliExecutablePath = "/nonexistent/acadus-test/claude"
        try {
            val service = AiRewriteService(project)
            // Agent jobs run off the UI thread, as a regeneration does.
            val (result, kind) = com.intellij.openapi.application.ApplicationManager.getApplication().executeOnPooledThread<Pair<String, AiRewriteService.ProposalKind>> {
                service.proposeRewrite("We achieved 85.00% precision.", "85.00%", "87.50%") to service.lastProposal()
            }.get(60, java.util.concurrent.TimeUnit.SECONDS)
            assertEquals("We achieved 87.50% precision.", result)
            assertEquals(AiRewriteService.ProposalKind.AI_FAILED, kind)
        } finally {
            state.claudeCliExecutablePath = previousPath
        }
    }
}
