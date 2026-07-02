package com.jetbrains.acadus.engine

/**
 * P5: Minimal CSV selector for value artifacts.
 *
 * Selector syntax: `csv:col=<name_or_index>,row=<index_or_"last">`
 *   csv:col=accuracy,row=last   → last data row, column named "accuracy"
 *   csv:col=2,row=0             → first data row (0-based), third column (0-based)
 *
 * The CSV itself is parsed as RFC-4180 (comma-separated, optional quoted fields).
 * This is intentionally minimal — no multi-line quoted fields.
 */
object CsvSelector {

    fun extract(csv: String, selector: String): String? {
        val params = parseSelector(selector) ?: return null
        val (colSpec, rowSpec) = params

        val lines = csv.lines().filter { it.isNotBlank() }
        if (lines.isEmpty()) return null

        val header = splitCsvRow(lines[0])
        val dataRows = lines.drop(1).map { splitCsvRow(it) }
        if (dataRows.isEmpty()) return null

        val colIndex = when {
            colSpec.toIntOrNull() != null -> colSpec.toInt()
            else -> header.indexOfFirst { it.trim().equals(colSpec, ignoreCase = true) }
                .takeIf { it >= 0 } ?: return null
        }

        val row = when (rowSpec.lowercase()) {
            "last" -> dataRows.last()
            else -> dataRows.getOrNull(rowSpec.toIntOrNull() ?: return null) ?: return null
        }

        return row.getOrNull(colIndex)?.trim()?.removeSurrounding("\"")
    }

    private fun parseSelector(selector: String): Pair<String, String>? {
        // Strip "csv:" prefix.
        val body = selector.removePrefix("csv:").trim()
        val parts = body.split(',').map { it.trim() }
        var col: String? = null
        var row: String? = null
        for (part in parts) {
            when {
                part.startsWith("col=") -> col = part.removePrefix("col=")
                part.startsWith("row=") -> row = part.removePrefix("row=")
            }
        }
        return if (col != null && row != null) Pair(col, row) else null
    }

    private fun splitCsvRow(line: String): List<String> {
        val fields = mutableListOf<String>()
        var inQuotes = false
        val current = StringBuilder()
        for (ch in line) {
            when {
                ch == '"' -> inQuotes = !inQuotes
                ch == ',' && !inQuotes -> { fields.add(current.toString()); current.clear() }
                else -> current.append(ch)
            }
        }
        fields.add(current.toString())
        return fields
    }
}
