package com.jetbrains.acadus.adapters

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BibFileParserTest {

    private val entryA = "@article{smith2020foo,\n  title = {Foo},\n  author = {Smith, Jane}\n}"
    private val entryB = "@book{doe2019bar,\n  title = {Bar},\n  author = {Doe, John}\n}"

    @Test
    fun `parses a single entry`() {
        val entries = BibFileParser.parse(entryA)

        assertEquals(1, entries.size)
        assertEquals("article", entries[0].type)
        assertEquals("smith2020foo", entries[0].citeKey)
        assertEquals(entryA, entries[0].rawText)
    }

    @Test
    fun `parses multiple entries separated by blank lines`() {
        val text = "$entryA\n\n$entryB\n"

        val entries = BibFileParser.parse(text)

        assertEquals(2, entries.size)
        assertEquals("smith2020foo", entries[0].citeKey)
        assertEquals("doe2019bar", entries[1].citeKey)
    }

    @Test
    fun `handles nested braces inside a field value`() {
        val text = "@article{nested2021key,\n  title = {A {Special} Title},\n  author = {A}\n}"

        val entries = BibFileParser.parse(text)

        assertEquals(1, entries.size)
        assertEquals("nested2021key", entries[0].citeKey)
        assertEquals(text, entries[0].rawText)
    }

    @Test
    fun `skips comment string and preamble blocks`() {
        val text = "@comment{ignore this}\n\n@string{acm = \"ACM\"}\n\n$entryA\n"

        val entries = BibFileParser.parse(text)

        assertEquals(1, entries.size)
        assertEquals("smith2020foo", entries[0].citeKey)
    }

    @Test
    fun `parses an empty file`() {
        assertTrue(BibFileParser.parse("").isEmpty())
        assertTrue(BibFileParser.parse("   \n  ").isEmpty())
    }

    @Test
    fun `insertEntry appends with a blank-line separator on a non-empty file`() {
        val result = BibFileParser.insertEntry(entryA, entryB)

        val entries = BibFileParser.parse(result)
        assertEquals(2, entries.size)
        assertEquals("smith2020foo", entries[0].citeKey)
        assertEquals("doe2019bar", entries[1].citeKey)
    }

    @Test
    fun `insertEntry on an empty file produces just the new entry`() {
        val result = BibFileParser.insertEntry("", entryA)

        assertEquals(listOf("smith2020foo"), BibFileParser.parse(result).map { it.citeKey })
    }

    @Test
    fun `removeEntry deletes only the matching entry`() {
        val text = "$entryA\n\n$entryB\n"

        val result = BibFileParser.removeEntry(text, "smith2020foo")

        val entries = BibFileParser.parse(result)
        assertEquals(listOf("doe2019bar"), entries.map { it.citeKey })
    }

    @Test
    fun `removeEntry is a no-op for an unknown key`() {
        val result = BibFileParser.removeEntry(entryA, "does-not-exist")

        assertEquals(entryA, result)
    }

    @Test
    fun `replaceEntry substitutes the entry text in place while leaving others untouched`() {
        val text = "$entryA\n\n$entryB\n"
        val replacement = "@article{smith2020foo,\n  title = {Updated Foo}\n}"

        val result = BibFileParser.replaceEntry(text, "smith2020foo", replacement)

        val entries = BibFileParser.parse(result).associateBy { it.citeKey }
        assertEquals(2, entries.size)
        assertEquals(replacement, entries.getValue("smith2020foo").rawText)
        assertEquals(entryB, entries.getValue("doe2019bar").rawText)
    }

    @Test
    fun `replaceEntry is a no-op for an unknown key`() {
        val result = BibFileParser.replaceEntry(entryA, "does-not-exist", "@article{x,}")

        assertEquals(entryA, result)
        assertFalse(result.contains("@article{x,}"))
    }
}
