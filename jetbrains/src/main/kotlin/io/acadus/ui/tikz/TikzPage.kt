package io.acadus.ui.tikz

import io.acadus.ui.page.EditorPage

/** The page of the diagram editor (`vscode/packages/extension/media/webview/tikz`). */
object TikzPage : EditorPage("https://acadus-tikz.invalid", "/tikz-page", listOf("editor.js", "editor.css", "engine/engine.mjs")) {

    const val ORIGIN = "https://acadus-tikz.invalid"
    const val INDEX_URL = "$ORIGIN/index.html"

    const val NOT_BUNDLED =
        "This build of Acadus was made without the diagram editor page. Build the plugin with Node.js installed " +
            "(./gradlew buildPlugin), or install a released version."
}
