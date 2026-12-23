package io.acadus.ui.tikz

/**
 * The page of the diagram editor, served from the plugin's resources on a private origin: no port is opened,
 * and nothing but these files is answered. The build copies them from the VS Code package
 * (`vscode/packages/extension/media/webview/tikz`).
 */
object TikzPage {

    /** `.invalid` never resolves, so a request that missed the handler goes nowhere. */
    const val ORIGIN = "https://acadus-tikz.invalid"
    const val INDEX_URL = "$ORIGIN/index.html"

    private const val RESOURCES = "/tikz-page"

    /** Whether this build of the plugin has the page. A development build without Node.js does not. */
    val isBundled: Boolean by lazy {
        listOf("editor.js", "editor.css", "engine/engine.mjs").all { TikzPage::class.java.getResource("$RESOURCES/$it") != null }
    }

    const val NOT_BUNDLED =
        "This build of Acadus was made without the diagram editor page. Build the plugin with Node.js installed " +
            "(./gradlew buildPlugin), or install a released version."

    private val SEGMENT = Regex("[A-Za-z0-9][A-Za-z0-9._-]*")

    private val TYPES = mapOf(
        "js" to "text/javascript",
        "mjs" to "text/javascript",
        "css" to "text/css",
        "ttf" to "font/ttf",
        "txt" to "text/plain",
        "md" to "text/plain",
    )

    /** Whether [url] is on the page's own origin. */
    fun isOwn(url: String?): Boolean = url != null && url.startsWith("$ORIGIN/")

    /** The path of a request inside the page's files, or null when the URL asks for anything else. */
    fun resourcePath(url: String): String? {
        if (!isOwn(url)) return null
        val path = url.removePrefix("$ORIGIN/").substringBefore('?').substringBefore('#')
        val segments = path.split('/')
        if (segments.any { !SEGMENT.matches(it) }) return null
        if (segments.last().substringAfterLast('.', "") !in TYPES) return null
        return path
    }

    fun mimeType(path: String): String = TYPES[path.substringAfterLast('.')] ?: "application/octet-stream"

    fun read(path: String): ByteArray? = TikzPage::class.java.getResourceAsStream("$RESOURCES/$path")?.use { it.readBytes() }

    /**
     * The Content Security Policy, the same as the VS Code page: no `unsafe-eval` and no inline script or style
     * without the nonce. `'wasm-unsafe-eval'` is for the text shaper of the engine.
     */
    fun csp(nonce: String): String = listOf(
        "default-src 'none'",
        "script-src 'nonce-$nonce' 'wasm-unsafe-eval'",
        "style-src 'self' 'nonce-$nonce'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        "connect-src 'self' data: blob:",
    ).joinToString("; ")

    private fun escape(s: String): String =
        s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")

    /**
     * Tells the IDE whether a field that takes typing has the focus, so that Undo, Select All and the clipboard
     * shortcuts act in the field and not on the document. The rule is that of the page's `isTextField`.
     */
    private val FOCUS_REPORT = """(() => {
  let typing = false;
  const report = () => {
    let field = document.activeElement;
    while (field && field.shadowRoot && field.shadowRoot.activeElement) field = field.shadowRoot.activeElement;
    const now = !!field && (field.isContentEditable || field.tagName === 'TEXTAREA' || field.tagName === 'SELECT' ||
      (field.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'range'].includes(field.type)));
    if (now === typing) return;
    typing = now;
    window.acadusHost.postMessage({ type: 'notify', name: 'textFocus', payload: { field: now } });
  };
  for (const type of ['focusin', 'focusout', 'keydown', 'keyup', 'pointerup']) window.addEventListener(type, () => setTimeout(report), true);
})();"""

    /**
     * The document. [post] is JavaScript that sends the string `message` to the IDE; [theme] is the current one,
     * so that the page never shows another first.
     */
    fun html(nonce: String, title: String, theme: TikzTheme.Theme, post: String): String = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp(nonce)}">
<title>${escape(title)}</title>
<link rel="stylesheet" href="editor.css" nonce="$nonce">
<style nonce="$nonce">${theme.stylesheet()}</style>
</head>
<body class="${theme.bodyClass}">
<div id="root"></div>
<script nonce="$nonce">window.acadusHost = { postMessage: (value) => { const message = JSON.stringify(value); $post } };
$FOCUS_REPORT</script>
<script type="module" nonce="$nonce" src="editor.js"></script>
</body>
</html>"""
}
