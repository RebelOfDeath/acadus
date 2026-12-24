package io.acadus

import com.intellij.openapi.application.WriteAction
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.util.TextRange
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.intellij.testFramework.replaceService
import io.acadus.adapters.AiRewriteService
import io.acadus.adapters.ExecutionService
import io.acadus.adapters.VcsProvenanceService
import io.acadus.engine.ClaimGroundingService
import io.acadus.engine.ProvenanceGraphService
import io.acadus.engine.PropagationService
import io.acadus.model.ExecutionResult
import io.acadus.settings.AcadusSettings
import io.acadus.settings.AiBackend
import io.acadus.ui.RewriteApprovalFlow

/**
 * Verifies the wiring that turns a changed bound value into an AI-generated rewrite proposal
 * (PropagationService.regenerateProducer -> AiRewriteService -> ProposedRewrite), which
 * RewriteApprovalFlow then offers the user to accept. Uses a fake AiRewriteService so this test
 * stays fast and offline; the real Claude CLI path is exercised separately by the agent
 * integration test.
 */
class PropagationRewriteTest : BasePlatformTestCase() {

    private var runCounter = 0
    private var lastSentence: String? = null
    private var lastOldValue: String? = null
    private var lastNewValue: String? = null
    private var savedRewrite = false

    override fun setUp() {
        super.setUp()
        runCounter = 0
        savedRewrite = AcadusSettings.getInstance().state.rewriteOnRegenerate
        AcadusSettings.getInstance().state.rewriteOnRegenerate = true
        project.basePath?.let { java.io.File(it, ".acadus/graph.json").delete() }
    }

    override fun tearDown() {
        try {
            AcadusSettings.getInstance().state.rewriteOnRegenerate = savedRewrite
        } finally {
            super.tearDown()
        }
    }

    private fun setupProject() {
        myFixture.addFileToProject(".acadus/manifest.yaml", """
            version: 1
            producers:
              - id: train
                script: scripts/train.py
                inputs: [data/raw.csv, scripts/train.py]
                artifacts:
                  - id: acc
                    kind: value
                    path: results/metrics.json
                    selector: $.accuracy
                    format: ".2%"
        """.trimIndent())
        myFixture.addFileToProject("scripts/train.py", "SEED = 0\n")
        myFixture.addFileToProject("data/raw.csv", "x,y\n1,2\n2,4")
        myFixture.addFileToProject("results/metrics.json", """{"accuracy": 0.95}""")
        myFixture.addFileToProject("paper/main.tex", """
            \documentclass{article}
            \usepackage{acadus}
            \begin{document}

            Our model reached an accuracy of \acadusvalue{acc}, demonstrating strong generalization across all three classes.

            \end{document}
        """.trimIndent())
    }

    private fun installFakes() {
        val fakeExec = object : ExecutionService(project) {
            override fun runScript(producer: io.acadus.model.Producer, indicator: ProgressIndicator): ExecutionResult {
                runCounter++
                val accuracy = if (runCounter == 1) "0.95" else "0.10"
                WriteAction.runAndWait<Exception> {
                    project.guessProjectDir()!!.findFileByRelativePath("results/metrics.json")!!
                        .setBinaryContent("""{"accuracy": $accuracy}""".toByteArray())
                }
                return ExecutionResult(0, "Training complete", "", 500)
            }
        }
        val fakeVcs = object : VcsProvenanceService(project) {
            override fun currentCommit(): String? = "commit123"
            override fun isDirty(): Boolean = false
        }
        val fakeRewrite = object : AiRewriteService(project) {
            override fun proposeRewrite(
                sentence: String, oldValue: String, newValue: String,
                isLaTeX: Boolean, paragraph: String?, valueContext: String?
            ): String {
                lastSentence = sentence
                lastOldValue = oldValue
                lastNewValue = newValue
                return sentence.replace("strong generalization", "poor generalization due to overfitting")
            }
        }
        project.replaceService(ExecutionService::class.java, fakeExec, testRootDisposable)
        project.replaceService(VcsProvenanceService::class.java, fakeVcs, testRootDisposable)
        project.replaceService(AiRewriteService::class.java, fakeRewrite, testRootDisposable)
    }

