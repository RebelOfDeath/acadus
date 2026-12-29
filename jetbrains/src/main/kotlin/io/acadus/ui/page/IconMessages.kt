package io.acadus.ui.page

import io.acadus.engine.tikz.TikzIconSearch
import io.acadus.engine.tikz.TikzIconService
import io.acadus.engine.tikz.TikzIconStatus
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

/** The icon search and the packs, for the diagram editor and the slide editor (`IconRequests` of `tikz/protocol.ts`). */
object IconMessages {

    private const val MAX_QUERY = 200

    val METHODS = setOf("iconStatus", "searchIcons", "setOnlineIcons", "changeIconPack")

    sealed interface Request {
        data object Status : Request
        data class Search(val query: String) : Request
        data class SetOnline(val online: Boolean) : Request
        data class ChangePack(val id: String, val installed: Boolean) : Request
    }

    /** The request, or null when its parameters are not those of the protocol. */
    fun request(method: String, params: JsonObject): Request? = when (method) {
        "iconStatus" -> Request.Status
        "searchIcons" -> params["query"].string()?.let { Request.Search(it.take(MAX_QUERY)) }
        "setOnlineIcons" -> params["online"].bool()?.let { Request.SetOnline(it) }
        "changeIconPack" -> {
            val pack = params["id"].string()
            val installed = params["installed"].bool()
            if (pack == null || installed == null) null else Request.ChangePack(pack, installed)
        }
        else -> null
    }

    /** Carries the request out. It may use the network, so not on the EDT. */
    fun answer(icons: TikzIconService, request: Request): JsonObject = when (request) {
        Request.Status -> iconStatus(icons.status())
        is Request.Search -> iconSearch(icons.search(request.query))
        is Request.SetOnline -> iconStatus(icons.setOnline(request.online))
        is Request.ChangePack -> iconStatus(if (request.installed) icons.install(request.id) else icons.remove(request.id))
    }

    private fun iconStatus(status: TikzIconStatus): JsonObject = buildJsonObject {
        put("online", status.online)
        putJsonArray("packs") {
            for ((pack, installed) in status.packs) add(buildJsonObject {
                put("id", pack.id)
                put("name", pack.name)
                put("description", pack.description)
                put("icons", pack.icons)
                put("sizeMb", pack.sizeMb)
                put("installed", installed)
            })
        }
    }

    private fun iconSearch(result: TikzIconSearch): JsonObject = buildJsonObject {
        putJsonArray("icons") {
            for (icon in result.icons) add(buildJsonObject {
                put("id", icon.id)
                put("set", icon.set)
                put("license", icon.license)
                put("offline", icon.offline)
                put("shape", buildJsonObject {
                    put("body", icon.shape.body)
                    put("width", icon.shape.width)
                    put("height", icon.shape.height)
                    put("left", icon.shape.left)
                    put("top", icon.shape.top)
                })
            })
        }
        result.problem?.let { put("problem", it) }
    }
}
