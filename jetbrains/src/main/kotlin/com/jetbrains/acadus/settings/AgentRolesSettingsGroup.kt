package com.jetbrains.acadus.settings

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.ui.ComboBox
import com.intellij.ui.JBColor
import com.intellij.ui.SimpleListCellRenderer
import com.intellij.ui.components.JBLabel
import com.intellij.ui.components.JBTextField
import com.intellij.ui.dsl.builder.Panel
import com.intellij.ui.dsl.builder.bindItem
import com.intellij.ui.dsl.builder.bindText
import com.intellij.ui.dsl.builder.columns
import com.intellij.util.ui.UIUtil
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.agents.AgentEngines
import com.jetbrains.acadus.agents.AgentRole
import com.jetbrains.acadus.agents.EngineStatus
import com.jetbrains.acadus.agents.claudecli.ClaudeCliEngine
import com.jetbrains.acadus.agents.codexcli.CodexCliEngine
import com.jetbrains.acadus.agents.openai.OpenAiCompatibleEngine
import kotlin.reflect.KMutableProperty0

/**
 * The Agents settings section: the default engine, the engines with their program paths and a Check
 * button each, and one row per role (see [AgentRole]) with the engine and the model that role uses.
 *
 * Engines are picked from the installed ones ([AgentEngines.ids]); a saved engine that is no longer
 * installed stays in the list so it shows and can be replaced. The row values live in [roleEngines]
 * and [roleModels], keyed by role, so the configurable can load and save them with the rest of its
 * fields. Nothing here switches engine on its own: Check only reports.
 *
 * [checkEngine] runs off the EDT with the engine id and the program path as typed (null for an engine
 * that has no path field) and returns what the engine says.
 */
fun Panel.acadusAgentRolesGroup(
    getDefaultEngine: () -> String,
    setDefaultEngine: (String) -> Unit,
    roleEngines: MutableMap<String, String>,
    roleModels: MutableMap<String, String>,
    claudeCliExecutablePath: KMutableProperty0<String>,
    codexExecutablePath: KMutableProperty0<String>,
    checkEngine: (engineId: String, executable: String?) -> EngineStatus
) {
    group(AcadusBundle.message("agent.settings.group")) {
        val installed = AgentEngines.ids()
        val defaultLabel = AcadusBundle.message("agent.settings.useDefault")

        row(AcadusBundle.message("agent.settings.defaultEngine")) {
            val items = (installed + getDefaultEngine()).filter { it.isNotBlank() }.distinct()
            comboBox(items)
                .bindItem({ getDefaultEngine().ifBlank { null } }, { setDefaultEngine(it.orEmpty()) })
                .comment(AcadusBundle.message("agent.settings.defaultEngineComment"))
        }

        row {
            comment(AcadusBundle.message("agent.settings.enginesComment"))
        }
        for (engineId in installed) {
            val result = JBLabel()
            lateinit var path: JBTextField
            val hasPath = engineId == ClaudeCliEngine.ID || engineId == CodexCliEngine.ID
            row(engineId) {
                when (engineId) {
                    ClaudeCliEngine.ID -> path = textField().bindText(claudeCliExecutablePath).columns(22)
                        .comment(AcadusBundle.message("agent.settings.claudePathComment")).component
                    CodexCliEngine.ID -> path = textField().bindText(codexExecutablePath).columns(22)
                        .comment(AcadusBundle.message("agent.settings.codexPathComment")).component
                    OpenAiCompatibleEngine.ID -> comment(AcadusBundle.message("agent.settings.openaiComment"))
                    else -> Unit
                }
                button(AcadusBundle.message("agent.settings.check")) {
                    result.foreground = UIUtil.getLabelForeground()
                    result.text = AcadusBundle.message("agent.settings.checking")
                    val typed = if (hasPath) path.text.trim().ifBlank { null } else null
                    ApplicationManager.getApplication().executeOnPooledThread {
                        val status = runCatching { checkEngine(engineId, typed) }
                            .getOrElse { EngineStatus(available = false, reason = it.message ?: it.javaClass.simpleName) }
                        ApplicationManager.getApplication().invokeLater({
                            result.foreground = if (status.available) UIUtil.getLabelForeground() else JBColor.RED
                            result.text = status.detail
                        }, com.intellij.openapi.application.ModalityState.any())
                    }
                }
                cell(result)
            }
        }

        row {
            comment(AcadusBundle.message("agent.settings.rolesComment"))
        }
        for (role in AgentRole.ALL) {
            row(role) {
                val items: List<String?> = listOf<String?>(null) + (installed + roleEngines[role].orEmpty()).filter { it.isNotBlank() }.distinct()
                val combo: ComboBox<String?> = comboBox(
                    items,
                    SimpleListCellRenderer.create(defaultLabel) { it }
                )
                    .bindItem({ roleEngines[role]?.ifBlank { null } }, { roleEngines[role] = it.orEmpty() })
                    .comment("Engine")
                    .component
                combo.isSwingPopup = false
                textField()
                    .bindText({ roleModels[role].orEmpty() }, { roleModels[role] = it })
                    .columns(22)
                    .comment("Model")
            }
        }
    }
}
