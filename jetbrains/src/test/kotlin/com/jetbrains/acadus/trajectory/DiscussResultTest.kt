package com.jetbrains.acadus.trajectory

import com.intellij.notification.Notification
import com.intellij.notification.Notifications
import com.jetbrains.acadus.adapters.kb.FakeAcadusKb
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.trajectory.TrajectoryFixtures.RESULT
import com.jetbrains.acadus.ui.DiscussResultFlow
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList

/** The "new questions" edge: a session about a result, with and without an acadus-kb that can seed it, and the cost question. */
class DiscussResultTest : TrajectoryTestCase() {

    private val service get() = DiscussResultService.getInstance(project)
    private val facts = ResultFacts(RESULT, "supports", "Depth 4 wins", "idea-depth-helps-j2mxzq@1")

    private fun withResultShow() = kbTool.setResultShow(TrajectoryFixtures.recordedResultShow())

    fun testTheSeedHoldsTheStatementTheOutcomeTheVersionAndTheAggregate() {
        withResultShow()

        val seed = service.seedText(facts)

        assertTrue(seed, seed.startsWith("Result $RESULT tested idea-depth-helps-j2mxzq@1 (\"Depth helps\", version 1)."))
        assertTrue(seed, "Outcome: supports." in seed && "What it showed: Depth 4 wins" in seed)
        assertTrue(seed, "The idea as tested: Deeper models score higher." in seed)
        assertTrue(seed, "Experiment sweep: aggregate over 8 runs in 4 configurations." in seed)
        assertTrue(seed, "- depth=4,lr=0.1: acc mean 0.715 (n=2)" in seed)
        assertTrue(seed.endsWith("how the idea should be stated?"))
        // `ideation say` reads a text that starts with "-" as an option.
        assertTrue(seed.first().isLetter())
    }

    fun testTheSeedFallsBackToWhatTheCallerKnowsWhenAcadusKbCannotShowTheResult() {
        val seed = service.seedText(facts)

        assertTrue(seed, seed.startsWith("Result $RESULT tested idea-depth-helps-j2mxzq@1."))
        assertTrue(seed, "Outcome: supports." in seed && "What it showed: Depth 4 wins" in seed)
        assertFalse(seed, "Experiment" in seed)
    }

    fun testAcadusKbThatCannotSeedGetsAnEmptySessionAndNothingIsSent() {
        withResultShow()

        val info = service.start(facts)

        assertEquals("session-20261031-fake01", info.sessionId)
        assertFalse(info.seeded)
        assertFalse(info.seedSent)
        assertEquals("x/ideation/session/session-20261031-fake01", info.route)
        assertTrue(info.message, "cannot seed" in info.message && "calls a model" in info.message)
        assertEquals(listOf("[\"--title=Discuss $RESULT\"]"), kbTool.sessionCalls())
        assertTrue(kbTool.sayCalls().isEmpty())
        assertTrue(info.seedText.startsWith("Result $RESULT"))
    }

    fun testSessionNewReceivesNoSeedWhenItsHelpDoesNotNameOne() {
        service.start(facts)

        assertTrue(kbTool.sessionCalls().single(), "--seed" !in kbTool.sessionCalls().single())
    }

    fun testAcadusKbThatCanSeedStoresTheSeedWithTheSessionAndSendsNothing() {
        val seeding = FakeAcadusKb(File(toolDir, "seeding").also { it.mkdirs() }, "2.0.0", sessionSeed = true)
        AcadusSettings.getInstance().state.acadusKbExecutablePath = seeding.executable.path
        seeding.setResultShow(TrajectoryFixtures.recordedResultShow())

        val info = service.start(facts)

        assertTrue(info.seeded)
        assertFalse(info.seedSent)
        assertTrue(info.message, "seeded with the result" in info.message)
        val args = seeding.sessionCalls().single()
        assertTrue(args, "--seed=Result $RESULT tested" in args.replace("\\u003d", "="))
        assertTrue(seeding.sayCalls().isEmpty())
    }

    fun testTheEstimateComesFromTheDryRunAndCallsNoModel() {
        val estimate = service.estimate("session-20261031-fake01", "Result x")

        assertEquals(0.0649, estimate!!, 1e-9)
        assertTrue(kbTool.sayCalls().isEmpty())
        assertTrue(kbTool.calls().any { it.contains("--plan") })
    }

    fun testSendingTheSeedIsATurnWithTheSeedAsItsText() {
        val res = service.sendSeed("session-20261031-fake01", "Result x tested y.")

        assertTrue(res.ok)
        assertEquals(1, kbTool.sayCalls().size)
        assertTrue(kbTool.sayCalls().single(), "Result x tested y." in kbTool.sayCalls().single())
    }

    fun testTheConfirmationSaysATurnCostsMoneyAndGivesTheEstimate() {
        val text = DiscussResultService.confirmationText(RESULT, 0.0649)

        assertTrue(text, "calls a model" in text && "costs money" in text && "about \$0.06" in text && RESULT in text)
        assertTrue(DiscussResultService.confirmationText(RESULT, null).contains("could not estimate"))
    }

