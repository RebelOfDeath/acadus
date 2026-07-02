package com.jetbrains.acadus.ui

import com.intellij.codeInsight.hints.*
import com.intellij.openapi.components.service
import com.intellij.openapi.editor.Editor
import com.intellij.psi.PsiElement
import com.intellij.psi.PsiFile
import com.jetbrains.acadus.engine.FingerprintService
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.model.ArtifactKind
import javax.swing.JComponent
import javax.swing.JPanel

/**
 * Inlay hints for LaTeX value bindings.
 *
 * Shows the current bound value inline after \acadusvalue{id} macros, e.g.:
 *   \acadusvalue{acc}  ← acc = 0.9234
 *
 * Registered for the Latex language (requires TeXiFy IDEA).
 */
@Suppress("UnstableApiUsage")
class LaTeXValueInlayHintsProvider : InlayHintsProvider<NoSettings> {

    override val key = SettingsKey<NoSettings>("acadus.latex-value-binding")
    override val name = "Acadus: LaTeX value binding source"
    override val previewText = "The accuracy was \\acadusvalue{acc} on the test set."
    override fun createSettings() = NoSettings()
    override fun createConfigurable(settings: NoSettings): ImmediateConfigurable = object : ImmediateConfigurable {
        override fun createComponent(listener: ChangeListener): JComponent = JPanel()
    }
    override fun isLanguageSupported(language: com.intellij.lang.Language): Boolean =
        language.id == "Latex"

    override fun getCollectorFor(
        file: PsiFile,
        editor: Editor,
        settings: NoSettings,
        sink: InlayHintsSink
    ): InlayHintsCollector {
        return object : FactoryInlayHintsCollector(editor) {
            private val VALUE_MACRO = Regex("""\\acadusvalue\s*\{([A-Za-z0-9_]+)\}""")

            override fun collect(element: PsiElement, editor: Editor, sink: InlayHintsSink): Boolean {
                if (element.firstChild != null) return true
                val text = element.text

                for (match in VALUE_MACRO.findAll(text)) {
                    val artifactId = match.groupValues[1]
                    val project = element.project
                    val graphService = project.service<ProvenanceGraphService>()
                    val producer = graphService.producerForArtifact(artifactId) ?: continue
                    val artifact = producer.artifacts.firstOrNull { it.id == artifactId } ?: continue
                    if (artifact.kind != ArtifactKind.VALUE) continue

                    val currentValue = runCatching {
                        FingerprintService(project).extractFormattedValue(artifact)
                    }.getOrNull() ?: continue

                    val hint = factory.roundWithBackground(
                        factory.text("= $currentValue")
                    )
                    val offset = element.textOffset + match.range.last + 1
                    sink.addInlineElement(offset, false, hint, false)
                }
                return true
            }
        }
    }
}
