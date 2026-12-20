package io.acadus.adapters.kb

import junit.framework.TestCase

/** The rules that decide where a personal access token may go. */
class KbServersTest : TestCase() {

    fun testAddressesAreNormalizedAndCredentialsRefused() {
        assertEquals("https://kb.example.org", KbServers.normalize(" https://kb.example.org/ "))
        assertEquals("https://example.org/acadus", KbServers.normalize("https://example.org/acadus/"))
        assertNull(KbServers.normalize("kb.example.org"))
        assertNull(KbServers.normalize("ftp://kb.example.org"))
        assertNull(KbServers.normalize("https://user:pw@kb.example.org"))
        assertNull(KbServers.normalize("https://kb.example.org?token=x"))
        assertNull(KbServers.normalize(""))
    }

    fun testPlainHttpIsAcceptedForTheLocalMachineOnly() {
        assertNull(KbServers.problem("https://kb.example.org"))
        assertNull(KbServers.problem("http://127.0.0.1:8480"))
        assertNull(KbServers.problem("http://localhost:8480"))
        assertNotNull(KbServers.problem("http://kb.example.org"))
        assertNotNull(KbServers.problem(""))
    }

    fun testTheTokenGoesToTheServersOriginAndNowhereElse() {
        val server = "https://kb.example.org"
        assertTrue(KbServers.shouldSendToken(server, "https://kb.example.org/kb/hall/"))
        assertTrue(KbServers.shouldSendToken(server, "https://KB.Example.org/kb/hall/api/papers?x=1"))
        assertTrue(KbServers.shouldSendToken(server, "https://kb.example.org:443/kb/hall/"))
        assertTrue(KbServers.shouldSendToken(server, "https://kb.example.org"))

        // A prefix test would accept these.
        assertFalse(KbServers.shouldSendToken(server, "https://kb.example.org.evil.test/kb/hall/"))
        assertFalse(KbServers.shouldSendToken(server, "https://kb.example.org@evil.test/kb/hall/"))
        assertFalse(KbServers.shouldSendToken(server, "https://kb.example.org:8443/kb/hall/"))
        assertFalse(KbServers.shouldSendToken(server, "http://kb.example.org/kb/hall/"))
        assertFalse(KbServers.shouldSendToken(server, "https://other.example.org/"))
        assertFalse(KbServers.shouldSendToken(server, "https://cdn.example.org/script.js"))
        assertFalse(KbServers.shouldSendToken(server, "data:text/html,hi"))
        assertFalse(KbServers.shouldSendToken(server, "not a url"))
        assertFalse(KbServers.shouldSendToken(server, null))
    }

    fun testATokenNeverTravelsOverPlainHttpToARemoteHost() {
        assertFalse(KbServers.shouldSendToken("http://kb.example.org", "http://kb.example.org/kb/hall/"))
        assertTrue(KbServers.shouldSendToken("http://127.0.0.1:8480", "http://127.0.0.1:8480/kb/hall/"))
        assertFalse(KbServers.shouldSendToken("http://127.0.0.1:8480", "http://127.0.0.1:8481/kb/hall/"))
    }

    fun testTheTokenVariableIsDerivedFromTheAddress() {
        assertEquals("ACADUS_PAT_KB_EXAMPLE_ORG", KbServers.tokenEnv("https://kb.example.org"))
        assertEquals("ACADUS_PAT_KB_EXAMPLE_ORG", KbServers.tokenEnv("https://kb.example.org:443"))
        assertEquals("ACADUS_PAT_KB_EXAMPLE_ORG_8480", KbServers.tokenEnv("https://kb.example.org:8480"))
        assertEquals("ACADUS_PAT_127_0_0_1_18480", KbServers.tokenEnv("http://127.0.0.1:18480"))
    }

    fun testHostedAddressesSplitIntoServerAndSlug() {
        assertEquals("https://kb.example.org/kb/hall", KbServers.kbUrl("https://kb.example.org/", "hall"))
        assertEquals("https://kb.example.org" to "hall", KbServers.split("https://kb.example.org/kb/hall"))
        assertEquals("https://kb.example.org" to "hall", KbServers.split("https://kb.example.org/kb/hall/"))
        assertEquals("https://example.org/acadus" to "u-alice", KbServers.split("https://example.org/acadus/kb/u-alice"))
        assertNull(KbServers.split("https://kb.example.org/hall"))
        assertNull(KbServers.split("https://kb.example.org/kb/Bad Slug"))
    }
}
