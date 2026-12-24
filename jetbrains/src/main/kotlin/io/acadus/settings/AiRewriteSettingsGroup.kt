package io.acadus.settings

import com.intellij.openapi.ui.ComboBox
import com.intellij.ui.dsl.builder.Panel
import com.intellij.ui.dsl.builder.bindItem
import com.intellij.ui.dsl.builder.bindSelected
import com.intellij.ui.dsl.builder.bindText
import com.intellij.ui.dsl.builder.toNullableProperty
import com.intellij.ui.layout.ComboBoxPredicate
import javax.swing.JPasswordField
import kotlin.reflect.KMutableProperty0

/**
 * AI Rewrite settings, shared by [AcadusConfigurable] and the first-run setup wizard so both
 * surfaces show only the fields relevant to the selected backend instead of every field at once.
 */
fun Panel.acadusAiRewriteGroup(
    aiBackend: KMutableProperty0<AiBackend>,
    httpEndpoint: KMutableProperty0<String>,
    httpModel: KMutableProperty0<String>,
    apiKeyField: JPasswordField,
    claudeCliExecutablePath: KMutableProperty0<String>,
    claudeCliModel: KMutableProperty0<String>,
    onTestConnection: (() -> Unit)? = null,
    onValidateClaudeCli: ((String) -> Unit)? = null,
    /** False when the page shows the Claude CLI path elsewhere (the Agents group, with its Check button). */
    showClaudeCliPath: Boolean = true,
    /** Null on a page that does not offer the per-paragraph rewrite. */
    rewriteOnRegenerate: KMutableProperty0<Boolean>? = null
) {
    group("AI Rewrite") {
        lateinit var backendCombo: ComboBox<AiBackend>
        row("Backend") {
            backendCombo = comboBox(listOf(AiBackend.CLAUDE_CLI, AiBackend.HTTP, AiBackend.NONE), SettingsLabels.renderer(SettingsLabels::aiBackend))
                .bindItem(aiBackend.toNullableProperty())
                .comment(
                    "Claude Code CLI uses the claude program already on this machine. The HTTP endpoint is any " +
                        "OpenAI-compatible service. None writes the new values and leaves the wording to you."
                )
                .component
        }

        val isHttp = ComboBoxPredicate(backendCombo) { it == AiBackend.HTTP }
        val isClaudeCli = ComboBoxPredicate(backendCombo) { it == AiBackend.CLAUDE_CLI }

        row("Endpoint") {
            textField().bindText(httpEndpoint)
                .comment("Base URL, e.g. https://openrouter.ai/api/v1 or https://api.openai.com/v1")
        }.visibleIf(isHttp)
        row("Model") {
            textField().bindText(httpModel)
                .comment("Model id, e.g. openai/gpt-4o-mini or gpt-4o")
        }.visibleIf(isHttp)
        row("API Key") {
            cell(apiKeyField).comment("Stored in the system keychain.")
        }.visibleIf(isHttp)
        if (onTestConnection != null) {
            row("") {
                button("Test connection") { onTestConnection() }
                comment("Sends a minimal request to verify the base URL, model, and key.")
            }.visibleIf(isHttp)
        }
        if (showClaudeCliPath) row("Claude CLI path") {
            textField().bindText(claudeCliExecutablePath)
                .comment("Path to the claude binary. \"claude\" relies on it being on PATH.")
        }.visibleIf(isClaudeCli)
        if (showClaudeCliPath && onValidateClaudeCli != null) {
            row("") {
                button("Validate") { onValidateClaudeCli(claudeCliExecutablePath.get()) }
                comment("Checks the CLI is installed and runs a real headless prompt to confirm it's logged in and working.")
            }.visibleIf(isClaudeCli)
        }
        row("Claude CLI model") {
            textField().bindText(claudeCliModel)
                .comment("Model alias or id. Defaults to claude-sonnet-5.")
        }.visibleIf(isClaudeCli)
        if (rewriteOnRegenerate != null) row {
            checkBox("Rewrite paragraphs after every regeneration")
                .bindSelected(rewriteOnRegenerate)
                .comment(
                    "A model rereads each paragraph that uses a changed value, one call per paragraph. " +
                        "Text rules find the claims that need a new wording without a model."
                )
        }
    }
}
