package com.jetbrains.acadus.trajectory

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.trajectory.TrajectoryFixtures.BASE
import com.jetbrains.acadus.trajectory.TrajectoryFixtures.EXPERIMENT
import com.jetbrains.acadus.trajectory.TrajectoryFixtures.HEAD
import com.jetbrains.acadus.trajectory.TrajectoryFixtures.IDEA
import com.jetbrains.acadus.trajectory.TrajectoryFixtures.IMPL
import com.jetbrains.acadus.trajectory.TrajectoryFixtures.PLAN
import com.jetbrains.acadus.trajectory.TrajectoryFixtures.RESULT
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.File
import java.nio.file.Files

/** The join of acadus-kb's trajectory (recorded) with the project's files: order, dedupe, one-sided cases, targets, filters. */
class TrajectoryJoinTest : BasePlatformTestCase() {

    private lateinit var base: File

    override fun setUp() {
        super.setUp()
        base = Files.createTempDirectory("acadus-trajectory").toFile()
    }

    override fun tearDown() {
        try { base.deleteRecursively() } finally { super.tearDown() }
    }

    private fun joined(kb: JsonObject? = TrajectoryFixtures.extendedKb(), project: Boolean = true, note: String? = null): Trajectory {
        if (project) TrajectoryFixtures.writeProject(base)
        return TrajectoryJoin.join(IDEA, kb, note, ProjectSideReader.read(base, IDEA))
    }

    private fun Trajectory.of(kind: EventKind) = events.filter { it.kind == kind }

    private fun JsonObject.with(key: String, value: kotlinx.serialization.json.JsonElement) = JsonObject(this + (key to value))

    fun testBothSidesAreOneTimelineInTimeOrderWithTheWorkedExampleInSequence() {
        val t = joined()
        val runs = TrajectoryFixtures.runIds()

        val order = t.events.map { it.kind to it.id }

        // session, related idea, version (the idea exists), grounding, plan, code, experiment, eight runs, the aggregate, result, status.
        val expected = listOf(
            EventKind.SESSION to "session-20261031-k3x9q2", EventKind.RELATED_IDEA to "idea-width-helps-a1b2c3", EventKind.VERSION to "1",
            EventKind.GROUNDING to "hopper2024firstreader-si3ykn#c1", EventKind.PLAN to PLAN, EventKind.CODE to IMPL, EventKind.EXPERIMENT to EXPERIMENT
        ) + runs.map { EventKind.RUN to it } + listOf(
            EventKind.RUN to "sweep-aggregate-2026-10-31T19-37-52-412", EventKind.RESULT to RESULT, EventKind.STATUS to "2026-10-31-ideation-status-bxqwxp"
        )
        assertEquals(expected, order)
        assertEquals(t.events.sortedBy { it.at }, t.events)
        assertEquals("Depth helps", t.title)
        assertEquals(1, t.currentVersion)
    }

    fun testAnImplementationSeenOnBothSidesIsOneEventEnrichedFromBoth() {
        val t = joined()

        val code = t.of(EventKind.CODE).single()

        assertEquals(setOf(Side.KB, Side.PROJECT), code.sides)
        // Dated by the project's record (the time of the work), not by the knowledge base's earliest run.
        assertEquals("2026-10-31T19:37:44.600Z", code.atText)
        assertTrue(code.detail, "behind 8 runs in $RESULT" in code.detail)
        assertTrue(code.detail, "branch acadus/$PLAN" in code.detail && "manifest-valid passed" in code.detail && "smoke-run passed" in code.detail)
        assertTrue(code.detail, "${BASE.take(7)}..${HEAD.take(7)}" in code.detail)
        assertFalse(code.detail, "the knowledge base also saw" in code.detail)
        assertEquals(1, t.events.count { it.id == IMPL })
    }

    fun testExperimentAndRunsSeenOnBothSidesKeepOneEventAndGainTheKnowledgeBaseSide() {
        val t = joined()

        val experiment = t.of(EventKind.EXPERIMENT).single()
        assertEquals(setOf(Side.PROJECT, Side.KB), experiment.sides)
        assertTrue(experiment.detail, "recorded in $RESULT" in experiment.detail && "8 of 8 runs finished" in experiment.detail)
        val runs = t.of(EventKind.RUN)
        assertEquals(9, runs.size)
        assertTrue(runs.filter { !it.id!!.contains("aggregate") }.all { it.sides == setOf(Side.PROJECT, Side.KB) && "cited by $RESULT" in it.detail })
        // The aggregate is a run of the project that no result cites.
        assertEquals(setOf(Side.PROJECT), runs.single { it.id!!.contains("aggregate") }.sides)
    }

