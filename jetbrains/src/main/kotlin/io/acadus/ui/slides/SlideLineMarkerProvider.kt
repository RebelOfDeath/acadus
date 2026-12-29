package io.acadus.ui.slides

import com.intellij.codeInsight.daemon.LineMarkerInfo
import com.intellij.codeInsight.daemon.LineMarkerProviderDescriptor
import com.intellij.openapi.editor.markup.GutterIconRenderer
import com.intellij.openapi.util.TextRange
import com.intellij.psi.PsiElement
import io.acadus.AcadusBundle
import io.acadus.AcadusIcons
import io.acadus.engine.slides.SlideTex

/** A gutter icon at each `\begin{frame}` of a deck that opens its slide. It works on the text, as the one for TikZ does. */
class SlideLineMarkerProvider : LineMarkerProviderDescriptor() {

    override fun getName(): String = AcadusBundle.message("slides.marker.name")

    override fun getIcon() = AcadusIcons.Slides

    override fun getLineMarkerInfo(element: PsiElement): LineMarkerInfo<*>? = null

    override fun collectSlowLineMarkers(elements: MutableList<out PsiElement>, result: MutableCollection<in LineMarkerInfo<*>>) {
        val file = elements.firstOrNull()?.containingFile ?: return
        val virtualFile = file.viewProvider.virtualFile
        if (!virtualFile.isInLocalFileSystem && !virtualFile.fileSystem.protocol.startsWith("temp")) return
        if (virtualFile.extension?.lowercase() != "tex" || !SlidesPage.isBundled) return
        val text = file.viewProvider.contents.toString()
        if (!SlideTex.isDeck(text)) return
        val wanted = elements.toHashSet()
        val label = AcadusBundle.message("slides.edit")
        for (frame in SlideTex.slides(text)) {
            val leaf = file.findElementAt(frame)?.takeIf { it in wanted } ?: continue
            result.add(
                LineMarkerInfo(
                    leaf, TextRange(frame, frame + 1), icon, { label },
                    { _, element -> SlidesOpener.open(element.project, virtualFile, frame) },
                    GutterIconRenderer.Alignment.LEFT, { label },
                ),
            )
        }
    }
}
