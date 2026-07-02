package com.jetbrains.acadus.settings

import com.intellij.openapi.help.WebHelpProvider

/**
 * DOC3: Maps Acadus help topic IDs to pages on the published documentation site.
 *
 * Help IDs use the prefix "com.jetbrains.acadus." and map to topic anchors on the
 * GitHub Pages site built from Writerside/topics/.
 */
class AcadusWebHelpProvider : WebHelpProvider() {

    companion object {
        private const val BASE_URL = "https://jetbrains.github.io/acadus"

        // Stable help topic IDs — used by getHelpId() / getHelpTopic() in dialogs and settings
        const val TOPIC_DECLARE_ARTIFACT = "com.jetbrains.acadus.declaring-artifacts"
        const val TOPIC_INITIALIZE = "com.jetbrains.acadus.quickstart"
        const val TOPIC_REGISTER_PRODUCER = "com.jetbrains.acadus.declaring-artifacts"
        const val TOPIC_EXPLAIN_FRESHNESS = "com.jetbrains.acadus.troubleshooting"
        const val TOPIC_REWRITE_APPROVAL = "com.jetbrains.acadus.binding-manuscript"
        const val TOPIC_SETTINGS = "com.jetbrains.acadus.settings-reference"
    }

    private val topicToPath = mapOf(
        "com.jetbrains.acadus.overview" to "overview.html",
        "com.jetbrains.acadus.installation" to "installation.html",
        "com.jetbrains.acadus.quickstart" to "quickstart.html",
        "com.jetbrains.acadus.concepts" to "concepts.html",
        "com.jetbrains.acadus.declaring-artifacts" to "declaring-artifacts.html",
        "com.jetbrains.acadus.manifest-reference" to "manifest-reference.html",
        "com.jetbrains.acadus.binding-manuscript" to "binding-manuscript.html",
        "com.jetbrains.acadus.latex-guide" to "latex-guide.html",
        "com.jetbrains.acadus.ai-configuration" to "ai-configuration.html",
        "com.jetbrains.acadus.external-runs" to "external-runs.html",
        "com.jetbrains.acadus.citations" to "citations.html",
        "com.jetbrains.acadus.settings-reference" to "settings-reference.html",
        "com.jetbrains.acadus.troubleshooting" to "troubleshooting.html",
        "com.jetbrains.acadus.faq" to "faq.html"
    )

    override fun getHelpPageUrl(helpTopicId: String): String? {
        val path = topicToPath[helpTopicId] ?: return null
        return "$BASE_URL/$path"
    }
}
