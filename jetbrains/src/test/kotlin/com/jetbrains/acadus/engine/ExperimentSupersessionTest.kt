package com.jetbrains.acadus.engine

import com.jetbrains.acadus.adapters.exp.ExperimentFixtures
import com.jetbrains.acadus.adapters.exp.ExperimentProjectTestCase
import com.jetbrains.acadus.model.ArtifactDecl
import com.jetbrains.acadus.model.ArtifactKind
import java.io.File
import java.nio.file.Files

/** The rule for a "newer" result: see [ExperimentSupersession]. */
class ExperimentSupersessionTest : ExperimentProjectTestCase() {

    private val first = """{"depth": 2, "lr": 0.1}"""
    private val aggregate = ExperimentOrigin.AggregateStat("sweep", "depth_2_lr_0_1", "acc", "mean")

    private fun aggregateOfTwoRuns() {
        write(".acadus/experiments/sweep/aggregate.json", ExperimentFixtures.aggregateFile(listOf("train-a0", "train-a1"), 0.615))
        runRecord("train-a0", first, 0, "2026-10-31T12:01:00.000Z")
        runRecord("train-a1", first, 1, "2026-10-31T12:02:00.000Z")
    }

    fun testAnAggregateOfEveryFinishedRunIsNotSuperseded() {
        aggregateOfTwoRuns()

        assertNull(ExperimentSupersession.check(baseDir, aggregate))
    }

    fun testANewerFinishedRunOfTheSameConfigurationSupersedesIt() {
        aggregateOfTwoRuns()
        runRecord("train-a2", first, 2, "2026-10-31T13:00:00.000Z")
        runRecord("train-a3", first, 3, "2026-10-31T14:00:00.000Z")

        val s = ExperimentSupersession.check(baseDir, aggregate)!!

        assertEquals(listOf("train-a2", "train-a3"), s.newerRuns.map { it.runId })
        assertEquals("train-a3", s.latest.runId)
        assertEquals("depth=2,lr=0.1", s.configuration)
        assertTrue(s.message(), "2 newer finished runs" in s.message() && "2026-10-31T14:00:00.000Z" in s.message())
    }

    fun testARunOfAnotherConfigurationOrOneThatEndedEarlierOrThatDidNotFinishIsIgnored() {
        aggregateOfTwoRuns()
        runRecord("train-b9", """{"depth": 4, "lr": 0.1}""", 0, "2026-10-31T13:00:00.000Z")
        runRecord("train-a-old", first, 5, "2026-10-31T11:00:00.000Z")
        runRecord("train-a-failed", first, 6, "2026-10-31T13:00:00.000Z", state = "failed")
        runRecord("train-other-exp", first, 7, "2026-10-31T13:00:00.000Z", experiment = "other")

        assertNull(ExperimentSupersession.check(baseDir, aggregate))
    }

    fun testParametersCompareAsNumbers() {
        aggregateOfTwoRuns()
        runRecord("train-a2", """{"depth": 2.0, "lr": 0.10}""", 2, "2026-10-31T13:00:00.000Z")

        assertEquals(listOf("train-a2"), ExperimentSupersession.check(baseDir, aggregate)!!.newerRuns.map { it.runId })
    }

    fun testARunAtACommitThatDoesNotDescendFromTheBoundOneIsIgnoredOutsideAGitRepository() {
        aggregateOfTwoRuns()
        runRecord("train-a2", first, 2, "2026-10-31T13:00:00.000Z", commit = "deadbeef00000000000000000000000000000000")

        // Not a repository here, so the commit cannot be shown to descend from c0ffee: it is not newer.
        assertNull(ExperimentSupersession.check(baseDir, aggregate))
    }

