package io.acadus.ui.tikz

import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.project.Project
import io.acadus.engine.tikz.TikzContext
import io.acadus.engine.tikz.TikzIo
import io.acadus.engine.tikz.TikzTex
import java.nio.file.Files
import java.nio.file.Path

/** What `New TikZ Diagram` does, apart from the dialogs. */
object TikzNewDiagram {

    private const val EMPTY = "\\begin{tikzpicture}\n\\end{tikzpicture}\n"
    val NAME = Regex("[A-Za-z0-9][A-Za-z0-9_-]{0,63}")

    fun stem(name: String): String? =
        name.trim().replace(Regex("""\.tikz$""", RegexOption.IGNORE_CASE), "").takeIf { NAME.matches(it) }

    /** Where the new file goes and what the paper needs for it. Reads files: not on the EDT. */
    class Plan(val folder: Path, val context: TikzContext)

    fun plan(services: TikzServices, anchor: Path, source: String?): Plan =
        Plan(services.graphics.figuresFolder(anchor, source), services.contexts.contextFor(anchor, source))

    /** Creates the `.tikz` file. Null when it exists or its place is outside the project. */
    fun create(services: TikzServices, plan: Plan, stem: String): Path? {
        val file = plan.folder.resolve("$stem.tikz")
        if (!services.workspace.inProject(file)) return null
        Files.createDirectories(plan.folder)
        return if (TikzIo.createExclusive(file, EMPTY.toByteArray())) file else null
    }

    /** Puts `\input` of the new file at the caret of the `.tex` editor. EDT. */
    fun insertInput(project: Project, editor: Editor, plan: Plan, created: Path) {
        val written = plan.context.rootDir.relativize(created).toString().replace('\\', '/')
        WriteCommandAction.writeCommandAction(project).withName("Insert TikZ diagram").run<RuntimeException> {
            val selection = editor.selectionModel
            val from = if (selection.hasSelection()) selection.selectionStart else editor.caretModel.offset
            val to = if (selection.hasSelection()) selection.selectionEnd else from
            val text = "\\input{$written}"
            editor.document.replaceString(from, to, text)
            editor.caretModel.moveToOffset(from + text.length)
            selection.removeSelection()
        }
    }

    /** Whether the paper needs `tikz` added to compile what it inputs. */
    fun needsTikz(plan: Plan): Boolean = plan.context.rootFile != null && !TikzTex.loadsTikz(plan.context.inlined)
}
