"""Build hook: puts the acadus-kb agent skill into the wheel and the sdist.

The skill lives in the repository's Claude Code plugin, `claude/acadus-kb/skills/acadus-kb`, outside this
package. A build from a checkout reads it from there. The sdist carries a copy at `skills/acadus-kb`, and the
wheel built from that sdist reads the copy. The wheel installs it as `acadus_kb/assets/skills/acadus-kb`,
which `acadus-kb agent install` copies into an agent's skills folder."""
from __future__ import annotations

from pathlib import Path

from hatchling.builders.hooks.plugin.interface import BuildHookInterface

SKILL = "acadus-kb"


class SkillBuildHook(BuildHookInterface):
    PLUGIN_NAME = "custom"

    def initialize(self, version: str, build_data: dict) -> None:
        root = Path(self.root)
        candidates = [root / "skills" / SKILL, root.parent / "claude" / "acadus-kb" / "skills" / SKILL]
        source = next((c for c in candidates if (c / "SKILL.md").is_file()), None)
        if source is None:
            raise RuntimeError("the acadus-kb skill was not found in " + " or ".join(str(c) for c in candidates))
        target = f"skills/{SKILL}" if self.target_name == "sdist" else f"acadus_kb/assets/skills/{SKILL}"
        build_data["force_include"][str(source)] = target
