package com.jetbrains.acadus.engine

import com.jetbrains.acadus.adapters.exp.ExperimentFixtures
import com.jetbrains.acadus.adapters.exp.ExperimentProjectTestCase
import com.jetbrains.acadus.model.StaleReason
import org.yaml.snakeyaml.Yaml
import java.io.File

/** Promoting a number from an experiment into the manuscript. */
class ExperimentPromotionTest : ExperimentProjectTestCase() {

    private val first = """{"depth": 2, "lr": 0.1}"""

    private fun setUpExperiment() {
        write(".acadus/experiments/sweep.yaml", "id: sweep\nproducer: train\n")
        write(".acadus/experiments/sweep/aggregate.json", ExperimentFixtures.aggregateFile(listOf("train-a0", "train-a1"), 0.615))
        runRecord("train-a0", first, 0, "2026-10-31T12:01:00.000Z")
        runRecord("train-a1", first, 1, "2026-10-31T12:02:00.000Z")
        write(".acadus/experiments/sweep.state.json", """{"format": "acadus-experiment-state/1", "experiment_id": "sweep", "items": [
            {"index": 0, "configuration": "depth=2,lr=0.1", "config_id": "depth_2_lr_0_1", "params": $first, "seed": 0, "run_id": "train-a0", "state": "finished", "values": {"acc": 0.61}},
            {"index": 1, "configuration": "depth=2,lr=0.1", "config_id": "depth_2_lr_0_1", "params": $first, "seed": 1, "run_id": "train-a1", "state": "finished", "values": {"acc": 0.62}}]}""")
        mirror()
    }

    private fun producers(): List<Map<*, *>> = ((Yaml().load<Map<*, *>>(manifestText))["producers"] as List<*>).filterIsInstance<Map<*, *>>()

    fun testPromotingAnAggregateMeanDeclaresTheArtifactAndInsertsTheMacro() {
        setUpExperiment()
        myFixture.configureByText("paper.tex", "Accuracy was <caret> on the held-out set.\n")

        val result = promotion().promote(PromotionRequest("sweep", "acc", configId = "depth_2_lr_0_1"), myFixture.editor)

        assertEquals("sweep_depth_2_lr_0_1_acc_mean", result.artifactId)
        assertEquals("sweep_summary", result.producerId)
        assertTrue(result.inserted)
        assertEquals("Accuracy was \\acadusvalue{sweep_depth_2_lr_0_1_acc_mean} on the held-out set.\n", myFixture.editor.document.text)

        // The manifest: version 2, a producer that re-aggregates, and the value read through by_id.
        val doc = Yaml().load<Map<*, *>>(manifestText)
        assertEquals(2, doc["version"])
        val producer = producers().single()
        assertEquals("sweep_summary", producer["id"])
        assertEquals(mapOf("kind" to "command", "argv" to listOf("acadus-exp", "experiment", "aggregate", "sweep")), producer["run"])
        assertEquals(listOf(".acadus/experiments/sweep.yaml"), producer["inputs"])
        val artifact = (producer["artifacts"] as List<*>).single() as Map<*, *>
        assertEquals("value", artifact["kind"])
        assertEquals(".acadus/experiments/sweep/aggregate.json", artifact["path"])
        assertEquals("\$.by_id.depth_2_lr_0_1.acc.mean", artifact["selector"])
        assertEquals("%.3f", artifact["format"])

        // The binding resolves to the file's number, and the artifact is fresh.
        val binding = graph.bindingsForArtifact(result.artifactId).single()
        assertEquals("paper.tex", binding.manuscriptPath)
        assertEquals("0.615", FingerprintService(project).extractFormattedValue(graph.artifactDecl(result.artifactId)!!))
        assertEquals(StaleReason.NONE, staleness.statusFor(result.artifactId, fresh = true).reason)
    }

    fun testPromotingTheSameNumberTwiceReusesTheArtifact() {
        setUpExperiment()
        myFixture.configureByText("paper.tex", "<caret>\n")
        val request = PromotionRequest("sweep", "acc", configId = "depth_2_lr_0_1")
        val one = promotion().promote(request, myFixture.editor)

        val two = promotion().promote(request, myFixture.editor)

        assertEquals(one.artifactId, two.artifactId)
        assertEquals(1, (producers().single()["artifacts"] as List<*>).size)
        assertEquals(2, graph.bindingsForArtifact(one.artifactId).size)
    }

