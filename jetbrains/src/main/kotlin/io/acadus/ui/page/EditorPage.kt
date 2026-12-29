package io.acadus.ui.page

import io.acadus.ui.tikz.TikzTheme

/**
 * One page of the VS Code extension shown in an editor tab, served from the plugin's resources on a private origin: no
 * port is opened, and nothing but these files is answered. The build copies them from
 * `vscode/packages/extension/media/webview`.
 *
 * @param origin on `.invalid`, which never resolves, so a request that missed the handler goes nowhere
 * @param resources the folder of the page in the plugin's resources
 * @param required files without which the page cannot start
 * @param extraPolicy directives of the Content Security Policy that only this page needs
 */
open class EditorPage(
    val origin: String,
    private val resources: String,
    private val required: List<String>,
    private val extraPolicy: List<String> = emptyList(),
) {
    val indexUrl = "$origin/index.html"

    /** Whether this build of the plugin has the page. A development build without Node.js does not. */
    val isBundled: Boolean by lazy { required.all { EditorPage::class.java.getResource("$resources/$it") != null } }

    /** Whether [url] is on the page's own origin. */
    fun isOwn(url: String?): Boolean = url != null && url.startsWith("$origin/")

    /** The path of a request inside the page's files, or null when the URL asks for anything else. */
    fun resourcePath(url: String): String? {
        if (!isOwn(url)) return null
        val path = url.removePrefix("$origin/").substringBefore('?').substringBefore('#')
        val segments = path.split('/')
        if (segments.any { !SEGMENT.matches(it) }) return null
        if (segments.last().substringAfterLast('.', "") !in TYPES) return null
        return path
    }

    fun mimeType(path: String): String = TYPES[path.substringAfterLast('.')] ?: "application/octet-stream"

    fun read(path: String): ByteArray? = EditorPage::class.java.getResourceAsStream("$resources/$path")?.use { it.readBytes() }

    /**
     * The Content Security Policy, the same as the VS Code page: no `unsafe-eval` and no inline script or style
     * without the nonce. `'wasm-unsafe-eval'` is for the text shaper of the diagram engine and the decoders of pdf.js.
     */
    fun csp(nonce: String): String = (
        listOf(
            "default-src 'none'",
            "script-src 'nonce-$nonce' 'wasm-unsafe-eval'",
            "style-src 'self' 'nonce-$nonce'",
            "img-src 'self' data: blob:",
            "font-src 'self' data:",
            "connect-src 'self' data: blob:",
        ) + extraPolicy
        ).joinToString("; ")

    private fun escape(s: String): String =
        s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")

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

    private companion object {
        val SEGMENT = Regex("[A-Za-z0-9][A-Za-z0-9._-]*")

        val TYPES = mapOf(
            "js" to "text/javascript",
            "mjs" to "text/javascript",
            "css" to "text/css",
            "ttf" to "font/ttf",
            "txt" to "text/plain",
            "md" to "text/plain",
            "wasm" to "application/wasm",
        )

        /**
         * Tells the IDE whether a field that takes typing has the focus, so that Undo, Select All and the clipboard
         * shortcuts act in the field and not on the document. The rule is that of the page's `isTextField`.
         */
        val FOCUS_REPORT = """(() => {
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
    }
}
