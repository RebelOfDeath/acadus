package com.jetbrains.acadus.engine.latex

data class LaTeXLogEntry(
    val severity: Severity,
    val message: String,
    val file: String? = null,
    val line: Int? = null
) {
    enum class Severity { ERROR, WARNING, INFO }
}

object LaTeXLogParser {

    fun parse(logContent: String): List<LaTeXLogEntry> {
        val entries = mutableListOf<LaTeXLogEntry>()

        parseErrors(logContent, entries)
        parseUndefinedReferences(logContent, entries)
        parseUndefinedCitations(logContent, entries)
        parseOverfullBoxes(logContent, entries)

        return entries
    }

    private fun parseErrors(log: String, entries: MutableList<LaTeXLogEntry>) {
        val errorPattern = Regex("""^! (.+)$""", RegexOption.MULTILINE)
        val fileLinePattern = Regex("""^l\.(\d+)\s""", RegexOption.MULTILINE)

        for (match in errorPattern.findAll(log)) {
            val message = match.groupValues[1].trim()
            val afterError = log.substring(match.range.last + 1)
            val lineMatch = fileLinePattern.find(afterError)
            val lineNum = lineMatch?.groupValues?.get(1)?.toIntOrNull()

            entries.add(LaTeXLogEntry(
                severity = LaTeXLogEntry.Severity.ERROR,
                message = message,
                line = lineNum
            ))
        }
    }

    private fun parseUndefinedReferences(log: String, entries: MutableList<LaTeXLogEntry>) {
        val pattern = Regex("""LaTeX Warning: Reference `([^']+)' on page \d+ undefined""")
        for (match in pattern.findAll(log)) {
            entries.add(LaTeXLogEntry(
                severity = LaTeXLogEntry.Severity.WARNING,
                message = "Undefined reference: ${match.groupValues[1]}"
            ))
        }
    }

    private fun parseUndefinedCitations(log: String, entries: MutableList<LaTeXLogEntry>) {
        val pattern = Regex("""LaTeX Warning: Citation `([^']+)' on page \d+ undefined""")
        for (match in pattern.findAll(log)) {
            entries.add(LaTeXLogEntry(
                severity = LaTeXLogEntry.Severity.WARNING,
                message = "Undefined citation: ${match.groupValues[1]}"
            ))
        }
    }

    private fun parseOverfullBoxes(log: String, entries: MutableList<LaTeXLogEntry>) {
        val pattern = Regex("""Overfull \\[hv]box \(([^)]+)\) .+? at lines? (\d+)""")
        for (match in pattern.findAll(log)) {
            entries.add(LaTeXLogEntry(
                severity = LaTeXLogEntry.Severity.WARNING,
                message = "Overfull box (${match.groupValues[1]})",
                line = match.groupValues[2].toIntOrNull()
            ))
        }
    }
}
