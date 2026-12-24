package io.acadus.ui.comments

import com.intellij.icons.AllIcons
import com.intellij.openapi.Disposable
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.editor.Document
import com.intellij.openapi.editor.EditorFactory
import com.intellij.openapi.editor.event.DocumentEvent
import com.intellij.openapi.editor.event.DocumentListener
import com.intellij.openapi.editor.event.EditorFactoryEvent
import com.intellij.openapi.editor.event.EditorFactoryListener
import com.intellij.openapi.editor.impl.DocumentMarkupModel
import com.intellij.openapi.editor.markup.GutterIconRenderer
import com.intellij.openapi.editor.markup.HighlighterLayer
import com.intellij.openapi.editor.markup.HighlighterTargetArea
import com.intellij.openapi.editor.markup.RangeHighlighter
import com.intellij.openapi.editor.markup.TextAttributes
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.vfs.VirtualFileManager
import com.intellij.openapi.vfs.newvfs.BulkFileListener
import com.intellij.openapi.vfs.newvfs.events.VFileEvent
import com.intellij.ui.JBColor
import com.intellij.util.Alarm
import io.acadus.AcadusBundle
import io.acadus.engine.AcadusEvents
import io.acadus.engine.comments.CommentFormat
import io.acadus.engine.comments.CommentService
import io.acadus.engine.comments.LocatedThread
import java.awt.Color
import java.awt.Font
import javax.swing.Icon

/**
 * The marks of comment threads in the editor: the text is highlighted and has an icon in the gutter, which opens
 * the thread. A thread whose text is gone has no mark, since no place would be right; the Comments tab lists it.
 */
@Service(Service.Level.PROJECT)
class CommentMarkers(private val project: Project) : Disposable {

    private val alarm = Alarm(Alarm.ThreadToUse.POOLED_THREAD, this)
    private val marks = HashMap<Document, MutableList<RangeHighlighter>>()
    private var started = false

    /** Follow the editors and the comment files. Safe to call twice. */
    @Synchronized
    fun start() {
        if (started) return
        started = true
        val connection = project.messageBus.connect(this)
        connection.subscribe(AcadusEvents.TOPIC, object : AcadusEvents {
            override fun commentsChanged() = schedule()
        })
        // Comments and manuscripts also change from outside: an agent, a pull, a checkout.
        connection.subscribe(VirtualFileManager.VFS_CHANGES, object : BulkFileListener {
            override fun after(events: List<VFileEvent>) {
                val base = project.basePath ?: return
                val ours = events.any {
                    it.path.startsWith("$base/") &&
                        (it.path.contains("/${CommentFormat.DIR}") || CommentService.COMMENTABLE.containsMatchIn(it.path))
                }
                if (ours) schedule()
            }
        })
        val factory = EditorFactory.getInstance()
        factory.addEditorFactoryListener(object : EditorFactoryListener {
            override fun editorCreated(event: EditorFactoryEvent) {
                if (event.editor.project == project && file(event.editor.document) != null) schedule()
            }
        }, this)
        factory.eventMulticaster.addDocumentListener(object : DocumentListener {
            override fun documentChanged(event: DocumentEvent) {
                if (file(event.document) != null) schedule()
            }
        }, this)
        schedule()
    }

    private fun file(document: Document): VirtualFile? =
        FileDocumentManager.getInstance().getFile(document)?.takeIf { CommentService.COMMENTABLE.containsMatchIn(it.name) }

    private fun schedule() {
        if (project.isDisposed || alarm.isDisposed) return
        alarm.cancelAllRequests()
        alarm.addRequest({ refresh() }, DELAY_MS)
    }

    private fun refresh() {
        if (project.isDisposed) return
        val threads = runCatching { project.service<CommentService>().list().threads }.getOrNull() ?: return
        ApplicationManager.getApplication().invokeLater({ draw(threads) }, project.disposed)
    }

    /** Replace all marks by those of [threads], in the manuscripts that are open. On the UI thread. */
    internal fun draw(threads: List<LocatedThread>) {
        clear()
        val base = project.basePath ?: return
        val open = EditorFactory.getInstance().allEditors.filter { it.project == project }.map { it.document }.toSet()
        for (document in open) {
            val path = file(document)?.path?.takeIf { it.startsWith("$base/") }?.removePrefix("$base/") ?: continue
            for (located in threads) {
                val place = located.place ?: continue
                if (located.thread.anchor.file != path || place.end > document.textLength) continue
                val resolved = located.thread.resolved
                val markup = DocumentMarkupModel.forDocument(document, project, true)
                val mark = markup.addRangeHighlighter(
                    place.start, place.end, HighlighterLayer.ADDITIONAL_SYNTAX,
                    if (resolved) null else HIGHLIGHT, HighlighterTargetArea.EXACT_RANGE
                )
                mark.gutterIconRenderer = CommentGutterIcon(project, located)
                marks.getOrPut(document) { mutableListOf() }.add(mark)
            }
        }
    }

    private fun clear() {
        for ((document, highlighters) in marks) {
            val markup = DocumentMarkupModel.forDocument(document, project, false) ?: continue
            highlighters.filter { it.isValid }.forEach(markup::removeHighlighter)
        }
        marks.clear()
    }

    override fun dispose() {
        if (!project.isDisposed) clear()
    }

    private companion object {
        const val DELAY_MS = 300
        val HIGHLIGHT = TextAttributes(null, JBColor(Color(0xFFF1B8), Color(0x4D4426)), null, null, Font.PLAIN)
    }
}

internal class CommentGutterIcon(private val project: Project, private val located: LocatedThread) : GutterIconRenderer() {

    override fun getIcon(): Icon = if (located.thread.resolved) AllIcons.General.InspectionsOK else AllIcons.General.Balloon

    override fun getTooltipText(): String {
        val messages = located.thread.messages.filter { !it.deleted }
        val first = messages.firstOrNull() ?: return AcadusBundle.message("comments.thread.title")
        val text = "${CommentHtml.author(first.author)}: ${first.text.take(200)}"
        val counted = if (messages.size > 1) "$text (${messages.size} messages)" else text
        val tooltip = if (located.place?.current != null) "Text changed. $counted" else counted
        return com.intellij.openapi.util.text.StringUtil.escapeXmlEntities(tooltip)
    }

    override fun getClickAction(): AnAction = object : AnAction() {
        override fun actionPerformed(e: AnActionEvent) = CommentThreadDialog(project, located.thread.id).show()
    }

    override fun isNavigateAction(): Boolean = true

    override fun equals(other: Any?): Boolean =
        other is CommentGutterIcon && other.located.thread.id == located.thread.id &&
            other.located.thread.updatedAt == located.thread.updatedAt &&
            other.located.place?.current == located.place?.current

    override fun hashCode(): Int = located.thread.id.hashCode()
}
