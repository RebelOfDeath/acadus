package com.jetbrains.acadus.settings

import com.intellij.openapi.help.WebHelpProvider

/**
 * DOC3: Maps Acadus help topic IDs to pages in docs/, rendered on GitHub.
 *
 * Help IDs use the prefix "com.jetbrains.acadus." and map to Markdown files under docs/.
 */
class AcadusWebHelpProvider : WebHelpProvider() {

    companion object {
        private const val BASE_URL = "https://github.com/JetBrains-Research/acadus/blob/main/docs"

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
        "com.jetbrains.acadus.overview" to "concepts.md",
        "com.jetbrains.acadus.installation" to "getting-started.md",
        "com.jetbrains.acadus.quickstart" to "getting-started.md",
        "com.jetbrains.acadus.concepts" to "concepts.md",
        "com.jetbrains.acadus.declaring-artifacts" to "artifacts.md",
        "com.jetbrains.acadus.manifest-reference" to "manifest.md",
        "com.jetbrains.acadus.binding-manuscript" to "manuscript.md",
        "com.jetbrains.acadus.latex-guide" to "manuscript.md",
        "com.jetbrains.acadus.ai-configuration" to "ai-rewrites.md",
        "com.jetbrains.acadus.external-runs" to "artifacts.md",
        "com.jetbrains.acadus.citations" to "references.md",
        "com.jetbrains.acadus.settings-reference" to "settings.md",
        "com.jetbrains.acadus.troubleshooting" to "troubleshooting.md",
        "com.jetbrains.acadus.faq" to "troubleshooting.md",
        "com.jetbrains.acadus.overleaf-sync" to "overleaf.md",
        "com.jetbrains.acadus.zotero-integration" to "references.md",
        "com.jetbrains.acadus.knowledge-base" to "knowledge-base.md",
        "com.jetbrains.acadus.agents" to "agents.md",
        "com.jetbrains.acadus.templates" to "templates.md"
    )

    override fun getHelpPageUrl(helpTopicId: String): String? {
        val path = topicToPath[helpTopicId] ?: return null
        return "$BASE_URL/$path"
    }
}
