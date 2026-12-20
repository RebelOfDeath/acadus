package com.jetbrains.acadus.ui

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.ui.dsl.builder.*
import com.jetbrains.acadus.engine.PaperTemplate
import javax.swing.JComponent

/** Picks the target template for a migration; [PaperTemplate.PLAIN] is offered too (e.g. dropping a venue's formatting). */
class TemplateMigrationDialog(
    project: Project,
    private val currentTemplate: PaperTemplate
) : DialogWrapper(project, true) {

    var targetTemplate: PaperTemplate = PaperTemplate.entries.firstOrNull { it != currentTemplate } ?: PaperTemplate.PLAIN

    init {
        title = "Acadus: Change Paper Template"
        setOKButtonText("Preview Migration…")
        init()
    }

    override fun createCenterPanel(): JComponent = panel {
        row("Current template") { label(currentTemplate.displayName) }
        row("Migrate to") {
            comboBox(PaperTemplate.entries.filter { it != currentTemplate })
                .bindItem(::targetTemplate.toNullableProperty())
        }
        row {
            comment(
                "Claude Code will reconcile main.tex against the new template's conventions in a " +
                    "throwaway copy first — nothing in your project changes until you review and " +
                    "approve the diff on the next screen."
            )
        }
    }
}
