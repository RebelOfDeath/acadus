package io.acadus.ui.comments

import com.intellij.icons.AllIcons
import com.intellij.openapi.Disposable
import com.intellij.openapi.components.service
import com.intellij.openapi.editor.EditorFactory
import com.intellij.openapi.editor.event.DocumentEvent
import com.intellij.openapi.editor.event.DocumentListener
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.text.StringUtil
import com.intellij.ui.ColoredListCellRenderer
import com.intellij.ui.DoubleClickListener
import com.intellij.ui.SimpleTextAttributes
import com.intellij.ui.components.JBLabel
import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.util.Alarm
import com.intellij.util.ui.JBUI
import io.acadus.AcadusBundle
import io.acadus.engine.AcadusEvents
import io.acadus.engine.comments.CommentList
import io.acadus.engine.comments.CommentService
import io.acadus.engine.comments.LocatedThread
import java.awt.BorderLayout
import java.awt.event.KeyAdapter
import java.awt.event.KeyEvent
import java.awt.event.MouseEvent
import javax.swing.DefaultListModel
import javax.swing.JList
import javax.swing.JPanel

/** The Comments tab: every thread of the project, also the resolved ones and those whose text is gone. */
class CommentsPanel(private val project: Project, parent: Disposable) : JPanel(BorderLayout()) {

    private val model = DefaultListModel<LocatedThread>()
    private val list = JBList(model)

    /** Comment files that do not count, which the person should know about. */
    private val unread = JBLabel().apply {
        isVisible = false
        border = JBUI.Borders.empty(4, 8)
        icon = AllIcons.General.Warning
    }
    private val alarm = Alarm(Alarm.ThreadToUse.POOLED_THREAD, parent)

    init {
        list.emptyText.text = AcadusBundle.message("comments.none")
        list.cellRenderer = object : ColoredListCellRenderer<LocatedThread>() {
            override fun customizeCellRenderer(
                list: JList<out LocatedThread>, value: LocatedThread, index: Int, selected: Boolean, hasFocus: Boolean
            ) {
                val (main, details) = describe(value)
                append(main)
                append("  $details", SimpleTextAttributes.GRAYED_ATTRIBUTES)
                toolTipText = value.thread.anchor.quote.take(300)
                    .let { StringUtil.escapeXmlEntities(it) }
            }
        }
        object : DoubleClickListener() {
            override fun onDoubleClick(event: MouseEvent): Boolean = openSelected()
        }.installOn(list)
        list.addKeyListener(object : KeyAdapter() {
            override fun keyPressed(e: KeyEvent) {
                if (e.keyCode == KeyEvent.VK_ENTER) openSelected()
            }
        })
        add(unread, BorderLayout.NORTH)
        add(JBScrollPane(list), BorderLayout.CENTER)
        project.messageBus.connect(parent).subscribe(AcadusEvents.TOPIC, object : AcadusEvents {
            override fun commentsChanged() = reload()
        })
        // Lines and changed texts follow the manuscripts as they are typed in.
        EditorFactory.getInstance().eventMulticaster.addDocumentListener(object : DocumentListener {
            override fun documentChanged(event: DocumentEvent) {
                val file = FileDocumentManager.getInstance().getFile(event.document) ?: return
                if (CommentService.COMMENTABLE.containsMatchIn(file.name)) reload()
            }
        }, parent)
        reload()
    }

    fun reload() {
        alarm.cancelAllRequests()
        alarm.addRequest({
            if (project.isDisposed) return@addRequest
            val found = runCatching { project.service<CommentService>().list() }.getOrNull() ?: return@addRequest
            com.intellij.openapi.application.ApplicationManager.getApplication()
                .invokeLater({ show(found) }, { project.isDisposed })
        }, 300)
    }

    internal fun show(found: CommentList) {
        val threads = found.threads
        unread.isVisible = found.problems.isNotEmpty()
        unread.text = AcadusBundle.message("comments.unread", found.problems.size)
        unread.toolTipText = found.problems.take(20).joinToString("<br>", "<html>", "</html>") {
            StringUtil.escapeXmlEntities("${it.file} ${it.reason}")
        }
        val selected = list.selectedValue?.thread?.id
        model.clear()
        threads.forEach(model::addElement)
        list.selectedIndex = threads.indexOfFirst { it.thread.id == selected }
    }

    private fun openSelected(): Boolean {
        val located = list.selectedValue ?: return false
        located.place?.let { CommentLinkOpener.openFile(project, located.thread.anchor.file, it.line) }
        CommentThreadDialog(project, located.thread.id).show()
        return true
    }

    companion object {
        /** The first line of the thread, and where it is. */
        internal fun describe(located: LocatedThread): Pair<String, String> {
            val thread = located.thread
            val first = thread.messages.firstOrNull { !it.deleted }
            val main = first?.text?.lineSequence()?.first().orEmpty()
            val place = located.place?.let { "line ${it.line}" + if (it.current != null) ", text changed" else "" }
                ?: "text removed"
            val state = if (thread.resolved) ", resolved" else ""
            val who = first?.let { CommentHtml.author(it.author) + ", " }.orEmpty()
            return main to "$who${thread.anchor.file}, $place$state"
        }
    }
}
