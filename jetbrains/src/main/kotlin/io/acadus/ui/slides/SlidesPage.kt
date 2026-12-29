package io.acadus.ui.slides

import io.acadus.ui.page.EditorPage

/** The page of the slide editor (`vscode/packages/extension/media/webview/slides`). pdf.js starts its worker from a blob. */
object SlidesPage : EditorPage(
    "https://acadus-slides.invalid", "/slides-page", listOf("editor.js", "editor.css", "pdf.worker.js"), listOf("worker-src blob:"),
)
