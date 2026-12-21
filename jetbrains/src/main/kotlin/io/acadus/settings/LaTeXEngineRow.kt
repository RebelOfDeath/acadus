package io.acadus.settings

import com.intellij.ui.dsl.builder.Panel
import com.intellij.ui.dsl.builder.bindItem
import com.intellij.ui.dsl.builder.toNullableProperty
import kotlin.reflect.KMutableProperty0

/**
 * LaTeX engine picker plus a Validate/Install pair, shared by [AcadusConfigurable] and the setup
 * wizard. Validate checks whether the selected engine is on PATH; Install opens the official
 * distribution download page for this OS since all four engines ship in one distribution and
 * installing one isn't something Acadus does silently in the background.
 */
fun Panel.acadusLatexEngineRow(
    latexEngine: KMutableProperty0<LaTeXEngine>,
    onValidate: (LaTeXEngine) -> Unit,
    onInstall: () -> Unit
) {
    row("Engine") {
        val engines = comboBox(LaTeXEngine.entries, SettingsLabels.renderer(SettingsLabels::latexEngine))
            .bindItem(latexEngine.toNullableProperty()).component
        // The engine shown in the box, which may not be applied yet.
        button("Check") { onValidate(engines.item ?: latexEngine.get()) }
        button("Get LaTeX\u2026") { onInstall() }
    }
    row {
        comment("Check looks for the selected engine on PATH. Get LaTeX opens the download page of a TeX distribution for this system.")
    }
}
