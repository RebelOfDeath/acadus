package com.jetbrains.acadus.adapters

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class OverleafUrlNormalizerTest {

    @Test
    fun `accepts the full url, the bare project id, and the git@ form`() {
        val expected = "https://git.overleaf.com/abc123"
        assertEquals(expected, OverleafUrlNormalizer.normalize("https://git.overleaf.com/abc123"))
        assertEquals(expected, OverleafUrlNormalizer.normalize("  abc123 "))
        assertEquals(expected, OverleafUrlNormalizer.normalize("https://git@git.overleaf.com/abc123.git"))
    }

    @Test
    fun `strips an embedded token so it never lands in project settings`() {
        assertEquals(
            "https://git.overleaf.com/abc123",
            OverleafUrlNormalizer.normalize("https://git:olp_secret@git.overleaf.com/abc123")
        )
    }

    @Test
    fun `recovers an embedded token so pasting the authenticated url still connects`() {
        assertEquals("olp_secret", OverleafUrlNormalizer.embeddedToken("https://git:olp_secret@git.overleaf.com/abc123"))
        assertNull(OverleafUrlNormalizer.embeddedToken("https://git@git.overleaf.com/abc123"))
        assertNull(OverleafUrlNormalizer.embeddedToken("https://git.overleaf.com/abc123"))
        assertNull(OverleafUrlNormalizer.embeddedToken("abc123"))
    }

    @Test
    fun `redacts user info from git error text`() {
        assertEquals(
            "git fetch https://git.overleaf.com/abc123 failed: fatal: unable to access 'https://git.overleaf.com/abc123/'",
            OverleafSyncAdapter.redactUserInfo(
                "git fetch https://git:olp_secret@git.overleaf.com/abc123 failed: " +
                    "fatal: unable to access 'https://git:olp_secret@git.overleaf.com/abc123/'"
            )
        )
    }
}
