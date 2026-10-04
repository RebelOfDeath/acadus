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
        private const val BASE_URL = "https://crispy-umbrella-o85wk21.pages.github.io"

        // Stable help topic IDs — used by getHelpId() / getHelpTopic() in dialogs and settings
        const val TOPIC_DECLARE_ARTIFACT = "com.jetbrains.acadus.declaring-artifacts"
        const val TOPIC_INITIALIZE = "com.jetbrains.acadus.quickstart"
        const val TOPIC_REGISTER_PRODUCER = "com.jetbrains.acadus.declaring-artifacts"
        const val TOPIC_EXPLAIN_FRESHNESS = "com.jetbrains.acadus.troubleshooting"
        const val TOPIC_REWRITE_APPROVAL = "com.jetbrains.acadus.binding-manuscript"
        const val TOPIC_SETTINGS = "com.jetbrains.acadus.settings-reference"
        const val TOPIC_OVERLEAF_SYNC = "com.jetbrains.acadus.overleaf-sync"
        const val TOPIC_ZOTERO = "com.jetbrains.acadus.zotero-integration"
        const val TOPIC_KNOWLEDGE_BASE = "com.jetbrains.acadus.knowledge-base"
    }

    // Topic ids are stable API for getHelpId() callers; the pages they open were consolidated
    // into the current docs/ set, so several old topics share a page.
    private val topicToPath = mapOf(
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
        "com.jetbrains.acadus.templates" to "templates.html"
    )

    override fun getHelpPageUrl(helpTopicId: String): String? {
        val path = topicToPath[helpTopicId] ?: return null
        return "$BASE_URL/$path"
    }
}