    fun testAnotherStatisticAndAnotherConfigurationAddArtifactsToTheSameProducer() {
        setUpExperiment()
        promotion().promote(PromotionRequest("sweep", "acc", configId = "depth_2_lr_0_1"), null)
        val std = promotion().promote(PromotionRequest("sweep", "acc", configId = "depth_2_lr_0_1", stat = "std", format = "%.4f"), null)
        val other = promotion().promote(PromotionRequest("sweep", "acc", configId = "depth_4_lr_0_1"), null)

        assertEquals(1, producers().size)
        val ids = (producers().single()["artifacts"] as List<*>).map { (it as Map<*, *>)["id"] }
        assertEquals(listOf("sweep_depth_2_lr_0_1_acc_mean", "sweep_depth_2_lr_0_1_acc_std", "sweep_depth_4_lr_0_1_acc_mean"), ids)
        assertEquals("0.0100", FingerprintService(project).extractFormattedValue(graph.artifactDecl(std.artifactId)!!))
        assertEquals("0.715", FingerprintService(project).extractFormattedValue(graph.artifactDecl(other.artifactId)!!))
    }

    fun testWithNoTexFileOpenTheArtifactIsDeclaredAndTheSnippetReturned() {
        setUpExperiment()

        val result = promotion().promote(PromotionRequest("sweep", "acc", configId = "depth_2_lr_0_1"), null)

        assertFalse(result.inserted)
        assertEquals("\\acadusvalue{sweep_depth_2_lr_0_1_acc_mean}", result.snippet)
        assertNotNull(graph.artifactDecl(result.artifactId))
    }

    fun testAnExistingManifestKeepsItsProducersAndIsRaisedToVersionTwo() {
        setUpExperiment()
        write(".acadus/manifest.yaml", "version: 1\nproducers:\n  - id: train\n    script: scripts/train.py\n    artifacts:\n      - {id: acc, kind: value, path: out/m.json, selector: \"\$.acc\"}\n")

        promotion().promote(PromotionRequest("sweep", "acc", configId = "depth_2_lr_0_1"), null)

        assertEquals(2, Yaml().load<Map<*, *>>(manifestText)["version"])
        assertEquals(listOf("train", "sweep_summary"), producers().map { it["id"] })
    }

    fun testTheStandardDeviationOfOneRunIsRefused() {
        setUpExperiment()

        val e = expectFailure<ExperimentPromotionException> {
            promotion().promote(PromotionRequest("sweep", "acc", configId = "depth_4_lr_0_1", stat = "std"), null)
        }

        assertTrue(e.message, "not defined" in e.message!! && "1 value" in e.message!!)
        assertFalse(File(baseDir, ".acadus/manifest.yaml").exists())
    }

    fun testWithNoAggregateYouAreToldToAggregateFirst() {
        write(".acadus/experiments/sweep.yaml", "id: sweep\n")

        val e = expectFailure<ExperimentPromotionException> {
            promotion().promote(PromotionRequest("sweep", "acc", configId = "depth_2_lr_0_1"), null)
        }

        assertTrue(e.message, "Aggregate it first" in e.message!!)
    }

    fun testAnUnknownConfigurationOrMetricIsRefused() {
        setUpExperiment()

        assertTrue("configuration" in expectFailure<ExperimentPromotionException> { promotion().promote(PromotionRequest("sweep", "acc", configId = "nope"), null) }.message!!)
        assertTrue("metric" in expectFailure<ExperimentPromotionException> { promotion().promote(PromotionRequest("sweep", "loss", configId = "depth_2_lr_0_1"), null) }.message!!)
    }

    fun testABadFormatIsRefusedBeforeAnythingIsWritten() {
        setUpExperiment()

        expectFailure<ExperimentPromotionException> {
            promotion().promote(PromotionRequest("sweep", "acc", configId = "depth_2_lr_0_1", format = "%s"), null)
        }
        assertFalse(File(baseDir, ".acadus/manifest.yaml").exists())
    }

    fun testPromotingASingleRunPinsItsValueInAFileOfItsOwn() {
        setUpExperiment()
        myFixture.configureByText("paper.tex", "<caret>")

        val result = promotion().promote(PromotionRequest("sweep", "acc", runId = "train-a1"), myFixture.editor)

        assertEquals("sweep_depth_2_lr_0_1_acc_seed1", result.artifactId)
        val pin = File(baseDir, ".acadus/experiments/sweep/runs/train-a1.json")
        assertTrue(pin.isFile)
        assertTrue(pin.readText(), "\"acadus-promoted-run/1\"" in pin.readText() && "\"run_id\": \"train-a1\"" in pin.readText())
        assertEquals("0.620", FingerprintService(project).extractFormattedValue(graph.artifactDecl(result.artifactId)!!))
        val origin = ExperimentOrigin.of(graph.artifactDecl(result.artifactId)!!, baseDir)
        assertEquals(ExperimentOrigin.PinnedRun("sweep", "train-a1", "acc"), origin)
        assertEquals(StaleReason.NONE, staleness.statusFor(result.artifactId, fresh = true).reason)
    }

