package com.jetbrains.acadus.settings

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.ui.Messages
import com.intellij.ui.components.JBLabel
import com.intellij.ui.dsl.builder.Panel
import com.intellij.ui.dsl.builder.bindItem
import com.intellij.ui.dsl.builder.bindText
import com.intellij.ui.dsl.builder.columns
import com.intellij.ui.dsl.builder.toNullableProperty
import com.jetbrains.acadus.adapters.exp.AcadusExpCli
import com.jetbrains.acadus.adapters.exp.AcadusExpInstaller
import java.io.File
import javax.swing.JComponent

/**
 * The Runner settings section: which runner executes producers (this project's choice, with a
 * default for every project) and where acadus-exp is. [projectRunner] is `""` for "use the
 * default". [projectRoot] is null in the settings of new projects, which have no project fields.
 */
fun Panel.acadusRunnerGroup(
    projectRunner: kotlin.reflect.KMutableProperty0<String>?,
    defaultRunner: kotlin.reflect.KMutableProperty0<String>,
    executablePath: kotlin.reflect.KMutableProperty0<String>,
    projectRoot: File?,
    detected: JBLabel,
    onInstall: () -> Unit,
    parent: JComponent
) {
    group("Runner") {
        row {
            comment(
                "Producers run through acadus-exp by default, locally or on a remote target. The built-in runner " +
                    "runs Python scripts on this machine only. Nothing switches from one to the other on its own."
            )
        }
        if (projectRunner != null) {
            row("Runner for this project:") {
                comboBox(listOf("", RunnerKind.ACADUS_EXP, RunnerKind.BUILT_IN), com.intellij.ui.SimpleListCellRenderer.create("") {
                    if (it.isEmpty()) "Use the default (${defaultRunner.get()})" else it
                }).bindItem(projectRunner.toNullableProperty())
            }
        }
        row("Default runner:") {
            comboBox(RunnerKind.ALL).bindItem(defaultRunner.toNullableProperty())
                .comment("Used by every project that does not choose its own.")
        }
        row("acadus-exp executable:") {
            textField().bindText(executablePath).columns(36)
                .comment("Leave empty to look on PATH, in ~/.local/bin (where uv tool install puts it), and in the project's .venv/bin.")
        }
        row {
            cell(detected)
            link("Detect") { refreshDetected(detected, projectRoot, executablePath.get(), parent) }
            link("Install acadus-exp") { onInstall() }
        }
    }
    refreshDetected(detected, projectRoot, executablePath.get(), parent)
}

/** Writes what [AcadusExpCli.detect] finds into [label], off the EDT. */
fun refreshDetected(label: JBLabel, projectRoot: File?, configured: String, parent: JComponent) {
    label.text = "Looking for acadus-exp..."
    ApplicationManager.getApplication().executeOnPooledThread {
        val found = AcadusExpCli.detect(projectRoot, configured)
        val version = found.firstOrNull()?.let { AcadusExpCli.version(it.path) }
        val text = when {
            found.isEmpty() && configured.isNotBlank() -> "Not found: '$configured' is not an executable."
            found.isEmpty() -> "acadus-exp was not found."
            else -> "Found: " + found.joinToString("; ") { it.toString() } + (version?.let { " (version $it)" } ?: "")
        }
        ApplicationManager.getApplication().invokeLater({ label.text = text }, com.intellij.openapi.application.ModalityState.any())
    }
}

/** The Install action of the settings page: uv when it exists, else the command to run. */
fun installAcadusExpFromSettings(parent: JComponent, project: com.intellij.openapi.project.Project?) {
    val uv = AcadusExpInstaller.findUv()
    if (uv == null || project == null) {
        Messages.showInfoMessage(parent, "Run this in a terminal:\n\n${AcadusExpCli.INSTALL_COMMAND}", "Install acadus-exp")
        return
    }
    AcadusExpInstaller.installInBackground(project, uv)
}
