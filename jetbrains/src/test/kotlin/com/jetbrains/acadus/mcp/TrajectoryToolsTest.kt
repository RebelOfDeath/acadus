package com.jetbrains.acadus.mcp

import com.jetbrains.acadus.trajectory.DiscussResultService
import com.jetbrains.acadus.trajectory.TrajectoryFixtures
import com.jetbrains.acadus.trajectory.TrajectoryFixtures.IDEA
import com.jetbrains.acadus.trajectory.TrajectoryFixtures.RESULT
import com.jetbrains.acadus.trajectory.TrajectoryTestCase
import java.io.File

/** The plain classes behind `acadus_idea_trajectory` and `acadus_discuss_result`. */
class TrajectoryToolsTest : TrajectoryTestCase() {

    private val ops get() = TrajectoryOps(project)

    override fun setUp() {
        super.setUp()
        File(base, ".acadus/manifest.yaml").writeText("version: 1\nproducers: []\n")
        kbTool.setTrajectory(TrajectoryFixtures.extendedKb().toString())
    }

    private inline fun refused(block: () -> Unit): AcadusToolException {
        try { block() } catch (e: AcadusToolException) { return e }
        fail("expected an AcadusToolException")
        throw IllegalStateException()
    }

    fun testTheTrajectoryComesBackAsOneTimelineWithSidesAndTargets() {
        withProjectSide()

        val info = ops.trajectory(IDEA, "", 0, 200)

        assertEquals(IDEA, info.ideaId)
        assertEquals("Depth helps", info.title)
        assertEquals(info.total, info.events.size)
        val code = info.events.single { it.kind == "code" }
        assertEquals(listOf("knowledge-base", "project"), code.seenIn.sorted())
        assertTrue(code.targets.toString(), code.targets.any { it.startsWith("file:.acadus/implementations/") } && code.targets.any { it.startsWith("diff:") })
        assertEquals(listOf("kb:x/ideation/result/$RESULT", "experiment:sweep"), info.events.single { it.kind == "result" }.targets)
        assertTrue(info.events.first { it.kind == "run" }.targets.single().startsWith("logs:train-"))
        assertEquals(info.events.map { it.at }.size, info.events.size)
        assertFalse(info.truncated)
    }

    fun testKindsVersionAndLimitNarrowTheAnswer() {
        withProjectSide()

        assertEquals(setOf("result", "status"), ops.trajectory(IDEA, "result, status", 0, 200).events.map { it.kind }.toSet())
        val limited = ops.trajectory(IDEA, "run", 0, 3)
        assertEquals(3, limited.events.size)
        assertTrue(limited.truncated)
        assertTrue(ops.trajectory(IDEA, "plan", 2, 200).events.isEmpty())
        assertEquals(1, ops.trajectory(IDEA, "plan", 1, 200).events.size)
    }

    fun testAnUnknownKindIsRefusedWithTheChoices() {
        val e = refused { ops.trajectory(IDEA, "result,banana", 0, 10) }

        assertTrue(e.message, "Unknown event kind 'banana'" in e.message!! && "related-idea" in e.message!!)
    }

    fun testWithoutAKnowledgeBaseTheNoteSaysSoAndTheProjectSideIsReturned() {
        withProjectSide()
        File(base, "literature").deleteRecursively()

        val info = ops.trajectory(IDEA, "", 0, 200)

        assertTrue(info.notes.toString(), info.notes.single().contains("only what the project holds is shown"))
        assertTrue(info.events.all { it.seenIn == listOf("project") })
    }

    fun testAnIdeaNobodyKnowsIsAnError() {
        kbTool.setTrajectory(TrajectoryFixtures.recordedKb().toString())

        val e = refused { ops.trajectory("idea-nothing-zzzzzz", "", 0, 10) }

        assertTrue(e.message, e.message!!.startsWith("Nothing is known about"))
    }

    fun testAProjectWithoutAcadusIsRefused() {
        File(base, ".acadus").deleteRecursively()

        assertTrue(refused { ops.trajectory(IDEA, "", 0, 10) }.message!!.contains("not an Acadus project"))
    }

    fun testDiscussStartsASessionAndReturnsTheSeed() {
        kbTool.setResultShow(TrajectoryFixtures.recordedResultShow())

        val info = ops.start(RESULT, null)

        assertEquals("session-20261031-fake01", info.sessionId)
        assertFalse(info.seeded)
        assertFalse(info.seedSent)
        assertTrue(info.seedText.startsWith("Result $RESULT"))
        assertTrue(kbTool.sayCalls().isEmpty())
    }

    fun testDiscussRefusesAnIdThatIsNotAResultId() {
        assertTrue(refused { ops.start("idea-x-aaaaaa", null) }.message!!.contains("id of a result"))
        assertTrue(kbTool.sessionCalls().isEmpty())
    }

    fun testSendingTheSeedAndItsFailure() {
        assertNull(ops.send("session-20261031-fake01", "Result x tested y.", null))
        assertEquals(1, kbTool.sayCalls().size)
        assertEquals("the model did not answer", ops.send("session-20261031-fake01", "FAILSAY", null))
    }

    fun testTheHintNamesTheTool() {
        assertTrue(DiscussResultService.hint(RESULT).contains("acadus_discuss_result with resultId $RESULT"))
    }
}
