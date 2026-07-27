package com.jetbrains.acadus.ui

import com.intellij.ide.BrowserUtil
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.ui.components.JBScrollPane
import com.intellij.util.ui.JBUI
import java.awt.Dimension
import javax.swing.JComponent
import javax.swing.JEditorPane
import javax.swing.event.HyperlinkEvent

/**
 * "About Acadus" info dialog: what the plugin does, and where to send bug reports, feature
 * requests, or contributions. Reachable from the tool window toolbar and Tools > Acadus so anyone
 * using it can find this without already knowing Acadus is an unofficial JetBrains Research
 * side project with no dedicated support team.
 */
class AboutAcadusDialog(project: Project) : DialogWrapper(project, false) {

    init {
        title = "About Acadus"
        setOKButtonText("Close")
        init()
    }

    override fun createCenterPanel(): JComponent {
        val html = """
            <html><body style="width: 400px;">
            <p><b>Acadus</b> keeps a manuscript in sync with the code and data that produced it.
            It tracks provenance, detects staleness, regenerates artifacts, and proposes reviewable
            prose rewrites.</p>
            <p>This is an internal passion project for JetBrains Research, maintained on the side.
            It is not an officially supported product, and there is no dedicated support team
            behind it.</p>
            <p><b>Found an issue, or have a request?</b><br>
            Post it in
            <a href="https://jetbrains.enterprise.slack.com/archives/C0BL62HUXB6">#acadus-plugin-support</a>
            on JetBrains Slack.</p>
            <p><b>Want to contribute?</b><br>
            Everyone is welcome to open an issue or a pull request at
            <a href="https://github.com/JetBrains-Research/acadus">github.com/JetBrains-Research/acadus</a>.</p>
            </body></html>
        """.trimIndent()

        val pane = JEditorPane("text/html", html).apply {
            isEditable = false
            isOpaque = false
            addHyperlinkListener { e ->
                if (e.eventType == HyperlinkEvent.EventType.ACTIVATED) e.url?.let { BrowserUtil.browse(it) }
            }
        }
        return JBScrollPane(pane).apply {
            border = JBUI.Borders.empty()
            preferredSize = Dimension(440, 260)
        }
    }
}
