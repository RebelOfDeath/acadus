package io.acadus.engine.tikz

import junit.framework.TestCase
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.io.IOException
import java.net.UnknownHostException
import java.nio.file.Files
import java.nio.file.Path

class TikzIconServiceTest : TestCase() {

    private lateinit var folder: Path
    private val asked = mutableListOf<String>()
    private var answers = mapOf<String, String>()
    private lateinit var service: TikzIconService

    override fun setUp() {
        folder = Files.createTempDirectory("tikz-icons-")
        service = TikzIconService(folder.resolve("icons")) { url, _ ->
            asked.add(url)
            answers.entries.find { it.key in url }?.value ?: throw UnknownHostException(url)
        }
    }

    override fun tearDown() {
        folder.toFile().deleteRecursively()
    }

    private fun setOf(vararg names: String) =
        names.joinToString(",", "{\"icons\":{", "},\"width\":24,\"height\":24}") { "\"$it\":{\"body\":\"<path d='M0 0h1'/>\"}" }

    fun testTheSetsAndPacksAreThoseOfTheVsCodeExtension() {
        val shared = Json.parseToJsonElement(File("../vscode/packages/test-fixtures/fixtures/tikz/icon-packs.json").readText()).jsonObject
        fun kotlinx.serialization.json.JsonObject.text(key: String) = getValue(key).jsonPrimitive.content
        assertEquals(
            shared.getValue("sets").jsonArray.map { it.jsonObject }.map { TikzIconSet(it.text("id"), it.text("name"), it.text("license")) },
            TikzIconService.SETS,
        )
        assertEquals(
            shared.getValue("packs").jsonArray.map { it.jsonObject }.map { pack ->
                TikzIconPack(
                    pack.text("id"), pack.text("name"), pack.text("description"),
                    pack.getValue("sets").jsonArray.map { it.jsonPrimitive.content },
                    pack.getValue("icons").jsonPrimitive.int, pack.getValue("sizeMb").jsonPrimitive.double,
                )
            },
            TikzIconService.PACKS,
        )
    }

    fun testNothingIsSentUntilOnlineSearchIsOn() {
        answers = mapOf(
            "/search?" to """{"icons":["lucide:database","evil:../x","lucide:gone"]}""",
            "/lucide.json?icons=" to setOf("database"),
        )
        assertEquals(emptyList<TikzIcon>(), service.search("database").icons)
        assertEquals(emptyList<String>(), asked)
        assertTrue(service.setOnline(true).online)
        assertEquals(listOf("lucide:database"), service.search(" Database! ").icons.map { it.id })
        assertTrue(asked[0], "query=database&" in asked[0])
        assertEquals(2, asked.size)
        service.setOnline(false)
        service.search("database")
        assertEquals(2, asked.size)
    }

    fun testSaysWhyIconifyDidNotAnswer() {
        service.setOnline(true)
        assertEquals("Iconify did not answer: there is no connection.", service.search("robot").problem)
        answers = mapOf("/search?" to "<html>")
        assertEquals("Iconify did not answer: the answer cannot be read.", service.search("robot").problem)
    }

    fun testAPackIsSearchedWithoutAConnectionAndDeleted() {
        answers = mapOf("/lucide@1/" to setOf("database", "database-zap", "metadata"), "/tabler@1/" to setOf("server"))
        assertTrue(service.install("essentials").packs.first().second)
        val before = asked.size
        val found = service.search("data").icons
        assertEquals(listOf("lucide:database", "lucide:database-zap", "lucide:metadata"), found.map { it.id })
        assertTrue(found.all { it.offline })
        assertEquals(before, asked.size)
        assertFalse(service.remove("essentials").packs.first().second)
        assertEquals(emptyList<TikzIcon>(), service.search("data").icons)
    }

    fun testNothingIsKeptOfAPackThatDidNotArriveInFull() {
        answers = mapOf("/lucide@1/" to setOf("database"))
        try {
            service.install("essentials")
            fail("the download should fail")
        } catch (e: IOException) {
            assertEquals("Essentials could not be downloaded: there is no connection.", e.message)
        }
        assertEquals(emptyList<TikzIcon>(), service.search("database").icons)
    }

    fun testAliasesThatOnlyRenameAreFollowed() {
        val file = Json.parseToJsonElement(
            """{"icons":{"mail":{"body":"x"},"old":{"body":"x","hidden":true}},
                "aliases":{"envelope":{"parent":"mail"},"flipped":{"parent":"mail","hFlip":true}}}""",
        ).jsonObject
        assertEquals(listOf("mail", "envelope"), TikzIconService.readIconSet(file).keys.toList())
    }
}
