package com.jetbrains.acadus.ui

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.ui.dsl.builder.panel
import com.intellij.util.ui.JBUI
import com.jetbrains.acadus.settings.AcadusWebHelpProvider
import javax.swing.Action
import javax.swing.JComponent

/**
 * "About Acadus": what the plugin does, where its documentation is, and where to send bug
 * reports, requests, or contributions, since Acadus is an unofficial JetBrains Research side
 * project with no dedicated support team.
 */
class AboutAcadusDialog(project: Project) : DialogWrapper(project, false) {

    init {
        title = "About Acadus"
        init()
    }

    // One Close button; there is nothing to cancel.
    override fun createActions(): Array<Action> = arrayOf(okAction.apply { putValue(Action.NAME, "Close") })

    override fun createCenterPanel(): JComponent {
        val version = pluginVersion()
        return panel {
            row { label("Acadus $version").bold() }
            row {
                text(
                    "Keeps a manuscript in sync with the code and data that produced it: provenance, staleness, " +
                        "regeneration, and reviewable prose rewrites.", maxLineLength = 60
                )
            }
            row { browserLink("Documentation", AcadusWebHelpProvider.urlFor(AcadusWebHelpProvider.TOPIC_HOME)) }
            separator()
            row {
                text(
                    "An internal JetBrains Research project, maintained on the side. It is not an officially " +
                        "supported product, and there is no dedicated support team behind it.", maxLineLength = 60
                ).applyToComponent { foreground = JBUI.CurrentTheme.ContextHelp.FOREGROUND }
            }
            row("Issues and requests:") {
                browserLink("#acadus-plugin-support", "https://jetbrains.enterprise.slack.com/archives/C0BL62HUXB6")
            }
            row("Contributing:") {
                browserLink("github.com/JetBrains-Research/acadus", "https://github.com/JetBrains-Research/acadus")
            }
        }
    }

    private companion object {
        /** The version the build stamped into plugin.xml; the plugin lookups that return it are internal API. */
        fun pluginVersion(): String = runCatching {
            AboutAcadusDialog::class.java.getResourceAsStream("/META-INF/plugin.xml")?.use { stream ->
                Regex("<version>([^<]+)</version>").find(stream.readBytes().toString(Charsets.UTF_8))?.groupValues?.get(1)?.trim()
            }
        }.getOrNull().orEmpty()
    }
}