    fun testARunAtADescendantCommitCountsInAGitRepository() {
        val repo = Files.createTempDirectory("acadus-git").toFile()
        try {
            fun git(vararg args: String): String {
                val p = ProcessBuilder(listOf("git") + args).directory(repo).redirectErrorStream(true).also {
                    it.environment().putAll(mapOf("GIT_AUTHOR_NAME" to "a", "GIT_AUTHOR_EMAIL" to "a@x", "GIT_COMMITTER_NAME" to "a", "GIT_COMMITTER_EMAIL" to "a@x"))
                }.start()
                val out = p.inputStream.bufferedReader().readText().trim()
                assertEquals(out, 0, p.waitFor())
                return out
            }
            git("init", "-q", "-b", "main")
            File(repo, "f").writeText("1"); git("add", "-A"); git("commit", "-q", "-m", "one")
            val one = git("rev-parse", "HEAD")
            File(repo, "f").writeText("2"); git("commit", "-q", "-am", "two")
            val two = git("rev-parse", "HEAD")
            git("checkout", "-q", "-b", "side", one)
            File(repo, "g").writeText("x"); git("add", "-A"); git("commit", "-q", "-m", "side")
            val side = git("rev-parse", "HEAD")

            assertTrue(com.jetbrains.acadus.adapters.GitHead.isAncestor(repo, one, two))
            assertFalse(com.jetbrains.acadus.adapters.GitHead.isAncestor(repo, two, one))
            assertFalse("a commit on another branch is not a descendant", com.jetbrains.acadus.adapters.GitHead.isAncestor(repo, two, side))
        } finally {
            repo.deleteRecursively()
        }
    }

    fun testWithNoAggregateOrNoRecordsThereIsNothingToWarnAbout() {
        assertNull(ExperimentSupersession.check(baseDir, aggregate))
        write(".acadus/experiments/sweep/aggregate.json", ExperimentFixtures.aggregateFile(listOf("train-a0", "train-a1"), 0.615))
        assertNull("the cited runs' records are gone: nothing can be compared", ExperimentSupersession.check(baseDir, aggregate))
    }

    fun testAPinnedRunIsSupersededByANewerRunWithTheSameSeedAndParameters() {
        runRecord("train-a0", first, 0, "2026-10-31T12:01:00.000Z")
        runRecord("train-a0-again", first, 0, "2026-10-31T15:00:00.000Z")
        runRecord("train-a1", first, 1, "2026-10-31T16:00:00.000Z")
        val pinned = ExperimentOrigin.PinnedRun("sweep", "train-a0", "acc")

        val s = ExperimentSupersession.check(baseDir, pinned)!!

        assertEquals(listOf("train-a0-again"), s.newerRuns.map { it.runId })
        assertTrue(s.configuration, "seed 0" in s.configuration)
    }

    fun testTheOriginIsReadFromThePathAndSelectorOfAnArtifact() {
        write(".acadus/experiments/sweep/aggregate.json", ExperimentFixtures.aggregateFile(listOf("train-a0", "train-a1"), 0.615))
        fun origin(path: String, selector: String?) = ExperimentOrigin.of(ArtifactDecl("x", ArtifactKind.VALUE, path, selector), baseDir)

        assertEquals(aggregate, origin(".acadus/experiments/sweep/aggregate.json", "\$.by_id.depth_2_lr_0_1.acc.mean"))
        assertEquals(aggregate, origin(".acadus/experiments/sweep/aggregate.json", "json:.by_id.depth_2_lr_0_1.acc.mean"))
        assertEquals("a position is resolved through the file", aggregate, origin(".acadus/experiments/sweep/aggregate.json", "\$.configurations[0].metrics.acc.mean"))
        assertEquals(ExperimentOrigin.PinnedRun("sweep", "r1", "acc"), origin(".acadus/experiments/sweep/runs/r1.json", "\$.values.acc"))
        assertNull(origin("out/metrics.json", "\$.acc"))
        assertNull(origin(".acadus/experiments/sweep/aggregate.json", null))
        assertNull(origin(".acadus/experiments/sweep/aggregate.json", "\$.seeds[0]"))
    }
}
