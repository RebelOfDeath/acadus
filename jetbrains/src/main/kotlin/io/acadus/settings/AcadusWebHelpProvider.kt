package io.acadus.settings

import com.intellij.openapi.help.WebHelpProvider

/**
 * DOC3: Maps Acadus help topic IDs to pages of the documentation site, which
 * .github/workflows/docs.yml builds from docs/ and publishes on GitHub Pages.
 *
 * Help IDs use the prefix "io.acadus." and map to the site's pages, one per docs/ file.
 */
class AcadusWebHelpProvider : WebHelpProvider() {

    companion object {
        const val BASE_URL = "https://crispy-umbrella-o85wk21.pages.github.io"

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
        fun urlFor(topic: String): String = "$BASE_URL/" + (TOPIC_TO_PAGE[topic] ?: "index.html")

        // Topic ids are stable API for getHelpId() callers; the pages they open were consolidated
        // into the current docs/ set, so several old topics share a page.
        private val TOPIC_TO_PAGE = mapOf(
            "io.acadus.home" to "index.html",
            "io.acadus.overview" to "concepts.html",
            "io.acadus.installation" to "getting-started.html",
            "io.acadus.quickstart" to "getting-started.html",
            "io.acadus.concepts" to "concepts.html",
            "io.acadus.declaring-artifacts" to "artifacts.html",
            "io.acadus.manifest-reference" to "manifest.html",
            "io.acadus.binding-manuscript" to "manuscript.html",
            "io.acadus.latex-guide" to "manuscript.html",
            "io.acadus.ai-configuration" to "ai-rewrites.html",
            "io.acadus.external-runs" to "artifacts.html",
            "io.acadus.citations" to "references.html",
            "io.acadus.settings-reference" to "settings.html",
            "io.acadus.troubleshooting" to "troubleshooting.html",
            "io.acadus.faq" to "troubleshooting.html",
            "io.acadus.overleaf-sync" to "overleaf.html",
            "io.acadus.zotero-integration" to "references.html",
            "io.acadus.knowledge-base" to "knowledge-base.html",
            "io.acadus.agents" to "agents.html",
            "io.acadus.ideation" to "ideation.html",
            "io.acadus.experiments" to "experiments.html",
            "io.acadus.templates" to "templates.html"
        )
    }

    override fun getHelpPageUrl(helpTopicId: String): String = urlFor(helpTopicId)
}
