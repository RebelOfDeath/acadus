package io.acadus.settings

import com.intellij.openapi.help.WebHelpProvider

/**
 * Maps Acadus help topic IDs to pages of the user guide at https://acadus.io/docs/.
 *
 * Help IDs use the prefix "io.acadus." and map to the guide's pages by slug.
 */
class AcadusWebHelpProvider : WebHelpProvider() {

    companion object {
        const val BASE_URL = "https://acadus.io/docs"

        // Stable help topic IDs, used by getHelpId() / getHelpTopic() in dialogs and settings
        const val TOPIC_DECLARE_ARTIFACT = "io.acadus.declaring-artifacts"
        const val TOPIC_INITIALIZE = "io.acadus.quickstart"
        const val TOPIC_REGISTER_PRODUCER = "io.acadus.declaring-artifacts"
        const val TOPIC_EXPLAIN_FRESHNESS = "io.acadus.troubleshooting"
        const val TOPIC_REWRITE_APPROVAL = "io.acadus.binding-manuscript"
        const val TOPIC_SETTINGS = "io.acadus.settings-reference"
        const val TOPIC_OVERLEAF_SYNC = "io.acadus.overleaf-sync"
        const val TOPIC_ZOTERO = "io.acadus.zotero-integration"
        const val TOPIC_KNOWLEDGE_BASE = "io.acadus.knowledge-base"
        const val TOPIC_HOME = "io.acadus.home"
        const val TOPIC_CONCEPTS = "io.acadus.concepts"
        const val TOPIC_ARTIFACTS = "io.acadus.declaring-artifacts"
        const val TOPIC_MANUSCRIPT = "io.acadus.binding-manuscript"
        const val TOPIC_TEMPLATES = "io.acadus.templates"
        const val TOPIC_EXPERIMENTS = "io.acadus.experiments"
        const val TOPIC_AGENTS = "io.acadus.agents"
        const val TOPIC_IDEATION = "io.acadus.ideation"
        const val TOPIC_REFERENCES = "io.acadus.citations"
        const val TOPIC_TROUBLESHOOTING = "io.acadus.troubleshooting"

        /** The documentation page for [topic], or the docs home for an unknown one. */
        fun urlFor(topic: String): String = "$BASE_URL/" + (TOPIC_TO_PAGE[topic] ?: "index") + ".html"

        // Topic ids are stable API for getHelpId() callers. Several topics share a guide page.
        private val TOPIC_TO_PAGE = mapOf(
            "io.acadus.home" to "index",
            "io.acadus.overview" to "concepts",
            "io.acadus.installation" to "install",
            "io.acadus.quickstart" to "quickstart",
            "io.acadus.concepts" to "concepts",
            "io.acadus.declaring-artifacts" to "manuscript",
            "io.acadus.manifest-reference" to "concepts",
            "io.acadus.binding-manuscript" to "manuscript",
            "io.acadus.latex-guide" to "manuscript",
            "io.acadus.ai-configuration" to "ai-agents",
            "io.acadus.external-runs" to "experiments",
            "io.acadus.citations" to "literature",
            "io.acadus.settings-reference" to "settings",
            "io.acadus.troubleshooting" to "troubleshooting",
            "io.acadus.faq" to "troubleshooting",
            "io.acadus.overleaf-sync" to "overleaf",
            "io.acadus.zotero-integration" to "literature",
            "io.acadus.knowledge-base" to "literature",
            "io.acadus.agents" to "ai-agents",
            "io.acadus.ideation" to "ideas",
            "io.acadus.experiments" to "experiments",
            "io.acadus.diagrams" to "diagrams",
            "io.acadus.slides" to "slides",
            "io.acadus.templates" to "quickstart"
        )
    }

    override fun getHelpPageUrl(helpTopicId: String): String = urlFor(helpTopicId)
}