    fun testAKnowledgeBaseWithoutIdeationCannotDiscuss() {
        val old = FakeAcadusKb(File(toolDir, "old").also { it.mkdirs() }, "2.0.0", ideation = false)
        AcadusSettings.getInstance().state.acadusKbExecutablePath = old.executable.path

        assertNotNull(service.problem())
        val e = try { service.start(facts); null } catch (e: DiscussResultException) { e }
        assertTrue(e!!.message, e.message!!.contains("no `ideation` command"))
        assertTrue(old.sessionCalls().isEmpty())
    }

    fun testASessionTheKnowledgeBaseRefusesIsReportedAndNothingIsSent() {
        val e = try { service.start(facts.copy(resultId = "result-NOSESSION-aaaaaa")); null } catch (e: DiscussResultException) { e }

        assertTrue(e!!.message, "shared knowledge base" in e.message!!)
        assertTrue(kbTool.sayCalls().isEmpty())
    }

    // --- the flow: the question before the cost ---

    private fun runFlow(answer: Boolean): Pair<List<String>, List<String>> {
        val asked = CopyOnWriteArrayList<String>()
        val opened = CopyOnWriteArrayList<String>()
        val savedConfirm = DiscussResultFlow.confirm
        val savedOpen = DiscussResultFlow.openRoute
        DiscussResultFlow.confirm = { _, text -> asked += text; answer }
        DiscussResultFlow.openRoute = { _, route -> opened += route }
        try {
            DiscussResultFlow.discuss(project, facts)
            waitFor { asked.isNotEmpty() || kbTool.sessionCalls().isNotEmpty() && kbTool.sayCalls().isNotEmpty() }
            // Let the tail of the task finish (the turn, when sent).
            waitFor { !answer || kbTool.sayCalls().isNotEmpty() }
        } finally {
            DiscussResultFlow.confirm = savedConfirm
            DiscussResultFlow.openRoute = savedOpen
        }
        return asked to opened
    }

    private fun waitFor(timeoutMs: Long = 30_000, condition: () -> Boolean) {
        val deadline = System.nanoTime() + timeoutMs * 1_000_000
        while (!condition()) {
            if (System.nanoTime() > deadline) fail("gave up waiting")
            com.intellij.testFramework.PlatformTestUtil.dispatchAllEventsInIdeEventQueue()
            Thread.sleep(50)
        }
    }

    fun testWhenThePersonSaysNoTheSessionIsStartedAndOpenedButNoTurnIsSent() {
        withResultShow()

        val (asked, opened) = runFlow(answer = false)

        assertEquals(1, asked.size)
        assertTrue(asked.single(), "calls a model" in asked.single() && "about \$0.06" in asked.single())
        assertEquals(1, kbTool.sessionCalls().size)
        assertTrue(kbTool.sayCalls().isEmpty())
        waitFor { opened.isNotEmpty() }
        assertEquals(listOf("x/ideation/session/session-20261031-fake01"), opened.toList())
    }

    fun testWhenThePersonSaysYesTheResultIsSentAsTheFirstTurn() {
        withResultShow()

        val (asked, _) = runFlow(answer = true)

        assertEquals(1, asked.size)
        assertEquals(1, kbTool.sayCalls().size)
        assertTrue(kbTool.sayCalls().single(), "Result $RESULT tested" in kbTool.sayCalls().single())
    }

    fun testASeedingAcadusKbIsNotAskedAnythingAndNothingIsSent() {
        val seeding = FakeAcadusKb(File(toolDir, "seeding").also { it.mkdirs() }, "2.0.0", sessionSeed = true)
        AcadusSettings.getInstance().state.acadusKbExecutablePath = seeding.executable.path
        val asked = CopyOnWriteArrayList<String>()
        val saved = DiscussResultFlow.confirm
        val savedOpen = DiscussResultFlow.openRoute
        DiscussResultFlow.confirm = { _, text -> asked += text; true }
        DiscussResultFlow.openRoute = { _, _ -> }
        try {
            DiscussResultFlow.discuss(project, facts)
            waitFor { seeding.sessionCalls().isNotEmpty() }
            com.intellij.testFramework.PlatformTestUtil.dispatchAllEventsInIdeEventQueue()
        } finally {
            DiscussResultFlow.confirm = saved
            DiscussResultFlow.openRoute = savedOpen
        }

        assertTrue(asked.isEmpty())
        assertTrue(seeding.sayCalls().isEmpty())
    }

    fun testRecordingAResultOffersToDiscussIt() {
        val seen = CopyOnWriteArrayList<Notification>()
        project.messageBus.connect(testRootDisposable).subscribe(Notifications.TOPIC, object : Notifications {
            override fun notify(notification: Notification) { seen += notification }
        })

        DiscussResultFlow.offer(project, "Recorded $RESULT.", facts)

        val offered = seen.single { it.content.contains(RESULT) }
        assertEquals(listOf(DiscussResultFlow.ACTION_TEXT), offered.actions.map { it.templateText })
    }

    fun testAFailedRecordingOffersNothing() {
        val seen = CopyOnWriteArrayList<Notification>()
        project.messageBus.connect(testRootDisposable).subscribe(Notifications.TOPIC, object : Notifications {
            override fun notify(notification: Notification) { seen += notification }
        })

        DiscussResultFlow.offer(project, "Recording failed.", facts, com.intellij.notification.NotificationType.ERROR)

        assertTrue(seen.single { it.content.contains("Recording failed") }.actions.isEmpty())
    }
}
