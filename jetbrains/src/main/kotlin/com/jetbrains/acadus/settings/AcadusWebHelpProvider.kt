package com.jetbrains.acadus.settings

import com.intellij.openapi.help.WebHelpProvider

/**
 * DOC3: Maps Acadus help topic IDs to pages in the docs/ vault, rendered on GitHub.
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

    private val topicToPath = mapOf(
        "com.jetbrains.acadus.overview" to "overview.md",
        "com.jetbrains.acadus.installation" to "installation.md",
        "com.jetbrains.acadus.quickstart" to "quickstart.md",
        "com.jetbrains.acadus.concepts" to "concepts.md",
        "com.jetbrains.acadus.declaring-artifacts" to "declaring-artifacts.md",
        "com.jetbrains.acadus.manifest-reference" to "manifest-reference.md",
        "com.jetbrains.acadus.binding-manuscript" to "binding-manuscript.md",
        "com.jetbrains.acadus.latex-guide" to "latex-guide.md",
        "com.jetbrains.acadus.ai-configuration" to "ai-configuration.md",
        "com.jetbrains.acadus.external-runs" to "external-runs.md",
        "com.jetbrains.acadus.citations" to "citations.md",
        "com.jetbrains.acadus.settings-reference" to "settings-reference.md",
        "com.jetbrains.acadus.troubleshooting" to "troubleshooting.md",
        "com.jetbrains.acadus.faq" to "faq.md",
        "com.jetbrains.acadus.overleaf-sync" to "overleaf-sync.md",
        "com.jetbrains.acadus.zotero-integration" to "zotero-integration.md",
        "com.jetbrains.acadus.knowledge-base" to "knowledge-base.md"
    )

    override fun getHelpPageUrl(helpTopicId: String): String? {
        val path = topicToPath[helpTopicId] ?: return null
        return "$BASE_URL/$path"
    }
}
