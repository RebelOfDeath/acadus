package io.acadus.ui.tikz

import com.intellij.codeInsight.daemon.LineMarkerInfo
import com.intellij.codeInsight.daemon.LineMarkerProviderDescriptor
import com.intellij.icons.AllIcons
import com.intellij.openapi.editor.markup.GutterIconRenderer
import com.intellij.openapi.util.TextRange
import com.intellij.psi.PsiElement
import io.acadus.engine.tikz.TikzTex

/**
 * A gutter icon at each `\begin{tikzpicture}` of a `.tex` or `.tikz` file that opens the diagram editor. It
 * works on the file's text, so it needs no LaTeX plugin: with TeXiFy the element at the `\begin` is its
 * command token, in a plain-text file it is the one leaf of the file.
 */
class TikzLineMarkerProvider : LineMarkerProviderDescriptor() {

    override fun getName(): String = "TikZ diagram editor"

    override fun getIcon() = AllIcons.Actions.Edit

    override fun getLineMarkerInfo(element: PsiElement): LineMarkerInfo<*>? = null

    override fun collectSlowLineMarkers(elements: MutableList<out PsiElement>, result: MutableCollection<in LineMarkerInfo<*>>) {
        val file = elements.firstOrNull()?.containingFile ?: return
        val virtualFile = file.viewProvider.virtualFile
        if (!virtualFile.isInLocalFileSystem && !virtualFile.fileSystem.protocol.startsWith("temp")) return
        if (virtualFile.extension?.lowercase() !in setOf("tex", "tikz") || !TikzPage.isBundled) return
        val text = file.viewProvider.contents.toString()
        if (!text.contains("tikzpicture") && !text.contains("tikzlayer")) return
        val wanted = elements.toHashSet()
        for (picture in TikzTex.findPictures(text)) {
            val leaf = file.findElementAt(picture.from) ?: continue
            if (leaf !in wanted) continue
            val range = TextRange(picture.from, picture.from + 1)
            val index = picture.index
            result.add(
                LineMarkerInfo(
                    leaf,
                    range,
                    AllIcons.Actions.Edit,
                    { "Edit TikZ diagram" },
                    { _, element -> TikzOpener.open(element.project, virtualFile, index) },
                    GutterIconRenderer.Alignment.LEFT,
                    { "Edit TikZ diagram" },
                ),
            )
        }
    }
}
