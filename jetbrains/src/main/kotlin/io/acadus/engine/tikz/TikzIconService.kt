package io.acadus.engine.tikz

import com.intellij.util.io.HttpRequests
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.put
import java.io.IOException
import java.net.SocketTimeoutException
import java.net.URLEncoder
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.util.concurrent.ConcurrentHashMap

data class TikzIconSet(val id: String, val name: String, val license: String)

data class TikzIconPack(
    val id: String,
    val name: String,
    val description: String,
    val sets: List<String>,
    /** About how many. */
    val icons: Int,
    /** Of the download, in MB. */
    val sizeMb: Double,
)

/** The drawing of an icon as Iconify describes it: SVG shapes in a view box. The page turns it into TikZ. */
data class TikzIconShape(val body: String, val width: Double, val height: Double, val left: Double, val top: Double)

/** [id] is `set:name`; [offline] means from a downloaded pack. */
data class TikzIcon(val id: String, val set: String, val license: String, val offline: Boolean, val shape: TikzIconShape)

data class TikzIconStatus(val online: Boolean, val packs: List<Pair<TikzIconPack, Boolean>>)

data class TikzIconSearch(val icons: List<TikzIcon>, val problem: String? = null)

/** Gets the body of a successful answer, or throws an [IOException]. */
fun interface TikzIconHttp {
    fun get(url: String, timeoutMs: Int): String
}

private val IDE_HTTP = TikzIconHttp { url, timeoutMs ->
    // Through the IDE, so its proxy settings apply.
    HttpRequests.request(url).connectTimeout(10_000).readTimeout(timeoutMs).connect { request ->
        val data = request.inputStream.use { it.readNBytes(TikzIconService.MAX_BYTES + 1) }
        if (data.size > TikzIconService.MAX_BYTES) throw IOException("the answer is too large")
        data.toString(Charsets.UTF_8)
    }
}

/**
 * Finds icons for diagrams in open icon sets. The same service as `TikzIconService.ts` of the VS Code extension, with
 * the same files in `~/.acadus/icons`, so a pack or the choice to search online counts in every editor. Online search
 * is off until the person turns it on, since it sends the search words to Iconify. Blocking: call it in the background.
 */
