package io.acadus.ui.tikz

import com.intellij.openapi.fileEditor.FileEditor
import com.intellij.openapi.fileEditor.FileEditorPolicy
import com.intellij.openapi.fileEditor.FileEditorProvider
import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.Messages
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.vfs.VirtualFile
import io.acadus.ui.AcadusNotifications
import io.acadus.ui.page.IdePageUi
import io.acadus.ui.page.PageFileEditor
import io.acadus.ui.page.PageVirtualFile
import java.awt.event.KeyEvent
import java.nio.file.Path

/** The editor-tab "file" of the diagram of one source file. */
class TikzDiagramVirtualFile(source: VirtualFile, @Volatile var figureIndex: Int) : PageVirtualFile(source, "diagram")

class TikzDiagramEditorProvider : FileEditorProvider, DumbAware {
    override fun accept(project: Project, file: VirtualFile): Boolean = file is TikzDiagramVirtualFile
    override fun createEditor(project: Project, file: VirtualFile): FileEditor = TikzDiagramEditor(project, file as TikzDiagramVirtualFile)
    override fun getEditorTypeId(): String = "acadus-tikz-diagram"
    override fun getPolicy(): FileEditorPolicy = FileEditorPolicy.HIDE_DEFAULT_EDITOR
}

/** The diagram editor in an editor tab: the page in JCEF, and [TikzSession] as its host. */
class TikzDiagramEditor(project: Project, tab: TikzDiagramVirtualFile) : PageFileEditor(tab, TikzPage, CANVAS_KEYS) {

    val session = TikzSession(
        project, tab.source, document, tab.figureIndex, TikzProjectService.getInstance(project).services, IdeUi(project), view::send,
    )

    init {
        Disposer.register(this, session)
        view.start(session::receive)
    }

    private inner class IdeUi(project: Project) : IdePageUi(project, this@TikzDiagramEditor, view), TikzHostUi {
        override val pickTitle = "Add to Diagram"

        override fun confirm(title: String, message: String, confirmLabel: String): Boolean = onEdt {
            Messages.showOkCancelDialog(project, message, title, confirmLabel, Messages.getCancelButton(), Messages.getQuestionIcon()) == Messages.OK
        }

        override fun chooseExportTarget(folder: Path, name: String, extension: String): Path? =
            chooseTarget("Export Diagram", folder, name, extension)

        override fun error(message: String) = AcadusNotifications.tikzError(project, message)
    }

    override fun getName(): String = "Diagram"

    private companion object {
        /** `key` of the page's handler, and the key codes that type it. */
        val CANVAS_KEYS = listOf(
            "a" to listOf(KeyEvent.VK_A),
            "d" to listOf(KeyEvent.VK_D),
            "g" to listOf(KeyEvent.VK_G),
            "0" to listOf(KeyEvent.VK_0, KeyEvent.VK_NUMPAD0),
            "1" to listOf(KeyEvent.VK_1, KeyEvent.VK_NUMPAD1),
            "=" to listOf(KeyEvent.VK_EQUALS, KeyEvent.VK_PLUS, KeyEvent.VK_ADD),
            "-" to listOf(KeyEvent.VK_MINUS, KeyEvent.VK_SUBTRACT),
            "]" to listOf(KeyEvent.VK_CLOSE_BRACKET),
            "[" to listOf(KeyEvent.VK_OPEN_BRACKET),
        )
    }
}