    fun testRegenerateProposesRewriteWhenBoundValueChanges() {
        setupProject()
        installFakes()

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()
        val propagation = project.service<PropagationService>()

        // First run establishes the baseline; there is nothing to rewrite yet.
        val first = propagation.regenerateProducer("train", EmptyProgressIndicator())
        assertEquals(0, first.executed.exitCode)
        assertTrue("no baseline exists yet, so nothing should be proposed", first.proposedRewrites.isEmpty())

        // Second run changes the accuracy drastically -> should propose a rewrite for the
        // sentence bound to it.
        val second = propagation.regenerateProducer("train", EmptyProgressIndicator())
        assertEquals(0, second.executed.exitCode)
        assertEquals(1, second.proposedRewrites.size)

        val rewrite = second.proposedRewrites.single()
        assertEquals("acc", rewrite.binding.artifactId)
        assertEquals("95.00%", lastOldValue)
        assertEquals("10.00%", lastNewValue)
        assertNotNull(lastSentence)
        assertTrue(rewrite.originalSentence.contains("\\acadusvalue{acc}"))
        assertTrue(rewrite.originalSentence.contains("strong generalization"))
        assertTrue(rewrite.proposedSentence.contains("poor generalization due to overfitting"))
        assertTrue(
            "macro must survive the rewrite so future regenerations keep updating it",
            rewrite.proposedSentence.contains("\\acadusvalue{acc}")
        )

        // The stored offsets must point at exactly rewrite.originalSentence in the live
        // document; the precondition RewriteApprovalFlow's apply step relies on.
        val mainTex = myFixture.findFileInTempDir("paper/main.tex")!!
        val document = FileDocumentManager.getInstance().getDocument(mainTex)!!
        val liveText = document.getText(TextRange(rewrite.sentenceStartOffset, rewrite.sentenceEndOffset))
        assertEquals(rewrite.originalSentence, liveText)

        // Exercise the exact apply path RewriteApprovalFlow uses when the user accepts.
        assertTrue(RewriteApprovalFlow.applyRewrite(project, rewrite))
        val updatedTex = String(mainTex.contentsToByteArray())
        assertTrue(updatedTex.contains("poor generalization due to overfitting"))
        assertFalse(updatedTex.contains("strong generalization"))
        assertTrue(updatedTex.contains("\\acadusvalue{acc}"))
    }

    fun testAsksNoModelUnlessThePersonSwitchedItOn() {
        val state = AcadusSettings.getInstance().state
        val backend = state.aiBackend
        state.rewriteOnRegenerate = false
        state.aiBackend = AiBackend.CLAUDE_CLI
        try {
            setupProject()
            installFakes()
            project.service<ProvenanceGraphService>().rebuild()
            val propagation = project.service<PropagationService>()
            propagation.regenerateProducer("train", EmptyProgressIndicator())

            val second = propagation.regenerateProducer("train", EmptyProgressIndicator())

            assertTrue(second.updatedArtifacts.single().changed)
            assertEmpty(second.proposedRewrites)
            assertEquals(0, second.rewriteAttempts)
            assertNull(lastSentence)
        } finally {
            state.aiBackend = backend
        }
    }

    fun testGroundingStaysCleanAfterRewriteBecauseMacroIsUntouched() {
        // Regression guard: applying a rewrite must never bake the literal value into the
        // manuscript, or ClaimGroundingService would immediately flag it as drifted the next
        // time the producer re-runs.
        setupProject()
        installFakes()

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()
        val propagation = project.service<PropagationService>()
        propagation.regenerateProducer("train", EmptyProgressIndicator())
        val second = propagation.regenerateProducer("train", EmptyProgressIndicator())
        assertTrue(RewriteApprovalFlow.applyRewrite(project, second.proposedRewrites.single()))

        graphService.rebuild()
        val grounding = project.service<ClaimGroundingService>().verifyValues()
        assertEquals(0, grounding.size)
    }
}
