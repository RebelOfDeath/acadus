package io.acadus.ui.slides

import io.acadus.engine.slides.SlideTemplateService
import java.nio.file.Path

/** What `New Presentation` does, apart from the dialogs. */
object NewPresentation {

    private val NAME = Regex("[A-Za-z0-9][A-Za-z0-9 _-]{0,63}")

    fun stem(name: String): String? = name.trim().replace(Regex("""\.tex$""", RegexOption.IGNORE_CASE), "").trim().takeIf { NAME.matches(it) }

    /** Writes `<stem>.tex` in [folder]. [title] is plain text. Reads and writes files: not on the EDT. */
    fun create(services: SlideServices, template: String, folder: Path, stem: String, title: String): SlideTemplateService.Written =
        services.templates.create(template, folder.resolve("$stem.tex"), title.ifEmpty { null }?.let(::latex))

    /** Plain text as LaTeX. */
    fun latex(text: String): String = buildString {
        for (c in text) append(
            when (c) {
                '\\' -> "\\textbackslash{}"
                '~' -> "\\textasciitilde{}"
                '^' -> "\\textasciicircum{}"
                in "{}$&#_%" -> "\\$c"
                else -> c
            },
        )
    }
}
