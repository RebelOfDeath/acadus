package io.acadus.ui.slides

import com.intellij.ide.util.PropertiesComponent
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.PathManager
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import io.acadus.engine.slides.IdeSlideValues
import io.acadus.engine.slides.SlideCompile
import io.acadus.engine.slides.SlideCompileService
import io.acadus.engine.slides.SlideScope
import io.acadus.engine.slides.SlideTemplateService
import io.acadus.engine.slides.SlideTex
import io.acadus.engine.slides.SlideValues
import io.acadus.ui.tikz.TikzProjectService
import io.acadus.ui.tikz.TikzServices
import org.apache.pdfbox.Loader
import org.apache.pdfbox.rendering.PDFRenderer
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.nio.file.Path
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import javax.imageio.ImageIO

/** The host services of one workspace, shared by its slide editors. */
class SlideServices(
    val tikz: TikzServices,
    val values: SlideValues,
    val cacheDir: Path,
    home: Path = Path.of(System.getProperty("user.home")),
) {
    val compile = SlideCompileService(tikz.workspace, tikz.contexts, cacheDir)
    val templates = SlideTemplateService(tikz.workspace, home, compile::drawFirstPage)
    val sessions = CopyOnWriteArrayList<SlideSession>()

    /** The slide each deck showed last, by the URL of its file, to open there again. */
    val shown = ConcurrentHashMap<String, Int>()
}

/** The first page of a document as a PNG 480 px wide. Null when it does not compile here. */
private fun SlideCompileService.drawFirstPage(file: Path, source: String): ByteArray? {
    val compiled = compile(file, source, SlideTex.plain(source), SlideScope.LAYER) as? SlideCompile.Done ?: return null
    return try {
        Loader.loadPDF(compiled.slides.pdf).use { pdf ->
            val scale = PREVIEW_WIDTH_PX / pdf.getPage(0).cropBox.width
            ByteArrayOutputStream().also { ImageIO.write(PDFRenderer(pdf).renderImage(0, scale), "png", it) }.toByteArray()
        }
    } catch (_: IOException) {
        null
    }
}

private const val PREVIEW_WIDTH_PX = 480f

@Service(Service.Level.PROJECT)
class SlideProjectService(project: Project) : Disposable {
    val services = run {
        val tikz = TikzProjectService.getInstance(project).services
        SlideServices(tikz, IdeSlideValues(project, tikz.workspace), Path.of(PathManager.getSystemPath(), "acadus", "slides"))
    }

    override fun dispose() = services.compile.dispose()

    companion object {
        fun getInstance(project: Project): SlideProjectService = project.service()
    }
}

/** The editor's three switches, kept for the whole IDE. */
object SlideSettingsStore {
    private const val PREFIX = "acadus.slides."

    fun load(): SlideMessages.Settings {
        val store = PropertiesComponent.getInstance()
        return SlideMessages.Settings(
            store.getBoolean(PREFIX + "snap", true),
            store.getBoolean(PREFIX + "grid", false),
            store.getBoolean(PREFIX + "notes", true),
        )
    }

    fun save(settings: SlideMessages.Settings) {
        val store = PropertiesComponent.getInstance()
        store.setValue(PREFIX + "snap", settings.snap, true)
        store.setValue(PREFIX + "grid", settings.grid, false)
        store.setValue(PREFIX + "notes", settings.notes, true)
    }
}
