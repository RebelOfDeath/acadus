package com.jetbrains.acadus.trajectory

import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.adapters.kb.AcadusKbCli
import com.jetbrains.acadus.engine.kb.KnowledgeBaseException
import com.jetbrains.acadus.engine.kb.KnowledgeBaseService
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull

/** A refusal with a message for the person or the agent. */
class DiscussResultException(message: String) : Exception(message)

/** What the caller knows about a result it just recorded, in case acadus-kb cannot be asked again. */
data class ResultFacts(val resultId: String, val outcome: String = "", val statement: String = "", val tests: String = "")

/** The session a result is discussed in, and what became of the seed. */
@Serializable
data class DiscussResultInfo(
    val success: Boolean,
    val message: String,
    val resultId: String,
    val sessionId: String? = null,
    /** The knowledge base tab route of the session, `x/ideation/session/<id>`. */
    val route: String? = null,
    /** True when acadus-kb stored the seed with the session at no cost (its `session new` takes `--seed`). */
    val seeded: Boolean = false,
    /** True when the seed was sent as the first turn, which called a model. */
    val seedSent: Boolean = false,
    /** acadus-kb's estimate for sending the seed as a turn, in US dollars, when it gave one. */
    val estimatedCostUsd: Double? = null,
    /** The text that seeds the session: what a first turn would say. */
    val seedText: String = ""
)

/**
 * The "new questions" edge of the loop: a session in the knowledge base seeded with a result.
 *
 * Starting a session calls no model and costs nothing. acadus-kb has no way to seed one (checked from
 * `ideation session new --help`, see [KnowledgeBaseService.sessionSeedSupported]), so the seed goes in as the
 * first turn with `ideation say`, which calls a model and files suggestions. Callers ask the person first and
 * show [estimate], from `say --plan`, which calls nothing.
 */
@Service(Service.Level.PROJECT)
class DiscussResultService(private val project: Project) {

    private val kb get() = KnowledgeBaseService.getInstance(project)

    /** Why a result cannot be discussed, or null. Needs a knowledge base that has ideation and can start sessions. */
    fun problem(): String? = kb.ideationProblem()

    /** The seed for [facts]: acadus-kb's own record of the result when it answers, the caller's facts otherwise. */
    fun seedText(facts: ResultFacts, indicator: ProgressIndicator? = null): String =
        ResultSeed.build(facts, runCatching { kb.resultDetails(facts.resultId, indicator) }.getOrNull())

    /**
     * Starts the session. With seeding support the seed is stored with it. Otherwise the session is empty and
     * [DiscussResultInfo.seedSent] is false; call [sendSeed] after the person confirms.
     */
    fun start(facts: ResultFacts, indicator: ProgressIndicator? = null): DiscussResultInfo {
        problem()?.let { throw DiscussResultException(it) }
        val seed = seedText(facts, indicator)
        val started = try {
            kb.startSession("Discuss ${facts.resultId}", seed, indicator)
        } catch (e: KnowledgeBaseException) {
            throw DiscussResultException(e.message ?: "The session could not be started.")
        }
        return DiscussResultInfo(
            success = true, resultId = facts.resultId, sessionId = started.id, route = routeOf(started.id), seeded = started.seeded, seedText = seed,
            message = if (started.seeded) "Started session ${started.id}, seeded with the result."
            else "Started session ${started.id}. This acadus-kb cannot seed a session, so the result is not in it yet: sending it as the first turn calls a model."
        )
    }

    /** What sending the seed would cost, from `ideation say --plan`; null when acadus-kb gave no estimate. */
    fun estimate(session: String, seed: String, indicator: ProgressIndicator? = null): Double? =
        runCatching { kb.sayEstimateUsd(session, seed, indicator) }.getOrNull()

