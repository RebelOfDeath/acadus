package io.acadus.ui.comments

import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.openapi.ui.Messages
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextArea
import com.intellij.util.ui.HTMLEditorKitBuilder
import com.intellij.util.ui.JBUI
import io.acadus.AcadusBundle
import io.acadus.engine.AcadusEvents
import io.acadus.engine.comments.CommentService
import io.acadus.engine.comments.LocatedThread
import java.awt.BorderLayout
import java.awt.event.ActionEvent
import javax.swing.AbstractAction
import javax.swing.Action
import javax.swing.JComponent
import javax.swing.JEditorPane
import javax.swing.JPanel
import javax.swing.event.HyperlinkEvent

/**
 * One thread: its messages with their links, a box to reply, and Resolve or Reopen. It stays beside the editor
 * and follows the files, so a reply that arrives while it is open shows.
 */
class CommentThreadDialog(private val project: Project, private val id: String) :
    DialogWrapper(project, true, IdeModalityType.MODELESS) {

    private val view = JEditorPane().apply {
        editorKit = HTMLEditorKitBuilder.simple()
        isEditable = false
        border = JBUI.Borders.empty(4)
    }
    private val input = JBTextArea(4, 60).apply {
        lineWrap = true
        wrapStyleWord = true
        emptyText.text = AcadusBundle.message("comments.reply.hint")
    }
    private var located: LocatedThread? = null

    /** The message being edited, if the box holds its new text. */
    private var editing: String? = null

    private val send = object : AbstractAction(AcadusBundle.message("comments.reply")) {
        override fun actionPerformed(e: ActionEvent) = submit()
    }
    private val toggle = object : AbstractAction(AcadusBundle.message("comments.resolve")) {
        override fun actionPerformed(e: ActionEvent) {
            val resolved = located?.thread?.resolved ?: return
            val service = project.service<CommentService>()
            val text = input.text.trim()
            write(clear = true) {
                if (text.isNotEmpty() && editing == null) service.reply(id, text)
                if (resolved) service.reopen(id) else service.resolve(id)
            }
        }
    }

    init {
        title = AcadusBundle.message("comments.thread.title")
        setCancelButtonText(AcadusBundle.message("comments.close"))
        view.addHyperlinkListener { if (it.eventType == HyperlinkEvent.EventType.ACTIVATED) follow(it.description.orEmpty()) }
        project.messageBus.connect(disposable).subscribe(AcadusEvents.TOPIC, object : AcadusEvents {
            override fun commentsChanged() = reload()
        })
        send.isEnabled = false
        toggle.isEnabled = false
        init()
        reload()
    }

    override fun createCenterPanel(): JComponent = JPanel(BorderLayout(0, JBUI.scale(8))).apply {
        add(JBScrollPane(view).apply { preferredSize = JBUI.size(560, 320) }, BorderLayout.CENTER)
        add(JBScrollPane(input), BorderLayout.SOUTH)
    }

    override fun getPreferredFocusedComponent(): JComponent = input

    override fun createActions(): Array<Action> = arrayOf(send, toggle, cancelAction)

    private fun reload() {
        val service = project.service<CommentService>()
        commentTask(project, { service.thread(id) to service.author().name }) { (thread, me) ->
            if (!isDisposed) show(thread, me)
        }
    }

    private fun show(thread: LocatedThread, me: String) {
        located = thread
        view.text = CommentHtml.thread(thread, me)
        view.caretPosition = 0
        send.isEnabled = true
        toggle.isEnabled = true
        toggle.putValue(Action.NAME, AcadusBundle.message(if (thread.thread.resolved) "comments.reopen" else "comments.resolve"))
    }

    private fun follow(href: String) {
        val thread = located ?: return
        CommentHtml.link(thread, href)?.let { return CommentLinkOpener.open(project, it) }
        val (verb, index) = href.split(':', limit = 2).takeIf { it.size == 2 } ?: return
        val message = index.toIntOrNull()?.let { thread.thread.messages.getOrNull(it) } ?: return
        if (verb == "edit") {
            editing = message.id
            input.text = message.text
            send.putValue(Action.NAME, AcadusBundle.message("comments.save"))
            input.requestFocusInWindow()
        } else if (verb == "delete") {
            val answer = Messages.showOkCancelDialog(
                project, AcadusBundle.message("comments.delete.message"), AcadusBundle.message("comments.delete.title"),
                AcadusBundle.message("comments.delete"), Messages.getCancelButton(), Messages.getWarningIcon()
            )
            if (answer == Messages.OK) {
                val service = project.service<CommentService>()
                write(clear = false) { service.remove(id, message.id) }
            }
        }
    }

    private fun submit() {
        val text = input.text.trim()
        if (text.isEmpty()) return
        val service = project.service<CommentService>()
        val target = editing
        write(clear = true) { if (target == null) service.reply(id, text) else service.edit(id, target, text) }
    }

    /** The write raises `commentsChanged`, which draws the thread again. */
    private fun write(clear: Boolean, work: () -> Unit) {
        send.isEnabled = false
        commentTask(project, { runCatching(work) }) { result ->
            if (isDisposed) return@commentTask
            send.isEnabled = true
            result.fold({
                if (clear) {
                    input.text = ""
                    editing = null
                    send.putValue(Action.NAME, AcadusBundle.message("comments.reply"))
                }
            }) { Messages.showErrorDialog(project, it.message.orEmpty(), AcadusBundle.message("comments.title")) }
        }
    }
}
