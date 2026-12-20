package com.jetbrains.acadus.settings

import com.intellij.openapi.help.WebHelpProvider

/**
 * DOC3: Maps Acadus help topic IDs to pages of the documentation site, which
 * .github/workflows/docs.yml builds from docs/ and publishes on GitHub Pages.
 *
 * Help IDs use the prefix "com.jetbrains.acadus." and map to the site's pages, one per docs/ file.
 */
class AcadusWebHelpProvider : WebHelpProvider() {

    companion object {
        const val BASE_URL = "https://crispy-umbrella-o85wk21.pages.github.io"

        // Stable help topic IDs, used by getHelpId() / getHelpTopic() in dialogs and settings
        const val TOPIC_DECLARE_ARTIFACT = "com.jetbrains.acadus.declaring-artifacts"
        const val TOPIC_INITIALIZE = "com.jetbrains.acadus.quickstart"
        const val TOPIC_REGISTER_PRODUCER = "com.jetbrains.acadus.declaring-artifacts"
        const val TOPIC_EXPLAIN_FRESHNESS = "com.jetbrains.acadus.troubleshooting"
        const val TOPIC_REWRITE_APPROVAL = "com.jetbrains.acadus.binding-manuscript"
        const val TOPIC_SETTINGS = "com.jetbrains.acadus.settings-reference"
        const val TOPIC_OVERLEAF_SYNC = "com.jetbrains.acadus.overleaf-sync"
        const val TOPIC_ZOTERO = "com.jetbrains.acadus.zotero-integration"
        const val TOPIC_KNOWLEDGE_BASE = "com.jetbrains.acadus.knowledge-base"
        const val TOPIC_HOME = "com.jetbrains.acadus.home"
        const val TOPIC_CONCEPTS = "com.jetbrains.acadus.concepts"
        const val TOPIC_ARTIFACTS = "com.jetbrains.acadus.declaring-artifacts"
        const val TOPIC_MANUSCRIPT = "com.jetbrains.acadus.binding-manuscript"
        const val TOPIC_TEMPLATES = "com.jetbrains.acadus.templates"
        const val TOPIC_EXPERIMENTS = "com.jetbrains.acadus.experiments"
        const val TOPIC_AGENTS = "com.jetbrains.acadus.agents"
        const val TOPIC_IDEATION = "com.jetbrains.acadus.ideation"
        const val TOPIC_REFERENCES = "com.jetbrains.acadus.citations"
        const val TOPIC_TROUBLESHOOTING = "com.jetbrains.acadus.troubleshooting"

        /** The documentation page for [topic], or the docs home for an unknown one. */
        fun urlFor(topic: String): String = "$BASE_URL/" + (TOPIC_TO_PAGE[topic] ?: "index.html")

        // Topic ids are stable API for getHelpId() callers; the pages they open were consolidated
        // into the current docs/ set, so several old topics share a page.
        private val TOPIC_TO_PAGE = mapOf(
            "com.jetbrains.acadus.home" to "index.html",
            "com.jetbrains.acadus.overview" to "concepts.html",
            "com.jetbrains.acadus.installation" to "getting-started.html",
            "com.jetbrains.acadus.quickstart" to "getting-started.html",
            "com.jetbrains.acadus.concepts" to "concepts.html",
            "com.jetbrains.acadus.declaring-artifacts" to "artifacts.html",
            "com.jetbrains.acadus.manifest-reference" to "manifest.html",
            "com.jetbrains.acadus.binding-manuscript" to "manuscript.html",
            "com.jetbrains.acadus.latex-guide" to "manuscript.html",
            "com.jetbrains.acadus.ai-configuration" to "ai-rewrites.html",
            "com.jetbrains.acadus.external-runs" to "artifacts.html",
            "com.jetbrains.acadus.citations" to "references.html",
            "com.jetbrains.acadus.settings-reference" to "settings.html",
            "com.jetbrains.acadus.troubleshooting" to "troubleshooting.html",
            "com.jetbrains.acadus.faq" to "troubleshooting.html",
            "com.jetbrains.acadus.overleaf-sync" to "overleaf.html",
            "com.jetbrains.acadus.zotero-integration" to "references.html",
            "com.jetbrains.acadus.knowledge-base" to "knowledge-base.html",
            "com.jetbrains.acadus.agents" to "agents.html",
            "com.jetbrains.acadus.ideation" to "ideation.html",
            "com.jetbrains.acadus.experiments" to "experiments.html",
            "com.jetbrains.acadus.templates" to "templates.html"
        )
    }

    override fun getHelpPageUrl(helpTopicId: String): String = urlFor(helpTopicId)
}