    fun testTheKnowledgeBaseSeesAnImplementationTheProjectHasNoRecordOf() {
        val t = joined(project = false)

        val code = t.of(EventKind.CODE).single()
        assertEquals(setOf(Side.KB), code.sides)
        assertTrue(code.detail, "the project has no record of it" in code.detail)
        assertEquals(1, code.version)
        assertTrue(t.notes.toString(), t.notes.any { it.startsWith("The project holds no plan") })
        assertEquals(listOf(NavTarget.CommitDiff(BASE, HEAD)), code.targets)
        // Nothing of the project is invented: no plan, experiment, or project run.
        assertTrue(t.of(EventKind.PLAN).isEmpty() && t.of(EventKind.EXPERIMENT).isEmpty() && t.of(EventKind.RUN).isEmpty())
        assertEquals(setOf(Side.KB), t.events.flatMap { it.sides }.toSet())
    }

    fun testWithoutAKnowledgeBaseOnlyTheProjectIsShownWithANote() {
        val t = joined(kb = null)

        assertTrue(t.notes.toString(), t.notes.single { "No knowledge base" in it }.contains("only what the project holds"))
        assertEquals(setOf(EventKind.PLAN, EventKind.CODE, EventKind.EXPERIMENT, EventKind.RUN), t.events.map { it.kind }.toSet())
        assertEquals(setOf(Side.PROJECT), t.events.flatMap { it.sides }.toSet())
        assertNull(t.title)
        assertFalse(t.of(EventKind.CODE).single().detail.contains("behind"))
    }

    fun testAnIdeaTheKnowledgeBaseCannotReadKeepsItsReasonAsTheNote() {
        val t = joined(kb = null, note = "The knowledge base gave no trajectory (no idea), so only what the project holds is shown.")

        assertEquals(listOf("The knowledge base gave no trajectory (no idea), so only what the project holds is shown."), t.notes)
    }

    fun testNoGroundingNoteFromTheKnowledgeBaseIsKept() {
        val kb = TrajectoryFixtures.recordedKb().with("note", JsonPrimitive("No grounding yet."))

        assertTrue(joined(kb).notes.contains("No grounding yet."))
    }

    fun testEventsWithTheSameInstantFollowTheDocumentedKindOrder() {
        val kinds = listOf("status", "result", "related-idea", "grounding", "session", "version")
        val at = "2026-10-31T10:00:00Z"
        TrajectoryFixtures.writeProject(base)
        // The project's plan, record, and experiment also take that instant.
        File(base, ".acadus/plans/$PLAN.md").let { it.writeText(it.readText().replace("2026-10-31T19:37:44.200Z", at)) }
        File(base, ".acadus/implementations/$IMPL.json").let { it.writeText(it.readText().replace("2026-10-31T19:37:44.600Z", at)) }
        File(base, ".acadus/experiments/$EXPERIMENT.state.json").let { it.writeText(it.readText().replace("2026-10-31T19:37:45.081Z", at)) }
        File(base, ".acadus/runs").deleteRecursively()
        TrajectoryFixtures.runRecord(base, "train-tie", "train", at, IDEA, EXPERIMENT)

        val t = TrajectoryJoin.join(IDEA, TrajectoryFixtures.sameInstantKb(at, *kinds.toTypedArray()), null, ProjectSideReader.read(base, IDEA))

        assertEquals(EventKind.entries.toList(), t.events.map { it.kind })
    }

    fun testInstantsAreComparedAsInstantsNotAsText() {
        // "...:09.875Z" is later than "...:09Z", though a string comparison puts it first.
        val kb = TrajectoryFixtures.sameInstantKb("2026-10-31T10:00:09Z", "version", "version")
        val events = kb["events"] as JsonArray
        val first = (events[0] as JsonObject).with("at", JsonPrimitive("2026-10-31T10:00:09.875Z")).with("version", JsonPrimitive(2))

        val t = TrajectoryJoin.join(IDEA, kb.with("events", JsonArray(listOf(first, events[1]))), null, ProjectSide())

        assertEquals(listOf(1, 2), t.events.map { it.version })
    }

