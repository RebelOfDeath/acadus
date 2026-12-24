package io.acadus.agents

import java.util.Properties

/**
 * A prompt that ships with the plugin, identified by [id] and [version]. Released versions never
 * change, so a job record naming `rewrite.system` version 1 says exactly what the model was told.
 */
data class PromptTemplate(val id: String, val version: Int, val text: String) {

    val ref: PromptRef get() = PromptRef(id, version)

    /**
     * [text] with each `{{name}}` replaced by the value of [variables] under that name. Values are
     * inserted as they are and never searched for further placeholders. A placeholder without a
     * value is an error, so a prompt cannot go out with a hole in it.
     */
    fun render(variables: Map<String, String> = emptyMap()): String =
        PLACEHOLDER.replace(text) { match ->
            val name = match.groupValues[1]
            variables[name] ?: throw IllegalArgumentException("Prompt template $id v$version needs a value for {{$name}}")
        }

    private companion object {
        val PLACEHOLDER = Regex("\\{\\{([A-Za-z][A-Za-z0-9_]*)}}")
    }
}

/** Loads [PromptTemplate]s from `prompts/` in the plugin's resources. */
object PromptTemplates {

    const val REWRITE_SYSTEM = "rewrite.system"
    const val TEMPLATE_MIGRATION_RECONCILE = "template-migration.reconcile"
    const val TEXT_CHECK_SYSTEM = "text-check.system"
    const val TEXT_WORDING_SYSTEM = "text-wording.system"

    private val current: Properties by lazy {
        Properties().also { props ->
            PromptTemplates::class.java.getResourceAsStream("/prompts/index.properties")?.use { props.load(it) }
        }
    }

    /** The ids that have a current version. */
    fun ids(): Set<String> = current.stringPropertyNames()

    /** The template [id] at [version], or at its current version when [version] is null. */
    fun load(id: String, version: Int? = null): PromptTemplate {
        val resolved = version
            ?: current.getProperty(id)?.trim()?.toIntOrNull()
            ?: throw IllegalStateException("No prompt template named $id")
        val text = PromptTemplates::class.java.getResourceAsStream("/prompts/$id/v$resolved.txt")
            ?.use { it.readBytes().toString(Charsets.UTF_8) }
            ?: throw IllegalStateException("Prompt template $id has no version $resolved")
        return PromptTemplate(id, resolved, text)
    }
}
