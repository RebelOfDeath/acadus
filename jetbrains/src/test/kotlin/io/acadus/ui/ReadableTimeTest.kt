package io.acadus.ui

import com.intellij.testFramework.fixtures.BasePlatformTestCase

class ReadableTimeTest : BasePlatformTestCase() {

    /** The gutter tooltip showed raw instants such as 2026-12-21T13:11:05.583196509Z. */
    fun testInstantsReadAsDates() {
        val shown = readableTime("2026-12-21T13:11:05.583196509Z")
        assertFalse(shown, shown.contains("T13:11"))
        assertFalse(shown, shown.endsWith("Z"))
    }

    fun testUnparseableTextIsKept() {
        assertEquals("yesterday", readableTime("yesterday"))
    }
}
