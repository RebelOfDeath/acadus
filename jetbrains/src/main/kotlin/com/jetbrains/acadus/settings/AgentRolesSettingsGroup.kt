package com.jetbrains.acadus.settings

import com.intellij.ui.dsl.builder.Panel
import com.intellij.ui.dsl.builder.bindText
import com.intellij.ui.dsl.builder.columns
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.agents.AgentEngines
import com.jetbrains.acadus.agents.AgentRole

/**
 * The Agents settings section: the default engine, and one row per role (see [AgentRole]) with the
 * engine and the model that role uses. The row values live in [roleEngines] and [roleModels], keyed
 * by role, so the configurable can load and save them with the rest of its fields.
 */
fun Panel.acadusAgentRolesGroup(
    getDefaultEngine: () -> String,
    setDefaultEngine: (String) -> Unit,
    roleEngines: MutableMap<String, String>,
    roleModels: MutableMap<String, String>
) {
    group(AcadusBundle.message("agent.settings.group")) {
        row(AcadusBundle.message("agent.settings.defaultEngine")) {
            textField()
                .bindText(getDefaultEngine, setDefaultEngine)
                .comment(AcadusBundle.message("agent.settings.defaultEngineComment", AgentEngines.ids().joinToString(", ")))
        }
        row {
            comment(AcadusBundle.message("agent.settings.rolesComment"))
        }
        for (role in AgentRole.ALL) {
            row(role) {
                textField()
                    .bindText({ roleEngines[role].orEmpty() }, { roleEngines[role] = it })
                    .columns(14)
                    .comment("Engine")
                textField()
                    .bindText({ roleModels[role].orEmpty() }, { roleModels[role] = it })
                    .columns(22)
                    .comment("Model")
            }
        }
    }
}