    /** Sends [seed] as the first turn of [session]. Calls a model; the caller has the person's yes. */
    fun sendSeed(session: String, seed: String, indicator: ProgressIndicator? = null): AcadusKbCli.Result {
        problem()?.let { throw DiscussResultException(it) }
        return try {
            kb.say(session, seed, indicator)
        } catch (e: KnowledgeBaseException) {
            throw DiscussResultException(e.message ?: "The turn could not be sent.")
        }
    }

    companion object {
        fun getInstance(project: Project): DiscussResultService = project.service()
        fun routeOf(session: String) = "x/ideation/session/$session"

        /** What a tool result says after recording a result, so an agent can continue the loop. */
        fun hint(resultId: String) = "To discuss this result in a new ideation session, call acadus_discuss_result with resultId $resultId."
        private const val DOLLARS = "$%.2f"
        fun costText(usd: Double?): String = if (usd == null) "an amount acadus-kb could not estimate" else "about " + DOLLARS.format(java.util.Locale.ROOT, usd)

        /** The question put to the person before a turn is sent: it says the turn calls a model and what it may cost. */
        fun confirmationText(resultId: String, estimateUsd: Double?): String =
            "Send result $resultId as the first turn of the session?\n\n" +
                "A turn calls a model and files suggestions in the knowledge base, so it costs money: ${costText(estimateUsd)} by acadus-kb's estimate. " +
                "The session is visible to every reader of the knowledge base. Nothing is sent if you say no, and the empty session stays."
    }
}

/** Builds the text that opens a session about a result. It starts with a letter, since `ideation say` reads a leading `-` as an option. */
object ResultSeed {
    private const val MAX_CONFIGURATIONS = 12

    fun build(facts: ResultFacts, details: JsonObject?): String {
        fun text(o: JsonObject?, key: String) = (o?.get(key) as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull.orEmpty()
        val idea = details?.get("idea") as? JsonObject
        val outcome = text(details, "outcome").ifEmpty { facts.outcome }
        val statement = text(details, "statement").ifEmpty { facts.statement }
        val tests = text(details, "tests").ifEmpty { facts.tests }
        val version = Regex("@([0-9]+)$").find(tests)?.groupValues?.get(1)
        val title = text(idea, "title")
        val tested = text(idea, "statement_tested")
        return buildString {
            append("Result ${facts.resultId}")
            if (tests.isNotEmpty()) append(" tested ${tests.substringAfterLast('/')}")
            if (title.isNotEmpty()) append(" (\"$title\"${version?.let { ", version $it" }.orEmpty()})")
            appendLine(".")
            if (tested.isNotEmpty()) appendLine("The idea as tested: $tested")
            if (outcome.isNotEmpty()) appendLine("Outcome: $outcome.")
            if (statement.isNotEmpty()) appendLine("What it showed: $statement")
            val experiment = details?.get("experiment") as? JsonObject
            val aggregate = experiment?.get("aggregate") as? JsonObject
            if (experiment != null) {
                val configurations = (aggregate?.get("configurations") as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }
                val runs = (details["runs"] as? JsonArray)?.size
                appendLine("Experiment ${text(experiment, "id")}: aggregate over ${runs ?: "its"} runs in ${configurations.size} configurations.")
                configurations.take(MAX_CONFIGURATIONS).forEach { c ->
                    val metrics = (c["metrics"] as? JsonObject).orEmpty().entries.joinToString("; ") { (name, m) ->
                        val o = m as? JsonObject
                        val mean = (o?.get("mean") as? JsonPrimitive)?.doubleOrNull
                        val n = (o?.get("n") as? JsonPrimitive)?.intOrNull
                        "$name mean ${mean?.let { java.math.BigDecimal(it).round(java.math.MathContext(4)).stripTrailingZeros().toPlainString() } ?: "?"}${n?.let { " (n=$it)" }.orEmpty()}"
                    }
                    appendLine("- ${text(c, "key")}: $metrics")
                }
                if (configurations.size > MAX_CONFIGURATIONS) appendLine("- and ${configurations.size - MAX_CONFIGURATIONS} more configurations.")
            }
            append("What new questions does this result raise, and does it change how the idea should be stated?")
        }
    }
}