    fun testAResultDatedToTheSecondStillSortsAfterTheAggregateOfItsExperiment() {
        // acadus-kb dates a result to the second; the aggregate it records was made in that second, a few hundred ms later.
        val kb = TrajectoryFixtures.recordedKb()
        val events = kb["events"] as JsonArray
        val early = JsonArray(events.map { e ->
            val o = e as JsonObject
            if ((o["kind"] as JsonPrimitive).content == "result") o.with("at", JsonPrimitive("2026-10-31T19:37:52Z")) else o
        })
        TrajectoryFixtures.writeProject(base)

        val t = TrajectoryJoin.join(IDEA, kb.with("events", early), null, ProjectSideReader.read(base, IDEA))

        assertEquals(EventKind.RESULT, t.events.last().kind)
        // The time shown is the one acadus-kb gave.
        assertEquals("2026-10-31T19:37:52Z", t.of(EventKind.RESULT).single().atText)
    }

    fun testAnEventWithNoParsableTimeSortsLast() {
        val kb = TrajectoryFixtures.sameInstantKb("not a time", "version")
        val alone = TrajectoryJoin.join(IDEA, kb, null, ProjectSide())
        TrajectoryFixtures.writeProject(base)

        val both = TrajectoryJoin.join(IDEA, kb, null, ProjectSideReader.read(base, IDEA))

        assertEquals("not a time", alone.events.single().atText)
        assertEquals(EventKind.VERSION, both.events.last().kind)
        assertNull(both.events.last().at)
    }

    fun testNavigationTargetsOfEveryKind() {
        val t = joined()

        assertEquals(
            listOf(NavTarget.KbRoute("x/ideation/result/$RESULT", "Result in the knowledge base"), NavTarget.Experiment(EXPERIMENT)),
            t.of(EventKind.RESULT).single().targets
        )
        // A claim opens its paper.
        assertEquals(listOf("paper/hopper2024firstreader-si3ykn"), t.of(EventKind.GROUNDING).single().targets.map { (it as NavTarget.KbRoute).route })
        assertEquals(listOf("x/ideation/session/session-20261031-k3x9q2?turn=2"), t.of(EventKind.SESSION).single().targets.map { (it as NavTarget.KbRoute).route })
        assertEquals(listOf("x/ideation/idea/idea-width-helps-a1b2c3"), t.of(EventKind.RELATED_IDEA).single().targets.map { (it as NavTarget.KbRoute).route })
        assertEquals(listOf(NavTarget.ProjectFile(".acadus/plans/$PLAN.md", "Plan file")), t.of(EventKind.PLAN).single().targets)
        assertEquals(
            listOf(
                NavTarget.ProjectFile(".acadus/implementations/$IMPL.json", "Implementation record"), NavTarget.CommitDiff(BASE, HEAD),
                NavTarget.ProjectFile(".acadus/plans/$PLAN.md", "Plan file")
            ),
            t.of(EventKind.CODE).single().targets
        )
        assertEquals(listOf(NavTarget.Experiment(EXPERIMENT), NavTarget.ProjectFile(".acadus/experiments/$EXPERIMENT.yaml", "Experiment file")), t.of(EventKind.EXPERIMENT).single().targets)
        assertEquals(listOf(NavTarget.RunLogs(TrajectoryFixtures.runIds().first())), t.of(EventKind.RUN).first().targets)
        assertEquals("Diff ${BASE.take(7)}..${HEAD.take(7)}", NavTarget.CommitDiff(BASE, HEAD).label)
    }

    fun testAResultInAnExperimentTheProjectDoesNotHaveHasNoExperimentTarget() {
        val t = joined(project = false)

        assertEquals(listOf("x/ideation/result/$RESULT"), t.of(EventKind.RESULT).single().targets.map { (it as NavTarget.KbRoute).route })
    }

    fun testGroundingTargetsMapToKnowledgeBasePages() {
        assertEquals("paper/hopper2024firstreader-si3ykn", TrajectoryJoin.groundingRoute("hopper2024firstreader-si3ykn#c1"))
        assertEquals("paper/hopper2024firstreader-si3ykn", TrajectoryJoin.groundingRoute("hopper2024firstreader-si3ykn"))
        assertEquals("concept/pull-request-triage", TrajectoryJoin.groundingRoute("pull-request-triage"))
    }

