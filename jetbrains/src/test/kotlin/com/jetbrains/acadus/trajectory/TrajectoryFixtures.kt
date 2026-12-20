package com.jetbrains.acadus.trajectory

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.File

/**
 * The trajectory of the idea `idea-depth-helps-j2mxzq` as acadus-kb recorded it (`testData/trajectory`), the events of
 * kinds the recording has none of, and a project whose files tell the same story from the other side: a plan, an
 * implementation record, an experiment with its state file, and a run record for each run the result cites.
 */
object TrajectoryFixtures {

    const val IDEA = "idea-depth-helps-j2mxzq"
    const val RESULT = "result-depth-4-wins-g5jmba"
    const val IMPL = "impl-depth-probe-k3x9q2"
    const val PLAN = "plan-depth-probe-m4n8r1"
    const val BASE = "0123456789abcdef0123456789abcdef01234567"
    const val HEAD = "89abcdef0123456789abcdef0123456789abcdef"
    const val EXPERIMENT = "sweep"

    private val json = Json { ignoreUnknownKeys = true }

    private fun testData(name: String) = File("src/test/testData/trajectory/$name")

    fun recordedKb(): JsonObject = json.parseToJsonElement(testData("kb-trajectory-recorded.json").readText()).jsonObject

    fun recordedResultShow(): String = testData("kb-result-show-recorded.json").readText()

    /** The ids of the runs the recorded result cites, in order. */
    fun runIds(): List<String> =
        recordedKb()["events"]!!.jsonArray.map { it.jsonObject }.single { it["kind"]!!.jsonPrimitive.content == "result" }["runs"]!!.jsonArray
            .map { it.jsonObject["ref"]!!.jsonPrimitive.content.substringAfterLast('/') }

    /** The recording plus a `session`, a `related-idea`, a `code`, and a `status` event, built from acadus-kb's documented shapes. */
    fun extendedKb(): JsonObject {
        val base = recordedKb()
        val extra = listOf(
            """{"at": "2026-10-31T19:37:20Z", "kind": "session", "session": "session-20261031-k3x9q2", "title": "Depth and accuracy", "turns": [{"n": 2, "speaker": "t@x.org", "at": "2026-10-31T19:37:20Z"}], "missing": false}""",
            """{"at": "2026-10-31T19:37:25Z", "kind": "related-idea", "layer": "local", "direction": "ancestor", "relations": ["derived-from"], "idea": "idea-width-helps-a1b2c3", "title": "Width helps", "status": "tested", "depth": 1, "via": "$IDEA", "missing": false}""",
            """{"at": "2026-10-31T19:37:45.521Z", "kind": "code", "implementation": "$IMPL", "plan": "$PLAN", "idea_ref": "acadus-kb:kb-68tc607npgj4474dg14k6wpw47/$IDEA@1", "base_commit": "$BASE", "head_commit": "$HEAD", "results": ["$RESULT"], "run_count": 8}""",
            """{"at": "2026-10-31T19:40:00Z", "kind": "status", "outcome": "approved", "status": "tested", "previous": "draft", "proposal": "2026-10-31-ideation-status-bxqwxp", "proposed_by": "t@x.org", "note": "Looks right.", "rationale": null}"""
        ).map { json.parseToJsonElement(it) }
        val events = JsonArray(base["events"]!!.jsonArray + extra)
        return JsonObject(base + ("events" to events) + ("total" to JsonPrimitive(events.size)))
    }

    /** [kb] with the events of the given [kinds] removed. */
    fun without(kb: JsonObject, vararg kinds: String): JsonObject =
        JsonObject(kb + ("events" to JsonArray(kb["events"]!!.jsonArray.filter { it.jsonObject["kind"]!!.jsonPrimitive.content !in kinds })))

