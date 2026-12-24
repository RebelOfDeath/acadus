package io.acadus.ui

import com.intellij.ide.BrowserUtil
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.openapi.util.text.StringUtil
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.ui.HyperlinkAdapter
import com.intellij.ui.components.JBScrollPane
import com.intellij.util.ui.HTMLEditorKitBuilder
import com.intellij.util.ui.JBUI
import io.acadus.adapters.kb.SubmissionReport
import java.io.File
import javax.swing.Action
import javax.swing.JComponent
import javax.swing.JEditorPane
import javax.swing.event.HyperlinkEvent

/** The report of a submission check, beside the editor. A place opens the file at its line; a rule opens its page. */
class SubmissionReportDialog(private val project: Project, private val report: SubmissionReport) : DialogWrapper(project, false, IdeModalityType.MODELESS) {

    init {
        title = "Check Before Submission: ${report.shortName}"
        setOKButtonText("Close")
        init()
    }

    override fun createActions(): Array<Action> = arrayOf(okAction)

    override fun getDimensionServiceKey() = "io.acadus.submissionReport"

    override fun createCenterPanel(): JComponent {
        val pane = JEditorPane()
        pane.editorKit = HTMLEditorKitBuilder.simple()
        pane.isEditable = false
        pane.text = html(report)
        pane.caretPosition = 0
        pane.addHyperlinkListener(object : HyperlinkAdapter() {
            override fun hyperlinkActivated(e: HyperlinkEvent) = follow(e.description)
        })
        return JBScrollPane(pane).also { it.preferredSize = JBUI.size(760, 560) }
    }

    private fun follow(link: String) {
        if (link.startsWith("https://") || link.startsWith("http://")) return BrowserUtil.browse(link)
        val finding = link.removePrefix("finding:").toIntOrNull()?.let { report.findings.getOrNull(it) } ?: return
        val path = finding.file ?: report.pdfPath ?: return
        val file = LocalFileSystem.getInstance().refreshAndFindFileByIoFile(File(report.project, path)) ?: return
        val line = finding.line?.let { it - 1 }
        if (line != null) OpenFileDescriptor(project, file, line, 0).navigate(true)
        else OpenFileDescriptor(project, file).navigate(true)
    }

    companion object {
        private val HEADINGS = mapOf(
            SubmissionReport.WRONG to "Wrong",
            SubmissionReport.LOOKS_WRONG to "Looks wrong",
            SubmissionReport.COULD_NOT_VERIFY to "Could not be verified"
        )

        /** The report as HTML. Everything that comes from the manuscript or its PDF is escaped. */
        fun html(report: SubmissionReport): String = buildString {
            fun e(text: String) = StringUtil.escapeXmlEntities(text)
            append("<html><body>")
            append("<h2>").append(e(report.venueName)).append("</h2>")
            append("<p>").append(e(report.summary())).append(" Rules read ").append(e(report.read)).append(".</p>")
            report.warnings.forEach { append("<p><b>").append(e(it)).append("</b></p>") }
            for ((label, heading) in HEADINGS) {
                val rows = report.findings.withIndex().filter { it.value.label == label }
                if (rows.isEmpty()) continue
                append("<h3>").append(heading).append("</h3>")
                for ((index, f) in rows) {
                    append("<p>")
                    val target = f.place.ifEmpty { null }
                    if (target != null) append("<a href=\"finding:").append(index).append("\">").append(e(target)).append("</a> ")
                    append(e(f.message))
                    f.evidence?.let { append("<br><code>").append(e(it)).append("</code>") }
                    append("<br><i>Rule:</i> ").append(e(f.ruleText))
                    append(" <a href=\"").append(e(f.ruleUrl)).append("\">source</a></p>")
                }
            }
            if (report.notes.isNotEmpty()) {
                append("<h3>Notes</h3><ul>")
                report.notes.forEach { append("<li>").append(e(it)).append("</li>") }
                append("</ul>")
            }
            append("<p><i>Not checked:</i> ").append(e(report.notChecked.joinToString("; "))).append("</p>")
            append("</body></html>")
        }
    }
}
