package com.jetbrains.acadus.ui

import com.intellij.codeInsight.hints.*
import com.intellij.openapi.components.service
import com.intellij.openapi.editor.Editor
import com.intellij.psi.PsiElement
import com.intellij.psi.PsiFile
import com.jetbrains.acadus.engine.FingerprintService
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.PropagationService
import com.jetbrains.acadus.model.ArtifactKind
import javax.swing.JComponent
import javax.swing.JPanel

/**
 * Q1: Inlay hints on Acadus value anchor comments.
 *
 * Shows the source artifact path and current raw value (unformatted) immediately
 * after the open anchor comment: `<!--acadus:value id=acc-->  ← acc: results/metrics.json = 0.924`
 */
@Suppress("UnstableApiUsage")
class ValueBindingInlayHintsProvider : InlayHintsProvider<NoSettings> {

    override val key = SettingsKey<NoSettings>("acadus.value-binding")
    override val name = "Acadus: value binding source"
    override val previewText = "The model achieved <!--acadus:value id=acc-->92%<!--/acadus:value--> accuracy."
    override fun createSettings() = NoSettings()
    override fun createConfigurable(settings: NoSettings): ImmediateConfigurable = object : ImmediateConfigurable {
        override fun createComponent(listener: ChangeListener): JComponent = JPanel()
    }
    override fun isLanguageSupported(language: com.intellij.lang.Language) =
        language.id == "Markdown" || language.id == "QMD"

    override fun getCollectorFor(
        file: PsiFile,
        editor: Editor,
        settings: NoSettings,
        sink: InlayHintsSink
    ): InlayHintsCollector {
        return object : FactoryInlayHintsCollector(editor) {
            private val ANCHOR_OPEN = Regex("""<!--\s*acadus:value\s+id=([A-Za-z0-9_]+)\s*-->""")

            override fun collect(element: PsiElement, editor: Editor, sink: InlayHintsSink): Boolean {
                if (element.firstChild != null) return true
                val text = element.text
                val matches = ANCHOR_OPEN.findAll(text)

                for (match in matches) {
                    val artifactId = match.groupValues[1]
                    val project = element.project
                    val graphService = project.service<ProvenanceGraphService>()
                    val producer = graphService.producerForArtifact(artifactId) ?: continue
                    val artifact = producer.artifacts.firstOrNull { it.id == artifactId } ?: continue
                    if (artifact.kind != ArtifactKind.VALUE) continue

                    val rawValue = runCatching {
                        FingerprintService(project).extractFormattedValue(artifact)
                    }.getOrNull() ?: continue

                    val hint = factory.roundWithBackground(
                        factory.text("← $artifactId: ${artifact.path} = $rawValue")
                    )
                    val offset = element.textOffset + match.range.last + 1
                    sink.addInlineElement(offset, false, hint, false)
                }
                return true
            }
        }
    }
}
