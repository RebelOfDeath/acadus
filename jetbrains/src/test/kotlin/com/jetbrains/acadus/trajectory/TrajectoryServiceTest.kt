package com.jetbrains.acadus.trajectory

import com.jetbrains.acadus.adapters.kb.FakeAcadusKb
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.trajectory.TrajectoryFixtures.IDEA
import com.jetbrains.acadus.trajectory.TrajectoryFixtures.IMPL
import com.jetbrains.acadus.trajectory.TrajectoryFixtures.PLAN
import java.io.File

/** The service that asks acadus-kb through its CLI and reads the project, on the fake CLI. */
class TrajectoryServiceTest : TrajectoryTestCase() {

    private val service get() = TrajectoryService.getInstance(project)

    fun testLoadsAcadusKbAndTheProjectIntoOneTimeline() {
        withProjectSide()
        kbTool.setTrajectory(TrajectoryFixtures.extendedKb().toString())

        val t = service.load(IDEA)

        assertTrue(t.events.any { it.kind == EventKind.RESULT && it.inKb })
        assertTrue(t.events.any { it.kind == EventKind.PLAN && it.inProject && !it.inKb })
        assertEquals(1, t.events.count { it.kind == EventKind.CODE })
        assertEquals(setOf(Side.KB, Side.PROJECT), t.events.single { it.kind == EventKind.CODE }.sides)
        assertTrue(kbTool.calls().any { it.contains("\"trajectory\"") && it.contains(IDEA) })
    }

    fun testAnIdeaUnknownToTheProjectShowsTheKnowledgeBaseSideAlone() {
        kbTool.setTrajectory(TrajectoryFixtures.recordedKb().toString())

        val t = service.load(IDEA)

        assertTrue(t.events.isNotEmpty() && t.events.all { it.sides == setOf(Side.KB) })
        assertTrue(t.notes.toString(), t.notes.any { it.startsWith("The project holds no plan") })
    }

    fun testAnIdeaTheKnowledgeBaseDoesNotKnowShowsTheProjectSideWithTheReason() {
        withProjectSide()
        kbTool.setTrajectory(TrajectoryFixtures.recordedKb().toString().replace(IDEA, "idea-another-zzzzzz"))

        val t = service.load(IDEA)

        assertTrue(t.events.all { it.sides == setOf(Side.PROJECT) })
        assertTrue(t.notes.toString(), t.notes.single().contains("The knowledge base gave no trajectory") && t.notes.single().contains("no idea"))
    }

    fun testWithoutIdeationInTheInstalledAcadusKbTheProjectSideIsShown() {
        withProjectSide()
        val noIdeation = FakeAcadusKb(File(toolDir, "old").also { it.mkdirs() }, "2.0.0", ideation = false)
        com.jetbrains.acadus.settings.AcadusSettings.getInstance().state.acadusKbExecutablePath = noIdeation.executable.path

        val t = service.load(IDEA)

        assertTrue(t.notes.single().contains("no `ideation` command"))
        assertTrue(t.events.isNotEmpty() && t.events.all { it.sides == setOf(Side.PROJECT) })
        assertTrue(noIdeation.calls().none { it.contains("trajectory") })
    }

    fun testWithNoKnowledgeBaseConnectedTheProjectSideIsShownWithANote() {
        withProjectSide()
        File(base, "literature").deleteRecursively()

        val t = service.load(IDEA)

        assertTrue(t.notes.single(), t.notes.single().contains("only what the project holds is shown"))
        assertTrue(t.events.isNotEmpty())
    }

    fun testAServerConnectionHasNoCliSoTheProjectSideIsShown() {
        withProjectSide()
        AcadusProjectSettings.getInstance(project).state.apply { knowledgeBaseConnection = "server"; knowledgeBaseServerUrl = "https://kb.example.org" }
        try {
            val t = service.load(IDEA)
            assertTrue(t.notes.single(), t.notes.single().contains("server connection"))
            assertTrue(t.events.all { it.sides == setOf(Side.PROJECT) })
        } finally {
            AcadusProjectSettings.getInstance(project).state.apply { knowledgeBaseConnection = "folder"; knowledgeBaseServerUrl = "" }
        }
    }

    fun testNothingOnEitherSideIsAnError() {
        kbTool.setTrajectory(TrajectoryFixtures.recordedKb().toString())
        val e = try { service.load("idea-nothing-zzzzzz"); null } catch (e: TrajectoryException) { e }

        assertNotNull(e)
        assertTrue(e!!.message, e.message!!.startsWith("Nothing is known about idea-nothing-zzzzzz"))
    }

    fun testABlankIdeaIsRefused() {
        assertNotNull(try { service.load("  "); null } catch (e: TrajectoryException) { e })
    }

    fun testTheIdeaOfAPlanAnImplementationRecordAndAnExperimentFile() {
        withProjectSide()

        assertEquals(IDEA, service.ideaOfFile(".acadus/plans/$PLAN.md"))
        assertEquals(IDEA, service.ideaOfFile(File(base, ".acadus/implementations/$IMPL.json").path))
        assertEquals(IDEA, service.ideaOfFile(".acadus/experiments/sweep.yaml"))
        assertNull(service.ideaOfFile(".acadus/manifest.yaml"))
        assertNull(service.ideaOfFile(".acadus/plans/missing.md"))
    }

    fun testAnExperimentFileWithAListOfTestsGivesItsFirstIdea() {
        File(base, ".acadus/experiments").mkdirs()
        File(base, ".acadus/experiments/two.yaml").writeText("id: two\nproducer: p\ntests:\n  - {idea: $IDEA, version: 1}\n  - {idea: idea-b-aaaaaa, version: 2}\nbudget: {max_runs: 1}\n")

        assertEquals(IDEA, service.ideaOfFile(".acadus/experiments/two.yaml"))
    }
}
