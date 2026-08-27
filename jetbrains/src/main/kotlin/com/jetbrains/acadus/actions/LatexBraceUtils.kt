package com.jetbrains.acadus.actions

/**
 * Scans backward from [start] for the nearest unmatched '{' at brace-depth 0, i.e. the
 * innermost group directly containing [start]. Returns its index, or null if [start] is
 * not inside any braces.
 */
internal fun findEnclosingOpenBrace(text: CharSequence, start: Int): Int? {
    var depth = 0
    var i = start
    while (i > 0) {
        i--
        when (text[i]) {
            '}' -> depth++
            '{' -> {
                if (depth == 0) return i
                depth--
            }
        }
    }
    return null
}

/** Scans forward from an opening brace at [openBraceIndex] for its balanced closing '}'. */
internal fun findMatchingBrace(text: CharSequence, openBraceIndex: Int): Int? {
    var depth = 1
    var j = openBraceIndex + 1
    while (j < text.length) {
        when (text[j]) {
            '{' -> depth++
            '}' -> {
                depth--
                if (depth == 0) return j
            }
        }
        j++
    }
    return null
}