    /** Writes the project side under [base]: the plan, the record, the experiment, and one record per cited run plus the aggregate. */
    fun writeProject(base: File, ideaId: String = IDEA, implementationEnd: String? = "2026-10-31T19:37:44.900Z") {
        file(base, ".acadus/plans/$PLAN.md", """
            ---
            id: $PLAN
            idea: $ideaId@1
            kb: kb-68tc607npgj4474dg14k6wpw47
            status: implemented
            created_at: 2026-10-31T19:37:44.200Z
            approved_at: 2026-10-31T19:37:44.300Z
            approved_by: tester
            ---

            # Depth probe

            ## Brief

            Measure accuracy at two depths.

            ## Approach

            Add a train producer.

            ## Acceptance criteria

            - The producer declares tests.

            Smoke configuration:

            ```yaml smoke
            producer: train
            ```

            ## Out of scope

            - Nothing beyond the brief.
        """.trimIndent() + "\n")
        file(base, ".acadus/implementations/$IMPL.json", """
            {"format": "acadus-implementation/1", "id": "$IMPL", "plan": "$PLAN", "idea": {"idea": "$ideaId", "version": 1, "kb": "kb-68tc607npgj4474dg14k6wpw47"},
             "agent": {"job_id": "job-1", "engine": "fake", "model": null}, "branch": "acadus/$PLAN", "base_commit": "$BASE", "head_commit": "$HEAD",
             "producers": ["train"], "checks": [{"check": "manifest-valid", "status": "passed", "message": null}, {"check": "smoke-run", "status": "passed", "message": "train-1"}],
             "suggestions": [], "state": "done", "created_at": "2026-10-31T19:37:44.600Z", "ended_at": ${implementationEnd?.let { "\"$it\"" } ?: "null"}}
        """.trimIndent() + "\n")
        file(base, ".acadus/experiments/$EXPERIMENT.yaml", "id: $EXPERIMENT\nproducer: train\ntests: {idea: $ideaId, version: 1}\nparams:\n  grid:\n    lr: [0.1, 0.01]\n    depth: [2, 4]\nseeds: {count: 2}\nbudget: {max_runs: 20}\n")
        file(base, ".acadus/experiments/$EXPERIMENT.state.json", """
            {"format": "acadus-experiment-state/1", "experiment_id": "$EXPERIMENT", "producer": "train",
             "invocation": {"pid": 1, "started_at": "2026-10-31T19:37:45.081Z", "ended_at": "2026-10-31T19:37:51.691Z", "state": "done"},
             "items": [${runIds().joinToString(",") { """{"index": 0, "run_id": "$it", "state": "finished"}""" }}]}
        """.trimIndent())
        val kbRuns = recordedKb()["events"]!!.jsonArray.map { it.jsonObject }.single { it["kind"]!!.jsonPrimitive.content == "result" }["runs"]!!.jsonArray.map { it.jsonObject }
        kbRuns.forEach { r ->
            val id = r["ref"]!!.jsonPrimitive.content.substringAfterLast('/')
            runRecord(base, id, "train", r["at"]!!.jsonPrimitive.content, ideaId, EXPERIMENT)
        }
        runRecord(base, "sweep-aggregate-2026-10-31T19-37-52-412", "sweep-aggregate", "2026-10-31T19:37:52.412Z", ideaId, EXPERIMENT)
    }

    fun runRecord(base: File, id: String, producer: String, at: String, ideaId: String, experiment: String?) {
        file(base, ".acadus/runs/$id.json", """
            {"schema_version": 2, "run_id": "$id", "producer_id": "$producer", "runner": "acadus-exp", "state": "finished",
             "state_history": [{"state": "finished", "at": "$at"}], "timestamp": "$at", "exit_code": 0,
             "tests": [{"idea": "$ideaId", "version": 1}]${experiment?.let { ", \"experiment_id\": \"$it\"" } ?: ""},
             "params": {"depth": 2, "lr": 0.1}, "seed": 0, "produced_at_commit": "$HEAD"}
        """.trimIndent())
    }

    private fun file(base: File, path: String, text: String) = File(base, path).also { it.parentFile.mkdirs() }.writeText(text)

    /** A KB trajectory with one event of each of the given kinds at the same instant, for tie-order tests. */
    fun sameInstantKb(at: String, vararg kinds: String): JsonObject = buildJsonObject {
        put("status", "success")
        put("idea", buildJsonObject { put("id", IDEA); put("title", "Depth helps"); put("status", "draft"); put("version", 1) })
        put("events", JsonArray(kinds.map { k -> buildJsonObject { put("at", at); put("kind", k); put("version", 1); put("statement", "s"); put("type", "hypothesis"); put("outcome", "supports"); put("result", "result-x-aaaaaa"); put("runs", JsonArray(emptyList())) } }))
    }
}
