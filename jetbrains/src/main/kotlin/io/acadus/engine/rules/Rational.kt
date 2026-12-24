package io.acadus.engine.rules

import java.math.BigInteger

/**
 * Exact numbers for text rules. Values are read as decimals and kept as fractions, so `0.1 + 0.2 == 0.3` holds,
 * `0.84 ~ 0.82 within 0.02` holds, and both IDEs give one answer. TypeScript: `rules/rational.ts`.
 *
 * [den] is always positive.
 */
class Rational private constructor(val num: BigInteger, val den: BigInteger) : Comparable<Rational> {

    operator fun plus(other: Rational) = of(num * other.den + other.num * den, den * other.den)

    operator fun minus(other: Rational) = of(num * other.den - other.num * den, den * other.den)

    operator fun times(other: Rational) = of(num * other.num, den * other.den)

    /** [other] must not be zero. */
    operator fun div(other: Rational) = of(num * other.den, den * other.num)

    operator fun unaryMinus() = Rational(num.negate(), den)

    fun abs() = if (num.signum() < 0) -this else this

    val isZero: Boolean get() = num.signum() == 0

    override fun compareTo(other: Rational): Int = (num * other.den).compareTo(other.num * den).coerceIn(-1, 1)

    override fun equals(other: Any?) = other is Rational && num == other.num && den == other.den

    override fun hashCode() = 31 * num.hashCode() + den.hashCode()

    override fun toString() = "$num/$den"

    companion object {
        /** More digits, or a larger exponent, than this is refused, so a bad value cannot make a check slow. */
        private const val MAX_DIGITS = 400

        private val DECIMAL = Regex("""([+-]?)(?:([0-9]+)(?:\.([0-9]*))?|\.([0-9]+))(?:[eE]([+-]?[0-9]+))?""")

        private fun of(num: BigInteger, den: BigInteger): Rational {
            var n = num
            var d = den
            if (d.signum() < 0) {
                n = n.negate()
                d = d.negate()
            }
            val divisor = n.gcd(d)
            return if (divisor > BigInteger.ONE) Rational(n / divisor, d / divisor) else Rational(n, d)
        }

        /** The number a decimal text such as `-0.5` or `1.2e-3` says, or null when it is not one. */
        fun parse(text: String): Rational? {
            val match = DECIMAL.matchEntire(jsTrim(text)) ?: return null
            val groups = match.groups
            val fraction = groups[3]?.value ?: groups[4]?.value ?: ""
            val digits = (groups[2]?.value ?: "") + fraction
            val exponentText = groups[5]?.value ?: "0"
            if (digits.length > MAX_DIGITS || exponentText.length > 5) return null
            val exponent = exponentText.toInt()
            if (kotlin.math.abs(exponent) > MAX_DIGITS) return null
            val scale = exponent - fraction.length
            val magnitude = BigInteger(digits)
            val signed = if (groups[1]?.value == "-") magnitude.negate() else magnitude
            return if (scale >= 0) of(signed * BigInteger.TEN.pow(scale), BigInteger.ONE) else of(signed, BigInteger.TEN.pow(-scale))
        }
    }
}

/** What JavaScript's `\s` and `String.trim` count as white space, which differs from Kotlin's. */
private fun isJsSpace(char: Char): Boolean = when (char) {
    '\t', '\n', '\u000B', '\u000C', '\r', ' ', '\u00A0', '\u1680', '\u2028', '\u2029', '\u202F', '\u205F', '\u3000', '\uFEFF' -> true
    else -> char in '\u2000'..'\u200A'
}

/** A regex class for the same characters as JavaScript's `\s`. */
internal const val JS_SPACE = "[ \\t\\n\\x0B\\f\\r\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]"

/** `String.prototype.trim`, so that this port and the TypeScript one cut the same characters. */
internal fun jsTrim(text: String): String = text.trim(::isJsSpace)
