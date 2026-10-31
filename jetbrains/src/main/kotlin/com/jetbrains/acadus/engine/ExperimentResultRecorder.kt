package com.jetbrains.acadus.engine

import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.adapters.exp.ExperimentService
import com.jetbrains.acadus.engine.kb.KnowledgeBaseException
import com.jetbrains.acadus.engine.kb.KnowledgeBaseService
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** A refusal with a message for the person or the agent: bad argument, no experiment, no usable knowledge base. */
class ExperimentResultException(message: String) : Exception(message)

@Serializable
data class RecordExperimentResultInfo(
    val success: Boolean,
    /** False when the knowledge base connection (or acadus-kb version) cannot take a result; [message] says why. */
    val supported: Boolean,
    val message: String,
    val resultId: String? = null,
    /** How many runs the result cites. */
    val runs: Int = 0,
    /** Project-relative path of the bundle that was recorded, when the result carries it. */
    val bundlePath: String? = null,
    /** The run export format acadus-kb accepted. */
    val exportFormat: String? = null,
    /** False when an older acadus-kb took the result without the experiment block. */
    val experimentIncluded: Boolean = true,
    /** The attempts made, in order: `acadus-run/2 with the experiment bundle`, then the fallbacks. */
    val attempts: List<String> = emptyList(),
    val acadusKbResult: String? = null,
    /** What to do next, when a result was recorded: `acadus_discuss_result` starts a session about it. */
    val next: String? = null
)

/**
 * Records an experiment as one result in acadus-kb: `acadus-exp experiment export ID --outcome ...
 * --statement ...`, then the `acadus-kb ideation result add` command it prints, run on the project's
 * knowledge base folder with every value as `--flag=value`.
 *
 * Fallback for an older acadus-kb, tried in this order and decided from its error text, not from
 * `--version` (a build carries a version before it has every feature):
 * 1. The first attempt is `acadus-run/2` with `--experiment <bundle>`.
 * 2. When the error says `unrecognized arguments` and names `--experiment` (argparse of a build that
 *    has no bundle option), the export is made again with `--omit-experiment`, and the result has no
 *    experiment block.
 * 3. When the error says `unknown run export format` (an acadus-kb that reads only `acadus-run/1`),
 *    the export is made again with `--run-format acadus-run/1 --omit-experiment`.
 */
class ExperimentResultRecorder(private val project: Project) {

    private val kb get() = KnowledgeBaseService.getInstance(project)
    private val exp get() = project.service<ExperimentService>()

    /** What the confirmation says: the experiment, the idea version, the number of finished runs, the outcome and statement. */
    fun confirmationDetails(experimentId: String, outcome: String, statement: String, tests: String): String {
        val status = exp.status(experimentId)
        val value = status.value ?: throw ExperimentResultException(status.error ?: "acadus-exp did not answer.")
        val versions = tests.trim().ifEmpty { value.tests.joinToString(", ").ifEmpty { "the idea version the export names (the experiment declares none)" } }
        return "An AI agent wants to record experiment '$experimentId' (${value.counts.finished} finished runs) as one '$outcome' result testing $versions " +
            "in the knowledge base: $statement\nacadus-kb will file a status proposal for a person to decide; the idea's status is not changed."
    }

