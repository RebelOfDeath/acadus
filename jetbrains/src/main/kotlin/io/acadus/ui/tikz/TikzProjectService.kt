package io.acadus.ui.tikz

import com.intellij.openapi.Disposable
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import io.acadus.engine.tikz.IdeTikzWorkspace
import io.acadus.engine.tikz.TikzContextService
import io.acadus.engine.tikz.TikzGraphicsService
import io.acadus.engine.tikz.TikzIconService
import io.acadus.engine.tikz.TikzPreviewService
import io.acadus.engine.tikz.TikzWorkspace
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList

/** A version of a document that only rises, also when the editor closes the document and opens it again. */
class TikzDocumentVersions {
    private val seen = ConcurrentHashMap<String, Pair<String, Int>>()

    fun of(key: String, text: String): Int = seen.compute(key) { _, known ->
        if (known?.first == text) known else text to (known?.second ?: 0) + 1
    }!!.second
}

/** The host services of one workspace, shared by its diagram editors. */
class TikzServices(val workspace: TikzWorkspace, val icons: TikzIconService = TikzIconService()) {
    val contexts = TikzContextService(workspace)
    val graphics = TikzGraphicsService(workspace, contexts)
    val preview = TikzPreviewService(workspace, contexts, graphics)
    val versions = TikzDocumentVersions()
    val sessions = CopyOnWriteArrayList<TikzSession>()
}

@Service(Service.Level.PROJECT)
class TikzProjectService(project: Project) : Disposable {
    val services = TikzServices(IdeTikzWorkspace(project))

    override fun dispose() = services.preview.dispose()

    companion object {
        fun getInstance(project: Project): TikzProjectService = project.service()
    }
}