    fun testARunThatDoesNotCountAnyMoreCannotBePromoted() {
        setUpExperiment()

        val e = expectFailure<ExperimentPromotionException> { promotion().promote(PromotionRequest("sweep", "acc", runId = "train-gone"), null) }

        assertTrue(e.message, "does not" in e.message!! || "not a run that counts" in e.message!!)
    }

    fun testUpdatingASupersededAggregateAggregatesAgainAndAdoptsTheNewNumber() {
        setUpExperiment()
        fake.experiment("sweep", """{"producer": "train", "statuses": [], "aggregate_file": ${ExperimentFixtures.aggregateFile(listOf("train-a0", "train-a1"), 0.615)},
            "aggregate_file_after": ${ExperimentFixtures.aggregateFile(listOf("train-a0", "train-a1", "train-a2"), 0.64)}}""")
        val id = promotion().promote(PromotionRequest("sweep", "acc", configId = "depth_2_lr_0_1"), null).artifactId
        runRecord("train-a2", first, 2, "2026-10-31T13:00:00.000Z")
        assertNotNull(ExperimentSupersession.check(baseDir, ExperimentOrigin.of(graph.artifactDecl(id)!!, baseDir)!!))
        // The fake's first aggregate call writes the old content; the update is the second.
        project.getService(com.jetbrains.acadus.adapters.exp.ExperimentService::class.java).aggregate("sweep")

        val message = promotion().updateToLatest(id)

        assertTrue(message, "Aggregated 'sweep' again" in message)
        assertEquals("0.640", FingerprintService(project).extractFormattedValue(graph.artifactDecl(id)!!))
        assertNull(ExperimentSupersession.check(baseDir, ExperimentOrigin.of(graph.artifactDecl(id)!!, baseDir)!!))
        assertEquals(StaleReason.NONE, staleness.statusFor(id, fresh = true).reason)
    }

    fun testUpdatingAPinnedRunPointsTheArtifactAtTheNewestRun() {
        setUpExperiment()
        val id = promotion().promote(PromotionRequest("sweep", "acc", runId = "train-a0"), null).artifactId
        runRecord("train-a0b", first, 0, "2026-10-31T13:00:00.000Z")
        write(".acadus/experiments/sweep.state.json", """{"items": [
            {"index": 0, "configuration": "depth=2,lr=0.1", "config_id": "depth_2_lr_0_1", "params": $first, "seed": 0, "run_id": "train-a0b", "state": "finished", "values": {"acc": 0.7}}]}""")

        val message = promotion().updateToLatest(id)

        assertTrue(message, "train-a0b" in message)
        assertEquals(".acadus/experiments/sweep/runs/train-a0b.json", graph.artifactDecl(id)!!.path)
        assertEquals("0.700", FingerprintService(project).extractFormattedValue(graph.artifactDecl(id)!!))
    }

    fun testUpdatingSomethingThatIsNotSupersededSaysSo() {
        setUpExperiment()
        val id = promotion().promote(PromotionRequest("sweep", "acc", configId = "depth_2_lr_0_1"), null).artifactId

        assertTrue(promotion().updateToLatest(id).contains("already holds the latest result"))
        expectFailure<ExperimentPromotionException> { promotion().updateToLatest("nope") }
    }

    fun testTheRecordOfAnAggregateIsNotAProducerInTheGraph() {
        // acadus-exp's record of `experiment aggregate` has an artifact `aggregate` for every experiment and no script.
        write(".acadus/runs/sweep-aggregate-2026-10-31T12-05-00-000.json", """{"schema_version": 2, "run_id": "sweep-aggregate-2026-10-31T12-05-00-000", "producer_id": "sweep-aggregate",
            "runner": "acadus-exp", "state": "finished", "state_history": [], "timestamp": "2026-10-31T12:05:00.000Z", "exit_code": 0, "aggregate_of": "sweep", "experiment_id": "sweep",
            "script": ".acadus/experiments/sweep.yaml", "artifacts": [{"id": "aggregate", "kind": "value", "path": ".acadus/experiments/sweep/aggregate.json"}]}""")
        write(".acadus/runs/lone-2026-10-31T12-05-00-000.json", """{"schema_version": 2, "run_id": "lone-2026-10-31T12-05-00-000", "producer_id": "lone",
            "runner": "acadus-exp", "state": "finished", "state_history": [], "timestamp": "2026-10-31T12:05:00.000Z", "exit_code": 0, "script": "s.py", "artifacts": []}""")
        mirror()

        assertEquals(listOf("lone"), graph.graph().producers.map { it.id })
    }
}
