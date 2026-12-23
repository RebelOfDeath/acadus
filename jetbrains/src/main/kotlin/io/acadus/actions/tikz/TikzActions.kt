package io.acadus.actions.tikz

import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.DumbAwareAction
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.InputValidator
import com.intellij.openapi.ui.Messages
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VirtualFile
import io.acadus.engine.tikz.TikzTex
import io.acadus.ui.AcadusNotifications
import io.acadus.ui.tikz.TikzNewDiagram
import io.acadus.ui.tikz.TikzOpener
import io.acadus.ui.tikz.TikzProjectService
import io.acadus.ui.tikz.TikzSession
import java.nio.file.Path

private fun isSource(file: VirtualFile?): Boolean =
    file != null && !file.isDirectory && file.isInLocalFileSystem && file.extension?.lowercase() in setOf("tex", "tikz")

/** `Edit TikZ Diagram`: the picture at the caret, else the next one, of the `.tex` or `.tikz` file at hand. */
class EditTikzDiagramAction : DumbAwareAction() {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabledAndVisible = e.project != null && isSource(e.getData(CommonDataKeys.VIRTUAL_FILE))
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val file = e.getData(CommonDataKeys.VIRTUAL_FILE)?.takeIf(::isSource) ?: return
        val document = FileDocumentManager.getInstance().getDocument(file) ?: return
        val pictures = TikzTex.findPictures(document.text)
        if (pictures.isEmpty()) {
            AcadusNotifications.tikzError(project, "${file.name} has no tikzpicture. Use New TikZ Diagram to make one.")
            return
        }
        val editor = e.getData(CommonDataKeys.EDITOR)?.takeIf { it.document === document }
        TikzOpener.open(project, file, TikzTex.pictureAt(pictures, editor?.caretModel?.offset ?: 0))
    }
}

/** `New TikZ Diagram`: a `.tikz` file in the figures folder, input at the caret of the open `.tex` file. */
class NewTikzDiagramAction : DumbAwareAction() {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabledAndVisible = e.project?.basePath != null
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val unavailable = TikzOpener.unavailable()
        if (unavailable != null) {
            AcadusNotifications.tikzError(project, unavailable)
            return
        }
        val editor = e.getData(CommonDataKeys.EDITOR)
        val file = editor?.let { FileDocumentManager.getInstance().getFile(it.document) }
        val source = editor?.takeIf { file != null && file.isInLocalFileSystem && file.extension?.lowercase() == "tex" }
        val services = TikzProjectService.getInstance(project).services
        val anchor = if (source != null) Path.of(file!!.path) else services.workspace.root.resolve("main.tex")
        val text = source?.document?.text

        object : Task.Backgroundable(project, "Reading the preamble", true) {
            override fun run(indicator: ProgressIndicator) {
                val plan = TikzNewDiagram.plan(services, anchor, text)
                ApplicationManager.getApplication().invokeLater({ ask(project, plan, source) }, project.disposed)
            }
        }.queue()
    }

    private fun ask(project: Project, plan: TikzNewDiagram.Plan, source: Editor?) {
        val services = TikzProjectService.getInstance(project).services
        val folder = services.workspace.root.toAbsolutePath().relativize(plan.folder.toAbsolutePath()).toString()
        val name = Messages.showInputDialog(
            project, "File name, created in ${folder.ifEmpty { "." }}", "New TikZ Diagram", null, "", object : InputValidator {
                override fun checkInput(inputString: String?) = inputString != null && TikzNewDiagram.stem(inputString) != null
                override fun canClose(inputString: String?) = checkInput(inputString)
            },
        ) ?: return
        val stem = TikzNewDiagram.stem(name) ?: return
        val created = TikzNewDiagram.create(services, plan, stem)
        if (created == null) {
            AcadusNotifications.tikzError(project, "$stem.tikz already exists.")
            return
        }
        val diagram = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(created) ?: return
        if (source != null && !source.isDisposed && source.document.isWritable) {
            TikzNewDiagram.insertInput(project, source, plan, created)
            offerTikz(project, plan)
        }
        TikzOpener.open(project, diagram, 0)
    }

    /** The paper needs `tikz` to compile what it inputs. */
    private fun offerTikz(project: Project, plan: TikzNewDiagram.Plan) {
        if (!TikzNewDiagram.needsTikz(plan)) return
        val root = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(plan.context.rootFile!!) ?: return
        val add = Messages.showOkCancelDialog(
            project, "${root.name} does not load TikZ. Add \\usepackage{tikz}?", "Load TikZ",
            "Add", Messages.getCancelButton(), Messages.getQuestionIcon(),
        ) == Messages.OK
        if (add) TikzSession.insertInPreamble(project, root, "\\usepackage{tikz}", "Load TikZ")
    }
}
