"""Opens the example and captures the main surfaces, for review (not for the docs)."""
import sys, time
from ide import IDE
out = sys.argv[1] if len(sys.argv) > 1 else "/tmp/audit"
ide = IDE()
ide.wait_until("return com.intellij.openapi.project.ProjectManager.getInstance().getOpenProjects().length == 1", timeout=180)
ide.wait_smart()
ide.frame_size(1600, 1000)
ide.expire_notifications()
ide.hide_all_tool_windows()
ide.close_all_editors()
ide.open_file("paper/main.tex", line=60)
ide.tool_window("Acadus")
time.sleep(6)
ide.hide_trial_button()
for i, name in enumerate(["overview", "provenance", "issues", "runs", "zotero"]):
    ide.later(f"""var cm = com.intellij.openapi.wm.ToolWindowManager.getInstance({ide.PROJECT}).getToolWindow("Acadus").getContentManager()
                  cm.setSelectedContent(cm.getContent({i}))""")
    time.sleep(2.5)
    ide.shot(f"{out}/20-{name}.png")
print("done")