    fun record(experimentId: String, outcome: String, statement: String, tests: String, indicator: ProgressIndicator?): RecordExperimentResultInfo {
        val cleanOutcome = outcome.trim().lowercase()
        if (cleanOutcome !in OUTCOMES) throw ExperimentResultException("Unknown outcome '$outcome'. Use one of: ${OUTCOMES.joinToString(", ")}.")
        if (statement.isBlank()) throw ExperimentResultException("Pass the statement: what the experiment showed, in a person's words.")
        val cleanTests = tests.trim()
        if (cleanTests.isNotEmpty() && !TESTS.matches(cleanTests)) {
            throw ExperimentResultException("'tests' is <idea id>@<version>, for example idea-trust-calibration-probe-k3x5q2@2, or acadus-kb:<kb id>/<idea id>@<version>.")
        }
        kb.recordResultProblem()?.let { return RecordExperimentResultInfo(success = false, supported = false, message = it) }
        // Before anything is exported: a project with no knowledge base folder has nowhere to record to.
        try { kb.requirePresent() } catch (e: KnowledgeBaseException) { throw ExperimentResultException(e.message ?: "This project has no knowledge base.") }

        val attempts = mutableListOf<String>()
        var omit = false
        var v1 = false
        var last: RecordExperimentResultInfo? = null
        repeat(3) {
            attempts += (if (v1) "acadus-run/1" else "acadus-run/2") + if (omit) " without the experiment bundle" else " with the experiment bundle"
            val export = exp.export(experimentId, cleanOutcome, statement.trim(), omitExperiment = omit, runFormatV1 = v1, indicator = indicator)
            val exported = export.value ?: throw ExperimentResultException(export.error ?: "acadus-exp could not export the experiment.")
            val args = addArguments(exported.argv, cleanTests, statement.trim())
                ?: throw ExperimentResultException("acadus-exp printed a command this plugin cannot read: ${exported.argv.joinToString(" ")}")
            val res = try {
                kb.recordResultWithArgs(args, indicator)
            } catch (e: KnowledgeBaseException) {
                throw ExperimentResultException(e.message ?: "Recording the result failed.")
            }
            val bundle = exported.bundle?.takeIf { !omit }
            if (res.ok) {
                val result = res.json?.get("result") as? JsonObject
                val id = (result?.get("id") as? JsonPrimitive)?.content
                return RecordExperimentResultInfo(
                    success = true, supported = true, message = if (id != null) "Recorded $id." else "Recorded the result.",
                    resultId = id, runs = exported.runs, bundlePath = bundle?.let { relative(it) }, exportFormat = exported.runFormat,
                    experimentIncluded = !omit, attempts = attempts.toList(),
                    acadusKbResult = res.stdout.lines().lastOrNull { it.isNotBlank() }?.trim(),
                    next = id?.let { com.jetbrains.acadus.trajectory.DiscussResultService.hint(it) }
                )
            }
            val text = res.failureMessage() + "\n" + res.stdout + "\n" + res.stderr
            last = RecordExperimentResultInfo(
                success = false, supported = true, message = res.failureMessage(), runs = exported.runs,
                exportFormat = exported.runFormat, experimentIncluded = !omit, attempts = attempts.toList()
            )
            when {
                !omit && EXPERIMENT_REJECTED.containsMatchIn(text) && "--experiment" in text -> omit = true
                !v1 && UNKNOWN_FORMAT in text -> { v1 = true; omit = true }
                else -> return last!!
            }
        }
        return last!!
    }

    private fun relative(path: String): String = runCatching {
        java.io.File(project.basePath!!).canonicalFile.toPath().relativize(java.io.File(path).canonicalFile.toPath()).toString().replace('\\', '/')
    }.getOrDefault(path)

    companion object {
        /** acadus-kb's own error for an export it cannot read (`acadus-kb` `ideation/results.py`). */
        internal const val UNKNOWN_FORMAT = "unknown run export format"
        /** argparse's error for an option the installed acadus-kb does not have; the text must also name `--experiment`. */
        internal val EXPERIMENT_REJECTED = Regex("unrecognized arguments")
        internal val OUTCOMES = listOf("supports", "contradicts", "mixed", "inconclusive")
        val OUTCOME_CHOICES: List<String> get() = OUTCOMES
        private val TESTS = Regex("^(acadus-kb:kb-[0-9a-hjkmnp-tv-z]{26}/)?idea-[a-z0-9-]+-[a-z2-7]{6}@[1-9][0-9]*$")
        private val VALUE_FLAGS = setOf("--tests", "--outcome", "--statement", "--run", "--experiment", "--user", "--kb")

        /**
         * The arguments after `acadus-kb ideation result add` in the printed [argv], every value
         * joined to its flag as `--flag=value` (a statement may start with `-`). [tests] replaces the
         * printed `--tests`, and [statement] the statement, when given. Null when [argv] is not
         * a `result add` command.
         */
        fun addArguments(argv: List<String>, tests: String, statement: String): List<String>? {
            val at = argv.indexOfFirst { it == "add" }
            if (at < 3 || argv.getOrNull(at - 1) != "result" || argv.getOrNull(at - 2) != "ideation") return null
            val out = mutableListOf<String>()
            var i = at + 1
            var sawTests = false
            while (i < argv.size) {
                val token = argv[i]
                val flag = token.substringBefore('=')
                if (flag in VALUE_FLAGS) {
                    val value = if ('=' in token) token.substringAfter('=') else argv.getOrNull(++i) ?: return null
                    when {
                        flag == "--tests" -> { sawTests = true; out += "--tests=${tests.ifEmpty { value }}" }
                        flag == "--statement" -> out += "--statement=${statement.ifEmpty { value }}"
                        else -> out += "$flag=$value"
                    }
                } else out += token
                i++
            }
            if (!sawTests && tests.isNotEmpty()) out += "--tests=$tests"
            return out
        }
    }
}
