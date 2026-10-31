package com.jetbrains.acadus.implementation

import org.yaml.snakeyaml.Yaml
import java.io.File
import java.security.SecureRandom

enum class PlanStatus(val wire: String) {
    DRAFT("draft"), APPROVED("approved"), IMPLEMENTED("implemented"), ABANDONED("abandoned");

    companion object {
        fun of(text: String?): PlanStatus? = entries.firstOrNull { it.wire == text?.trim() }
    }
}

/** The run that decides whether an implementation works: a producer, and how to start it small. */
data class SmokeConfig(
    val producer: String,
    val target: String? = null,
    val params: Map<String, String> = emptyMap()
)

/** An idea version, as `idea-<slug>-<6>@<n>`, with the knowledge base's id when known. */
data class IdeaRef(val idea: String, val version: Int, val kb: String? = null) {
    val short: String get() = "$idea@$version"
}

/**
 * `.acadus/plans/<id>.md`: frontmatter, then a brief, an approach, acceptance criteria (with the
 * smoke configuration in a fenced `yaml smoke` block), and what is out of scope. A person edits it
 * before approving, so [parse] reads what a person can plausibly leave behind.
 */
data class Plan(
    val id: String,
    val idea: IdeaRef,
    val status: PlanStatus,
    val createdAt: String,
    val approvedAt: String? = null,
    val approvedBy: String? = null,
    val title: String,
    val brief: String,
    val approach: String,
    val acceptanceCriteria: List<String>,
    val smoke: SmokeConfig,
    val outOfScope: List<String>
) {
    fun render(): String = buildString {
        appendLine("---")
        appendLine("id: $id")
        appendLine("idea: ${idea.short}")
        idea.kb?.let { appendLine("kb: $it") }
        appendLine("status: ${status.wire}")
        appendLine("created_at: $createdAt")
        appendLine("approved_at: ${approvedAt ?: "null"}")
        appendLine("approved_by: ${approvedBy?.let { yamlScalar(it) } ?: "null"}")
        appendLine("---")
        appendLine()
        appendLine("# ${title.lines().first().trim()}")
        appendLine()
        appendLine("## Brief")
        appendLine()
        appendLine(brief.trim())
        appendLine()
        appendLine("## Approach")
        appendLine()
        appendLine(approach.trim())
        appendLine()
        appendLine("## Acceptance criteria")
        appendLine()
        acceptanceCriteria.forEach { appendLine("- ${it.trim().replace("\n", " ")}") }
        appendLine()
        appendLine("Smoke configuration:")
        appendLine()
        appendLine("```yaml smoke")
        appendLine("producer: ${yamlScalar(smoke.producer)}")
        smoke.target?.let { appendLine("target: ${yamlScalar(it)}") }
        if (smoke.params.isNotEmpty()) {
            appendLine("params:")
            smoke.params.forEach { (k, v) -> appendLine("  ${yamlScalar(k)}: ${yamlScalar(v)}") }
        }
        appendLine("```")
        appendLine()
        appendLine("## Out of scope")
        appendLine()
        if (outOfScope.isEmpty()) appendLine("- Nothing beyond the brief.") else outOfScope.forEach { appendLine("- ${it.trim().replace("\n", " ")}") }
    }

    companion object {
        private val random = SecureRandom()
        private const val ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789"
        private val ID = Regex("^plan-[a-z0-9-]+-[a-z0-9]{6}$")
        private val STOP = setOf("a", "an", "the", "of", "for", "to", "and", "in", "on", "with", "is", "are", "be", "does", "do", "when", "than")

        fun isValidId(id: String) = ID.matches(id)

        fun suffix(): String = (1..6).map { ALPHABET[random.nextInt(ALPHABET.length)] }.joinToString("")

        /** Up to five words of [text] (without stopwords) joined by `-`, lower case, letters and digits only. */
        fun slug(text: String): String =
            text.lowercase().split(Regex("[^a-z0-9]+")).filter { it.isNotEmpty() && it !in STOP }.take(5).joinToString("-").ifEmpty { "plan" }

        fun newId(title: String): String = "plan-${slug(title)}-${suffix()}"

        private val sections = Regex("^## (.+)$", RegexOption.MULTILINE)

        /** Reads [text], or returns null with the reason in [problems]. */
        fun parse(text: String, problems: MutableList<String> = mutableListOf()): Plan? {
            val match = Regex("^---\\r?\\n(.*?)\\r?\\n---\\r?\\n?(.*)$", RegexOption.DOT_MATCHES_ALL).find(text)
            if (match == null) {
                problems += "The plan has no frontmatter."
                return null
            }
            @Suppress("UNCHECKED_CAST")
            val front = runCatching { Yaml().load<Any?>(match.groupValues[1]) as? Map<String, Any?> }.getOrNull()
            if (front == null) {
                problems += "The plan's frontmatter is not valid YAML."
                return null
            }
            val body = match.groupValues[2]
            val id = front["id"]?.toString()?.trim().orEmpty()
            if (!isValidId(id)) problems += "The plan id '$id' is not plan-<slug>-<6 characters>."
            val ideaText = front["idea"]?.toString()?.trim().orEmpty()
            val ideaMatch = Regex("^(idea-[a-z0-9-]+-[a-z2-7]{6})@([1-9][0-9]*)$").find(ideaText)
            if (ideaMatch == null) problems += "The plan's idea '$ideaText' is not <idea id>@<version>."
            val status = PlanStatus.of(front["status"]?.toString())
            if (status == null) problems += "The plan's status '${front["status"]}' is not draft, approved, implemented, or abandoned."
            if (problems.isNotEmpty()) return null
            val sectionText = splitSections(body)
            val smoke = parseSmoke(body)
            if (smoke == null) {
                problems += "The plan has no smoke configuration (a `yaml smoke` block with a producer)."
                return null
            }
            val title = Regex("^# (.+)$", RegexOption.MULTILINE).find(body)?.groupValues?.get(1)?.trim() ?: id
            return Plan(
                id = id,
                idea = IdeaRef(ideaMatch!!.groupValues[1], ideaMatch.groupValues[2].toInt(), front["kb"]?.toString()?.trim()?.ifBlank { null }),
                status = status!!,
                createdAt = stamp(front["created_at"]).orEmpty(),
                approvedAt = stamp(front["approved_at"]),
                approvedBy = front["approved_by"]?.toString()?.takeIf { it != "null" },
                title = title,
                brief = sectionText["Brief"].orEmpty().trim(),
                approach = sectionText["Approach"].orEmpty().trim(),
                acceptanceCriteria = bullets(sectionText["Acceptance criteria"].orEmpty()),
                smoke = smoke,
                outOfScope = bullets(sectionText["Out of scope"].orEmpty())
            )
        }

        /** SnakeYAML turns an unquoted timestamp into a Date; read it back as the ISO instant a person wrote. */
        private fun stamp(v: Any?): String? = when (v) {
            null -> null
            is java.util.Date -> v.toInstant().toString()
            else -> v.toString().takeIf { it != "null" }
        }

        private fun splitSections(body: String): Map<String, String> {
            val found = sections.findAll(body).toList()
            return found.mapIndexed { i, m ->
                val end = if (i + 1 < found.size) found[i + 1].range.first else body.length
                m.groupValues[1].trim() to body.substring(m.range.last + 1, end)
            }.toMap()
        }

        private fun bullets(text: String): List<String> =
            text.lines().map { it.trim() }.filter { it.startsWith("- ") || it.startsWith("* ") }.map { it.substring(2).trim() }

        private fun parseSmoke(body: String): SmokeConfig? {
            val block = Regex("```yaml smoke\\r?\\n(.*?)```", RegexOption.DOT_MATCHES_ALL).find(body)?.groupValues?.get(1) ?: return null
            val map = runCatching { Yaml().load<Any?>(block) as? Map<*, *> }.getOrNull() ?: return null
            val producer = map["producer"]?.toString()?.trim().orEmpty()
            if (producer.isEmpty()) return null
            val params = (map["params"] as? Map<*, *>)?.entries?.associate { it.key.toString() to it.value.toString() }.orEmpty()
            return SmokeConfig(producer, map["target"]?.toString()?.trim()?.ifBlank { null }, params)
        }

        private fun yamlScalar(v: String): String =
            if (v.isNotEmpty() && v.matches(Regex("[A-Za-z0-9_./@:+-]+")) && v !in setOf("null", "true", "false", "yes", "no") && !v.matches(Regex("[0-9.+-]+")))
                v else "\"" + v.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

        fun dir(base: File) = File(base, ".acadus/plans")
        fun file(base: File, id: String) = File(dir(base), "$id.md")
    }
}
