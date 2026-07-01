package com.jetbrains.acadus.startup

import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.startup.ProjectActivity
import com.intellij.openapi.vfs.VirtualFileManager
import com.jetbrains.acadus.engine.AcadusEvents
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.StalenessDetector

class AcadusStartupActivity : ProjectActivity {

    override suspend fun execute(project: Project) {
        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        val detector = project.service<StalenessDetector>()
        detector.recomputeAll()
        val stale = detector.allStale()

        project.messageBus.syncPublisher(AcadusEvents.TOPIC).graphRebuilt()
        if (stale.isNotEmpty()) {
            project.messageBus.syncPublisher(AcadusEvents.TOPIC).stalenessChanged(stale)
        }

        project.messageBus.connect().subscribe(
            VirtualFileManager.VFS_CHANGES,
            AcadusVfsListener(project)
        )
    }
}