    fun testAGroundingEntryOfAnUpstreamLayerHasNoPageToOpen() {
        val kb = TrajectoryFixtures.recordedKb()
        val patched = JsonArray((kb["events"] as JsonArray).map { e ->
            val o = e as JsonObject
            if ((o["kind"] as JsonPrimitive).content == "grounding") o.with("layer", JsonPrimitive("shared")) else o
        })

        val t = joined(kb.with("events", patched), project = false)

        assertTrue(t.of(EventKind.GROUNDING).single().targets.isEmpty())
    }

    fun testFiltersByKindAndVersion() {
        val t = joined()

        assertEquals(setOf(EventKind.RESULT), t.filtered(setOf(EventKind.RESULT)).map { it.kind }.toSet())
        assertEquals(t.events.size, t.filtered().size)
        // Every event of the fixture is about version 1 or names none, so version 1 keeps all of them.
        assertEquals(t.events.size, t.filtered(version = 1).size)
        // Another version drops the events that name version 1 and keeps the ones that name none.
        assertTrue(t.filtered(version = 2).none { it.version == 1 })
        assertTrue(t.filtered(version = 2).any { it.kind == EventKind.SESSION })
    }

    fun testTheLinesAreOneRowPerEventWithTheSidesNamed() {
        val t = joined()

        val line = t.lines(t.of(EventKind.CODE)).single()

        assertTrue(line, line.contains(" code v1 [kb+project] Implementation $IMPL: "))
    }

    fun testAnImplementationRecordStillRunningHasNoDiffTarget() {
        TrajectoryFixtures.writeProject(base)
        File(base, ".acadus/implementations/$IMPL.json").let {
            it.writeText(it.readText().replace("\"head_commit\": \"$HEAD\"", "\"head_commit\": null").replace("\"state\": \"done\"", "\"state\": \"running\""))
        }

        val t = TrajectoryJoin.join(IDEA, null, null, ProjectSideReader.read(base, IDEA))

        val code = t.of(EventKind.CODE).single()
        assertTrue(code.targets.none { it is NavTarget.CommitDiff })
        assertTrue(code.detail, "from ${BASE.take(7)}" in code.detail)
    }

    fun testThingsOfAnotherIdeaAreNotJoined() {
        TrajectoryFixtures.writeProject(base, ideaId = "idea-other-zzzzzz")

        assertTrue(ProjectSideReader.read(base, IDEA).isEmpty)
        assertFalse(ProjectSideReader.read(base, "idea-other-zzzzzz").isEmpty)
    }

    fun testPlansOfAnotherVersionKeepTheirVersion() {
        TrajectoryFixtures.writeProject(base)
        File(base, ".acadus/plans/$PLAN.md").let { it.writeText(it.readText().replace("idea: $IDEA@1", "idea: $IDEA@2")) }

        val t = TrajectoryJoin.join(IDEA, null, null, ProjectSideReader.read(base, IDEA))

        assertEquals(2, t.of(EventKind.PLAN).single().version)
        assertEquals(1, t.filtered(setOf(EventKind.PLAN), version = 2).size)
        assertTrue(t.filtered(setOf(EventKind.PLAN), version = 1).isEmpty())
    }

    fun testAnExperimentWithoutAStateFileIsDatedByItsFirstRunElseItsFile() {
        TrajectoryFixtures.writeProject(base)
        File(base, ".acadus/experiments/$EXPERIMENT.state.json").delete()

        val withRuns = ProjectSideReader.read(base, IDEA).experiments.single()
        assertEquals("2026-10-31T19:37:45.521Z", withRuns.at.toString())

        File(base, ".acadus/runs").deleteRecursively()
        val alone = ProjectSideReader.read(base, IDEA).experiments.single()
        assertNotNull(alone.at)
        assertEquals(0, alone.runs)
    }

    fun testUnreadableFilesAreSkipped() {
        TrajectoryFixtures.writeProject(base)
        File(base, ".acadus/plans/broken.md").writeText("not a plan")
        File(base, ".acadus/runs/broken.json").writeText("{ not json $IDEA")
        File(base, ".acadus/implementations/broken.json").writeText("{}")
        File(base, ".acadus/experiments/broken.yaml").writeText(": : $IDEA")

        val side = ProjectSideReader.read(base, IDEA)

        assertEquals(1, side.plans.size)
        assertEquals(1, side.implementations.size)
        assertEquals(1, side.experiments.size)
        assertEquals(9, side.runs.size)
    }
}
