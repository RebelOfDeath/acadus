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
import io.acadus.ui.page.DocumentVersions
import java.util.concurrent.CopyOnWriteArrayList

/** The versions of the documents that diagram editors show. */
typealias TikzDocumentVersions = DocumentVersions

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
