package io.acadus.engine

import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import io.acadus.settings.AcadusConfig

/**
 * Finds the output-writing calls in a script of any supported language: Python through the Python
 * plugin's PSI when it is installed, the other languages by [LanguageArtifactDetector], which needs
 * no plugin.
 */
object ScriptOutputs {

    /** The language of [file] by extension, with `.m` read as MATLAB or Octave by the project's `acadus.languages.mPreference`. */
    fun languageOf(project: Project, file: VirtualFile): ScriptLanguage? =
        ScriptLanguage.forExtension(file.extension, mPreference(project))

    fun mPreference(project: Project): String =
        runCatching { project.service<AcadusConfig>().mPreference() }.getOrDefault(ScriptLanguage.M_MATLAB)

    /** Whether Acadus can look for outputs in a script with this extension in this IDE. Python needs the Python plugin. */
    fun supports(language: ScriptLanguage): Boolean =
        if (language == ScriptLanguage.PYTHON) PythonSupport.find() != null else language in LanguageArtifactDetector.SUPPORTED

    /** The candidates in [file]; empty when the language is not supported here. */
    fun detect(project: Project, file: VirtualFile): List<ArtifactCandidate> {
        val language = languageOf(project, file) ?: return emptyList()
        if (language == ScriptLanguage.PYTHON) return PythonSupport.find()?.candidatesInFile(project, file).orEmpty()
        val text = ReadAction.compute<String, Throwable> {
            com.intellij.openapi.fileEditor.FileDocumentManager.getInstance().getDocument(file)?.text
                ?: String(file.contentsToByteArray(), file.charset)
        }
        return LanguageArtifactDetector.detect(language, text)
    }
}
