package io.acadus.engine.rules

import com.intellij.notification.Notification
import com.intellij.notification.Notifications
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.openapi.project.guessProjectDir
import com.intellij.testFramework.PlatformTestUtil
import io.acadus.agents.AgentKind
import io.acadus.agents.AgentResult
import io.acadus.agents.AgentStatus
import io.acadus.agents.PromptRef
import io.acadus.mcp.AcadusMcpSession
import io.acadus.mcp.AcadusToolException
import io.acadus.mcp.RegenerationOps
import io.acadus.mcp.RuleRef
import io.acadus.settings.AcadusSettings
import io.acadus.settings.AiBackend
import io.acadus.settings.RulesOnBroken
import io.acadus.ui.RewriteApprovalFlow
import io.acadus.ui.TextRuleAfterRun

/** Mirrors `core/test/rules/WordingService.test.ts`, and what the plugin does around the service. */
class WordingServiceTest : TextCheckTestCase() {

    private val paper = "% acadus:holds ours > base\nOur model wins. It is new.\n\n" +
        "% acadus:holds ours > base\nWe beat the baseline.\n\n" +
        "% acadus:holds base > ours\nThis one is true.\n"
    private val lose = """{"sentence":1,"text":"We lose to the baseline.","rules":["ours < base"]}"""
    private val second = """{"sentence":2,"text":"Our model comes second.","rules":["base > ours"]}"""

    private val wording get() = project.service<WordingService>()
    private val ops get() = RegenerationOps(project)
    private var savedOnBroken = RulesOnBroken.FLAG

    private val document
        get() = FileDocumentManager.getInstance().getDocument(project.guessProjectDir()!!.findFileByRelativePath("paper/main.tex")!!)!!

    override fun setUp() {
        super.setUp()
        savedOnBroken = AcadusSettings.getInstance().state.rulesOnBroken
        AcadusMcpSession.getInstance(project).clearRewrites()
    }

    override fun tearDown() {
        try {
            AcadusSettings.getInstance().state.rulesOnBroken = savedOnBroken
        } finally {
            super.tearDown()
        }
    }

    private fun broken(vararg rewrites: String = arrayOf(lose, second)) {
        manuscript(text = paper, values = "{\"ours\": 1, \"base\": 2}")
        answer(*rewrites)
    }

    private fun answer(vararg rewrites: String) = engine.reply("{\"rewrites\":[${rewrites.joinToString(",")}]}")

    private fun suggest(select: (LocatedRule) -> Boolean = { true }) = background { wording.suggest(select = select) }

    private fun states() = project.service<TextRuleService>().check().rules.map { it.checked.state }

    fun testRewordsEveryBrokenSentenceInOneCallTheLastOneFirst() {
        broken()

        val outcome = suggest()

        assertEquals(1 to emptyList<String>(), outcome.calls to outcome.failures)
        assertEquals(
            listOf(
                "% acadus:holds ours < base\nWe lose to the baseline.",
                "% acadus:holds base > ours\nOur model comes second."
            ),
            outcome.rewrites.map { it.proposedSentence }
        )
        val job = engine.submitted.single().first
        assertEquals("rewrite", job.role)
        assertEquals(AgentKind.COMPLETION, job.kind)
        assertEquals("medium", job.effort)
        assertEquals(PromptRef("text-wording.system", 1), job.promptTemplate)

        // Both can be written one after the other, and approving them accepts their rules.
        for (rewrite in outcome.rewrites) {
            assertNull(RewriteApprovalFlow.tryApplyRewrite(project, rewrite))
            wording.acceptRulesOf(rewrite)
        }
        assertEquals(
            paper.replace("% acadus:holds ours > base\nOur model wins.", "% acadus:holds base > ours\nOur model comes second.")
                .replace("% acadus:holds ours > base\nWe beat the baseline.", "% acadus:holds ours < base\nWe lose to the baseline."),
            document.text
        )
        assertEquals(listOf(RuleState.HOLDS, RuleState.HOLDS, RuleState.NEEDS_REVIEW), states())
    }

    fun testCallsNoModelWhenNoRuleIsPicked() {
        broken()

        assertEquals(SuggestedWording(emptyList(), emptyList(), 0), suggest { false })
        assertEmpty(engine.submitted)
    }

    fun testNamesEachSentenceThatGotNoProposal() {
        broken("""{"sentence":1,"text":"We win.","rules":["ours > base"]}""")

        val outcome = suggest()

        assertEmpty(outcome.rewrites)
        assertEquals(
            listOf(
                "paper/main.tex:5: The proposal states a claim that does not hold: ours > base.",
                "paper/main.tex:2: The model proposed no wording."
            ),
            outcome.failures
        )
        engine.behavior = { _, handle -> handle.complete(AgentResult(AgentStatus.FAILED, error = "no credit")) }
        assertTrue("no credit" in suggest().failures.first())
    }

    fun testSendsNothingWhenTheBackendIsNone() {
        broken()
        AcadusSettings.getInstance().state.aiBackend = AiBackend.NONE

        val error = expectFailure<RulesException> { suggest() }

        assertEquals(ModelCall.AI_OFF, error.message)
        assertEmpty(engine.submitted)
    }

    fun testParksProposalsForAnAgentAndTheRulesThenWaitForThePerson() {
        broken()

        val result = background { ops.suggestWording(emptyList(), EmptyProgressIndicator()) }

        assertEquals(
            listOf("% acadus:holds ours > base\nWe beat the baseline.", "% acadus:holds ours > base\nOur model wins."),
            result.rewrites.map { it.original }
        )
        assertTrue(background { ops.applyRewrite(result.rewrites.first().rewriteId, null) }.applied)
        assertEquals(listOf(RuleState.BROKEN, RuleState.NEEDS_REVIEW, RuleState.NEEDS_REVIEW), states())

        answer(second.replace("\"sentence\":2", "\"sentence\":1"))
        val again = background { ops.suggestWording(listOf(RuleRef("paper/main.tex", 1)), EmptyProgressIndicator()) }

        // The new proposal takes the place of the one that waited.
        assertEquals(again.rewrites, ops.pendingRewrites().rewrites)
        assertFalse(again.rewrites.single().rewriteId == result.rewrites.last().rewriteId)

        assertEquals(
            "No broken rule at paper/main.tex:7. acadus_check_rules lists the rules.",
            expectFailure<AcadusToolException> {
                background { ops.suggestWording(listOf(RuleRef("paper/main.tex", 7)), EmptyProgressIndicator()) }
            }.message
        )
    }

    fun testARunSuggestsWordingOnlyWithTheSetting() {
        broken()

        assertEmpty(background { ops.propagateFromOutputs("train", EmptyProgressIndicator()) }.proposedRewrites)
        assertEmpty(engine.submitted)

        AcadusSettings.getInstance().state.rulesOnBroken = RulesOnBroken.SUGGEST
        val report = background { ops.propagateFromOutputs("train", EmptyProgressIndicator()) }

        assertEquals(2, report.proposedRewrites.size)
        assertEquals(2, ops.pendingRewrites().rewrites.size)
    }

    fun testTheWarningAfterARunOffersToSuggestWording() {
        broken()
        val notified = mutableListOf<Notification>()
        project.messageBus.connect(testRootDisposable).subscribe(Notifications.TOPIC, object : Notifications {
            override fun notify(notification: Notification) {
                notified += notification
            }
        })

        TextRuleAfterRun.check(project)
        PlatformTestUtil.dispatchAllEventsInIdeEventQueue()

        assertEquals(listOf("Show", "Suggest Wording"), notified.single().actions.map { it.templateText })
        assertEmpty(engine.submitted)
    }
}
