package com.jetbrains.acadus.engine.runformat

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.math.BigDecimal
import java.math.BigInteger
import java.math.MathContext
import java.math.RoundingMode

/** Params, or a number in them, that the fingerprint rules cannot hash. */
class FingerprintException(message: String) : IllegalArgumentException(message)

/**
 * The canonical JSON of a run's params: a subset of RFC 8785 (JCS). No whitespace, object keys
 * sorted by UTF-16 code units at every depth, strings with minimal escapes, numbers as ECMAScript
 * prints them (`1.0` is `1`, `1e21` is `1e+21`). NaN, infinities, and integers beyond 2^53 - 1
 * are refused with a [FingerprintException].
 */
object CanonicalJson {
    private val MAX_SAFE = BigInteger.valueOf((1L shl 53) - 1)

    fun encode(value: JsonElement): String = StringBuilder().also { write(it, value) }.toString()

    private fun write(out: StringBuilder, value: JsonElement) {
        when (value) {
            is JsonNull -> out.append("null")
            is JsonPrimitive -> when {
                value.isString -> string(out, value.content)
                value.content == "true" || value.content == "false" -> out.append(value.content)
                else -> out.append(number(value.content))
            }
            is JsonArray -> {
                out.append('[')
                value.forEachIndexed { i, v -> if (i > 0) out.append(','); write(out, v) }
                out.append(']')
            }
            is JsonObject -> {
                out.append('{')
                // String.compareTo orders by UTF-16 code units.
                value.keys.sorted().forEachIndexed { i, k ->
                    if (i > 0) out.append(',')
                    string(out, k)
                    out.append(':')
                    write(out, value.getValue(k))
                }
                out.append('}')
            }
        }
    }

    private fun string(out: StringBuilder, s: String) {
        out.append('"')
        for (ch in s) {
            when {
                ch == '"' -> out.append("\\\"")
                ch == '\\' -> out.append("\\\\")
                ch == '\b' -> out.append("\\b")
                ch == '\t' -> out.append("\\t")
                ch == '\n' -> out.append("\\n")
                ch == '\u000c' -> out.append("\\f")
                ch == '\r' -> out.append("\\r")
                ch.code < 0x20 -> out.append("\\u%04x".format(ch.code))
                else -> out.append(ch)
            }
        }
        out.append('"')
    }

    /** [literal], a JSON number as the text wrote it, as `Number.prototype.toString` prints it. */
    fun number(literal: String): String {
        if (literal.none { it == '.' || it == 'e' || it == 'E' }) {
            val integer = BigInteger(literal)
            if (integer.abs() > MAX_SAFE) throw FingerprintException("params integer $literal is beyond 2^53 - 1; pass it as a string")
            return integer.toString()
        }
        val x = literal.toDouble()
        if (x.isNaN() || x.isInfinite()) throw FingerprintException("params cannot hold NaN or infinity")
        return ecmaNumber(x)
    }

    /** ECMAScript `Number::toString`: the shortest digits that read back as [x], laid out by the spec's rules. */
    internal fun ecmaNumber(x: Double): String {
        if (x == 0.0) return "0"
        val sign = if (x < 0) "-" else ""
        val abs = Math.abs(x)
        val exact = BigDecimal(abs)
        // The fewest significant digits whose closest decimal reads back as the same double.
        var rounded = exact
        for (k in 1..17) {
            val candidate = exact.round(MathContext(k, RoundingMode.HALF_EVEN))
            if (candidate.toDouble() == abs) { rounded = candidate; break }
        }
        val unscaled = rounded.unscaledValue().toString()
        val n = unscaled.length - rounded.scale()   // value = 0.<digits> * 10^n
        val s = unscaled.trimEnd('0').ifEmpty { "0" }
        val k = s.length
        val body = when {
            n in k..21 -> s + "0".repeat(n - k)
            n in 1..21 -> s.substring(0, n) + "." + s.substring(n)
            n in -5..0 -> "0." + "0".repeat(-n) + s
            else -> {
                val e = n - 1
                val mantissa = s[0] + (if (k > 1) "." + s.substring(1) else "")
                mantissa + "e" + (if (e >= 0) "+" else "-") + Math.abs(e)
            }
        }
        return sign + body
    }
}
