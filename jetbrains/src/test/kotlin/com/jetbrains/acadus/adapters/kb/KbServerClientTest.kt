package com.jetbrains.acadus.adapters.kb

import junit.framework.TestCase
import java.net.ServerSocket

/** `/api/me` against a local fake of the org server. */
class KbServerClientTest : TestCase() {

    private val client = KbServerClient()

    fun testAValidTokenListsTheKnowledgeBasesItCanRead() {
        FakeKbServer().use { server ->
            val res = client.me(server.url, FakeKbServer.GOOD_TOKEN)

            val me = (res as KbServerResult.Ok).value
            assertEquals("alice@example.org", me.email)
            assertEquals(listOf("hax", "research-commons"), me.kbs.map { it.slug })
            assertEquals("contributor", me.kbs[1].role)
            assertEquals("Bearer ${FakeKbServer.GOOD_TOKEN}", server.requests.single().substringAfter("/api/me "))
        }
    }

    fun testARevokedOrExpiredTokenIsARejectionThatNamesTheRemedy() {
        FakeKbServer().use { server ->
            val res = client.me(server.url, "acadus_pat_ffffffffffff_revoked")

            val rejected = res as KbServerResult.Rejected
            assertTrue(rejected.message, rejected.message.contains("expired or been revoked"))
            assertTrue(rejected.message, rejected.message.contains("My tokens"))
            assertFalse("the token must not be echoed", rejected.message.contains("revoked_") || rejected.message.contains("ffffffffffff"))
        }
    }

    fun testAServerThatIsNotListeningIsUnreachable() {
        val port = ServerSocket(0).use { it.localPort }

        val res = client.me("http://127.0.0.1:$port", FakeKbServer.GOOD_TOKEN)

        val unreachable = res as KbServerResult.Unreachable
        assertTrue(unreachable.message, unreachable.message.startsWith("Could not reach http://127.0.0.1:$port"))
        assertFalse(unreachable.message.contains(FakeKbServer.GOOD_TOKEN))
    }

    fun testARedirectIsNotFollowedSoTheTokenStaysWithTheServer() {
        FakeKbServer().use { elsewhere ->
            FakeKbServer().use { server ->
                server.redirectTo = elsewhere.url + "/api/me"

                val res = client.me(server.url, FakeKbServer.GOOD_TOKEN)

                assertTrue(res.toString(), res is KbServerResult.Failed)
                assertTrue(elsewhere.requests.isEmpty())
            }
        }
    }

    fun testSomethingThatIsNotAnAcadusKbServerIsSaidSo() {
        FakeKbServer().use { server ->
            server.body = "<html>hello</html>"
            val res = client.me(server.url, FakeKbServer.GOOD_TOKEN)
            assertTrue((res as KbServerResult.Failed).message.contains("not like an acadus-kb server"))
        }
    }

    fun testPlainHttpToARemoteHostIsRefusedBeforeAnythingIsSent() {
        val res = client.me("http://kb.example.org", FakeKbServer.GOOD_TOKEN)

        assertTrue((res as KbServerResult.Failed).message.contains("plain http"))
    }

    fun testABlankTokenIsRejectedLocally() {
        FakeKbServer().use { server ->
            assertTrue(client.me(server.url, " ") is KbServerResult.Rejected)
            assertTrue(server.requests.isEmpty())
        }
    }
}
