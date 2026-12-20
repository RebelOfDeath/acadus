package com.jetbrains.acadus.settings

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
        comboBox(LaTeXEngine.entries).bindItem(latexEngine.toNullableProperty())
        button("Validate") { onValidate(latexEngine.get()) }
        button("Download / Install") { onInstall() }
    }
    row {
        comment("Validate checks that the selected engine is on PATH. Install opens the official download page for this platform if nothing is found.")
    }
}
