package io.acadus.settings

import com.intellij.ui.SimpleListCellRenderer
import io.acadus.AcadusBundle
import javax.swing.ListCellRenderer

/** The names settings show for their choices; the enum constants are storage names, not labels. */
object SettingsLabels {

    fun aiBackend(backend: AiBackend?): String = when (backend) {
        AiBackend.CLAUDE_CLI -> AcadusBundle.message("settings.aiBackend.claudeCli")
        AiBackend.HTTP -> AcadusBundle.message("settings.aiBackend.http")
        AiBackend.JETBRAINS_AI -> AcadusBundle.message("settings.aiBackend.jetbrainsAi")
        AiBackend.NONE, null -> AcadusBundle.message("settings.aiBackend.none")
    }

    fun latexEngine(engine: LaTeXEngine?): String = when (engine) {
        LaTeXEngine.LATEXMK, null -> "latexmk"
        LaTeXEngine.PDFLATEX -> "pdfLaTeX"
        LaTeXEngine.XELATEX -> "XeLaTeX"
        LaTeXEngine.LUALATEX -> "LuaLaTeX"
    }

    fun pdfSync(mode: LatexPdfSync?): String = when (mode) {
        LatexPdfSync.OFF -> AcadusBundle.message("settings.latex.pdfSync.off")
        LatexPdfSync.NOTIFY, null -> AcadusBundle.message("settings.latex.pdfSync.notify")
        LatexPdfSync.AUTO -> AcadusBundle.message("settings.latex.pdfSync.auto")
    }

    fun findClaims(mode: RulesFindClaims?): String = when (mode) {
        RulesFindClaims.ON_REQUEST, null -> AcadusBundle.message("settings.rules.findClaims.onRequest")
        RulesFindClaims.AUTOMATIC -> AcadusBundle.message("settings.rules.findClaims.automatic")
    }

    fun onBroken(mode: RulesOnBroken?): String = when (mode) {
        RulesOnBroken.FLAG, null -> AcadusBundle.message("settings.rules.onBroken.flag")
        RulesOnBroken.SUGGEST -> AcadusBundle.message("settings.rules.onBroken.suggest")
    }

    fun <T> renderer(label: (T?) -> String): ListCellRenderer<T?> = SimpleListCellRenderer.create("") { label(it) }
}
