package com.jetbrains.acadus.adapters.exp

import java.io.File
import java.nio.file.Files

/**
 * The scripted acadus-exp of `src/test/testData/fake-acadus-exp/` copied into a scratch folder, so
 * that a test can set its scenarios (files next to the script) and read every call it received.
 * See the script's header for the files that steer it.
 */
class FakeAcadusExp(val dir: File = Files.createTempDirectory("fake-acadus-exp").toFile()) {

    val executable: File = File(dir, "acadus-exp").also {
        File("src/test/testData/fake-acadus-exp/acadus-exp").copyTo(it, overwrite = true)
        it.setExecutable(true)
    }

    /** Every call as its argument list, oldest first. */
    fun calls(): List<List<String>> = File(dir, "calls.log").takeIf { it.isFile }?.readLines().orEmpty()
        .map { line -> kotlinx.serialization.json.Json.parseToJsonElement(line).let { e -> (e as kotlinx.serialization.json.JsonArray).map { (it as kotlinx.serialization.json.JsonPrimitive).content } } }

    fun callsTo(command: String): List<List<String>> = calls().filter { c -> c.filterNot { it == "-q" }.let { rest -> command in rest.take(3) } }

    fun scenario(producer: String, json: String) = File(dir, "scenario-$producer.json").writeText(json)

    fun runFailure(reason: String, code: String) = File(dir, "run-failure.json").writeText("""{"reason": "$reason", "code": "$code"}""")

    /** The next [count] `status RUN` calls fail with [code] (a connection failure) before status answers again. */
    fun statusFailures(count: Int, code: String) = File(dir, "status-failures").writeText("$count $code")

    /** `runs --active` becomes a usage error, as in an acadus-exp from before it had the flag. */
    fun withoutRunsActive() = File(dir, "no-runs-active").writeText("")

    /** Defines experiment [id] for the `experiment` commands; [json] is a scenario from [ExperimentFixtures]. */
    fun experiment(id: String, json: String) = File(dir, "experiment-$id.json").writeText(json)

    fun mode(mode: String) = File(dir, "mode").writeText(mode)

    fun targets(json: String) = File(dir, "targets.json").writeText(json)

    fun checks(json: String) = File(dir, "checks.json").writeText(json)

    fun cleanUp() { dir.deleteRecursively() }

    companion object {
        /** Targets as `acadus-exp targets list` prints them, for a laptop (default), a gpu box over ssh, and a broken one. */
        const val THREE_TARGETS = """{"status": "success", "default": "laptop", "layers": [], "problems": [], "errors": 1, "warnings": 0, "targets": [
            {"name": "laptop", "valid": true, "default": true, "layers": {}, "problems": [], "summary": {"host": "local", "scheduler": "direct", "env": "venv"}},
            {"name": "box", "valid": true, "default": false, "layers": {}, "problems": [], "summary": {"host": "gpu-box", "scheduler": "direct", "env": "docker"}},
            {"name": "bad", "valid": false, "default": false, "layers": {}, "summary": {"host": "weird", "scheduler": "direct", "env": "bare"},
             "problems": [{"severity": "error", "message": "unknown host 'weird'", "scope": "bad", "field": "host"}]}]}"""
    }
}