class TikzIconService(
    private val folder: Path = Path.of(System.getProperty("user.home"), ".acadus", "icons"),
    private val http: TikzIconHttp = IDE_HTTP,
) {
    private val sets = ConcurrentHashMap<String, Map<String, TikzIconShape>>()

    private fun file(name: String): Path = folder.resolve("$name.json")

    private fun readObject(name: String): JsonObject? = try {
        Json.parseToJsonElement(Files.readString(file(name))) as? JsonObject
    } catch (_: IOException) {
        null
    } catch (_: IllegalArgumentException) {
        null
    }

    private fun write(name: String, text: String) {
        Files.createDirectories(folder)
        val temporary = Files.createTempFile(folder, name, ".tmp")
        try {
            Files.writeString(temporary, text)
            Files.move(temporary, file(name), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
        } finally {
            Files.deleteIfExists(temporary)
        }
    }

    private fun hasSet(id: String): Boolean = Files.isRegularFile(file("set-$id"))

    val online: Boolean get() = (readObject("settings")?.get("online") as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull == true

    @Synchronized
    fun setOnline(online: Boolean): TikzIconStatus {
        write("settings", buildJsonObject {
            readObject("settings")?.forEach { (key, value) -> put(key, value) }
            put("online", online)
        }.toString())
        return status()
    }

    fun status(): TikzIconStatus = TikzIconStatus(online, PACKS.map { pack -> pack to pack.sets.all(::hasSet) })

    private fun pack(id: String): TikzIconPack =
        PACKS.find { it.id == id } ?: throw IOException("There is no icon pack $id.")

    /** Downloads the sets of a pack. Nothing is kept unless all of them arrive. */
    @Synchronized
    fun install(id: String): TikzIconStatus {
        val pack = pack(id)
        val files = pack.sets.map { name ->
            val text = try {
                http.get("$PACKAGES/$name@1/icons.json", DOWNLOAD_TIMEOUT_MS)
            } catch (e: IOException) {
                throw IOException("${pack.name} could not be downloaded: ${reason(e)}.", e)
            }
            val icons = parse(text)?.let(::readIconSet).orEmpty()
            if (icons.isEmpty()) throw IOException("${pack.name} could not be downloaded: the file has no icons.")
            name to text
        }
        for ((name, text) in files) {
            write("set-$name", text)
            sets.remove(name)
        }
        return status()
    }

    /** Deletes the sets of a pack, except those another downloaded pack uses. */
    @Synchronized
    fun remove(id: String): TikzIconStatus {
        val pack = pack(id)
        val kept = status().packs.filter { (other, installed) -> installed && other.id != id }.flatMap { it.first.sets }
        for (name in pack.sets - kept.toSet()) {
            Files.deleteIfExists(file("set-$name"))
            sets.remove(name)
        }
        return status()
    }

    private fun localSet(id: String): Map<String, TikzIconShape> {
        // Another editor may have deleted or changed the pack.
        if (!hasSet(id)) return emptyMap<String, TikzIconShape>().also { sets.remove(id) }
        return sets.getOrPut(id) { readObject("set-$id")?.let(::readIconSet).orEmpty() }
    }

    /** Icons whose names match, those of downloaded packs first, then those of Iconify when online search is on. */
    fun search(query: String, limit: Int = 48): TikzIconSearch {
        val words = query.lowercase().split(Regex("[^a-z0-9]+")).filter { it.isNotEmpty() }.take(6)
        if (words.isEmpty()) return TikzIconSearch(emptyList())
        val (local, remote) = SETS.partition { hasSet(it.id) }
        val icons = local
            .flatMap { set ->
                localSet(set.id).mapNotNull { (name, shape) ->
                    val value = score(name, words)
                    if (value > 0) value to icon(set, name, shape, offline = true) else null
                }
            }
            .sortedByDescending { it.first }
            .take(limit)
            .map { it.second }
        if (!online || remote.isEmpty() || icons.size >= limit) return TikzIconSearch(icons)
        return try {
            TikzIconSearch(icons + searchOnline(words, remote, limit - icons.size))
        } catch (e: IOException) {
            TikzIconSearch(icons, "Iconify did not answer: ${reason(e)}.")
        }
    }

    private fun searchOnline(words: List<String>, wanted: List<TikzIconSet>, limit: Int): List<TikzIcon> {
        fun encode(text: String) = URLEncoder.encode(text, Charsets.UTF_8)
        val answer = parse(
            http.get(
                // The API answers at least 32.
                "$API/search?query=${encode(words.joinToString(" "))}&limit=${maxOf(32, limit)}" +
                    "&prefixes=${encode(wanted.joinToString(",") { it.id })}",
                SEARCH_TIMEOUT_MS,
            ),
        ) ?: throw IOException(UNREADABLE)
        val ids = (answer["icons"] as? JsonArray).orEmpty().take(limit).mapNotNull { element ->
            val (prefix, name) = element.text()?.split(':')?.takeIf { it.size == 2 } ?: return@mapNotNull null
            val set = wanted.find { it.id == prefix } ?: return@mapNotNull null
            if (NAME.matches(name)) set to name else null
        }
        val shapes = ids.groupBy({ it.first }, { it.second }).mapValues { (set, names) ->
            parse(http.get("$API/${set.id}.json?icons=${names.joinToString(",")}", SEARCH_TIMEOUT_MS))
                ?.let(::readIconSet) ?: throw IOException(UNREADABLE)
        }
        return ids.mapNotNull { (set, name) -> shapes[set]?.get(name)?.let { icon(set, name, it, offline = false) } }
    }

    companion object {
        const val MAX_BYTES = 30 * 1024 * 1024
        private const val API = "https://api.iconify.design"
        private const val PACKAGES = "https://cdn.jsdelivr.net/npm/@iconify-json"
        private const val SEARCH_TIMEOUT_MS = 10_000
        private const val DOWNLOAD_TIMEOUT_MS = 120_000
        private const val UNREADABLE = "the answer cannot be read"
        private val NAME = Regex("[a-z0-9]+(?:-[a-z0-9]+)*")

        /** The sets and packs of `TikzIconService.ts`. A test compares both with `fixtures/tikz/icon-packs.json`. */
        val SETS = listOf(
            TikzIconSet("lucide", "Lucide", "ISC"),
            TikzIconSet("tabler", "Tabler Icons", "MIT"),
            TikzIconSet("ph", "Phosphor", "MIT"),
            TikzIconSet("iconoir", "Iconoir", "MIT"),
            TikzIconSet("mdi", "Material Design Icons", "Apache-2.0"),
            TikzIconSet("material-symbols", "Material Symbols", "Apache-2.0"),
            TikzIconSet("fluent", "Fluent UI System Icons", "MIT"),
            TikzIconSet("carbon", "Carbon", "Apache-2.0"),
            TikzIconSet("octicon", "Octicons", "MIT"),
            TikzIconSet("simple-icons", "Simple Icons", "CC0-1.0"),
            TikzIconSet("logos", "SVG Logos", "CC0-1.0"),
            TikzIconSet("devicon", "Devicon", "MIT"),
            TikzIconSet("skill-icons", "Skill Icons", "MIT"),
            TikzIconSet("healthicons", "Health Icons", "MIT"),
            TikzIconSet("medical-icon", "Medical Icons", "MIT"),
            TikzIconSet("maki", "Maki", "CC0-1.0"),
            TikzIconSet("temaki", "Temaki", "CC0-1.0"),
            TikzIconSet("wi", "Weather Icons", "OFL-1.1"),
            TikzIconSet("academicons", "Academicons", "OFL-1.1"),
        )

        val PACKS = listOf(
            TikzIconPack("essentials", "Essentials", "Line icons for people, documents, data and devices", listOf("lucide", "tabler"), 9200, 3.0),
            TikzIconPack("software", "Software and AI logos", "Logos of languages, frameworks, models and services", listOf("simple-icons", "devicon"), 4700, 11.0),
            TikzIconPack("computing", "Computing and data", "Servers, networks, pipelines and version control", listOf("carbon", "octicon"), 3400, 2.0),
            TikzIconPack("medicine", "Medicine and health", "Organs, conditions, devices and care", listOf("healthicons", "medical-icon"), 2200, 3.0),
            TikzIconPack("geography", "Maps and weather", "Places, transport and weather", listOf("maki", "temaki", "wi"), 900, 1.0),
            TikzIconPack("academia", "Academia", "Logos of publishers, archives and scholarly services", listOf("academicons"), 150, 0.3),
        )

        private fun icon(set: TikzIconSet, name: String, shape: TikzIconShape, offline: Boolean) =
            TikzIcon("${set.id}:$name", set.name, set.license, offline, shape)

        private fun parse(text: String): JsonObject? = try {
            Json.parseToJsonElement(text) as? JsonObject
        } catch (_: IllegalArgumentException) {
            null
        }

        private fun JsonElement?.text(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

        /** The icons of an Iconify JSON file. Aliases that only rename are followed; those that turn an icon are left out. */
        fun readIconSet(file: JsonObject): Map<String, TikzIconShape> {
            fun JsonElement?.number() = (this as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull
            val out = LinkedHashMap<String, TikzIconShape>()
            for ((name, value) in (file["icons"] as? JsonObject).orEmpty()) {
                val icon = value as? JsonObject ?: continue
                val body = icon["body"].text() ?: continue
                if (!NAME.matches(name) || (icon["hidden"] as? JsonPrimitive)?.booleanOrNull == true) continue
                fun size(key: String, fallback: Double) = icon[key].number() ?: file[key].number() ?: fallback
                out[name] = TikzIconShape(body, size("width", 16.0), size("height", 16.0), size("left", 0.0), size("top", 0.0))
            }
            val aliases = (file["aliases"] as? JsonObject).orEmpty()
            for (name in aliases.keys) {
                if (!NAME.matches(name) || name in out) continue
                var at = name
                for (step in 0 until 5) {
                    if (at in out) break
                    val alias = aliases[at] as? JsonObject ?: break
                    if (alias.size > 1) break
                    at = alias["parent"].text() ?: break
                }
                out[at]?.let { out[name] = it }
            }
            return out
        }

        /** How well a name answers a search: every word must be in it, whole words before beginnings before the rest. */
        private fun score(name: String, words: List<String>): Double {
            val parts = name.split('-')
            var total = 0.0
            for (word in words) {
                total += when {
                    word in parts -> 3
                    parts.any { it.startsWith(word) } -> 2
                    word in name -> 1
                    else -> return 0.0
                }
            }
            return total + 1.0 / (1 + parts.size)
        }

        private fun reason(error: IOException): String = when {
            error is SocketTimeoutException -> "it took too long"
            error is HttpRequests.HttpStatusException -> "HTTP ${error.statusCode}"
            error is java.net.UnknownHostException || error is java.net.ConnectException -> "there is no connection"
            else -> error.message ?: error.toString()
        }
    }
}
