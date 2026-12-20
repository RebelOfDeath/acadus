package io.acadus.ui

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.ui.dsl.builder.panel
import com.intellij.util.ui.JBUI
import io.acadus.settings.AcadusWebHelpProvider
import javax.swing.Action
import javax.swing.JComponent

/**
 * "About Acadus": what the plugin does, where its documentation is, and where to send bug
 * reports, requests, or contributions.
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
                    "An open-source project by Roham Koohestani, released under the Apache License 2.0.",
                    maxLineLength = 60
                ).applyToComponent { foreground = JBUI.CurrentTheme.ContextHelp.FOREGROUND }
            }
            row("Issues and requests:") {
                browserLink("github.com/RebelOfDeath/acadus/issues", "https://github.com/RebelOfDeath/acadus/issues")
            }
            row("Contributing:") {
                browserLink("github.com/RebelOfDeath/acadus", "https://github.com/RebelOfDeath/acadus")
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
