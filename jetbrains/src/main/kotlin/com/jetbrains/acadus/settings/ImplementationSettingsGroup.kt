package com.jetbrains.acadus.settings

import com.intellij.ui.dsl.builder.Panel
import com.intellij.ui.dsl.builder.bindIntText
import com.intellij.ui.dsl.builder.bindSelected
import com.intellij.ui.dsl.builder.bindText
import com.intellij.ui.dsl.builder.columns
import kotlin.reflect.KMutableProperty0

/** The Implementation settings section: where worktrees go, the limits of an implement job, and which MCP servers the agent gets. */
fun Panel.acadusImplementationGroup(
    worktreeRoot: KMutableProperty0<String>,
    timeoutMinutes: KMutableProperty0<Int>,
    maxCostUsd: KMutableProperty0<String>,
    mcpIde: KMutableProperty0<Boolean>,
    mcpKb: KMutableProperty0<Boolean>,
    mcpExp: KMutableProperty0<Boolean>
) {
    group("Implementation") {
        row("Worktree folder") {
            textField().bindText(worktreeRoot).columns(32)
                .comment("Where each implement job gets its own git worktree, outside the project. Empty means <project parent>/.acadus-worktrees/<project>/.")
        }
        row("Time limit (minutes)") {
            intTextField(1..1440).bindIntText(timeoutMinutes)
        }
        row("Cost limit (USD)") {
            textField().bindText(maxCostUsd).columns(8)
                .comment("Passed to engines that can enforce a cost cap. Other engines are limited by the time limit.")
        }
        row {
            comment("MCP servers the implementing agent may use:")
        }
        row { checkBox("The IDE's Acadus tools (when the IDE's MCP server is running)").bindSelected(mcpIde) }
        row { checkBox("acadus-kb, read-only: reading the idea and its grounding").bindSelected(mcpKb) }
        row { checkBox("acadus-exp, to run the smoke configuration").bindSelected(mcpExp) }
    }
}
