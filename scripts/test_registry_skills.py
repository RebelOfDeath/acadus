"""Tests for sync-registry-skills.py. Run: python3 -m unittest discover -s scripts"""

import importlib.util
import re
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent

spec = importlib.util.spec_from_file_location("sync_registry_skills", HERE / "sync-registry-skills.py")
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)


class RegistrySkills(unittest.TestCase):
    def test_every_copy_is_current(self):
        wanted = sync.outputs()
        for path, data in wanted.items():
            self.assertTrue(path.is_file(), path)
            self.assertEqual(path.read_bytes(), data, f"run {sync.__file__}")
        self.assertEqual(sync.extra(wanted), [])

    def test_every_skill_of_the_plugin_is_offered(self):
        """The `acadus` skill is left out: Initialize writes a project's own copy."""
        plugin = {p.name for p in sync.SOURCE.iterdir() if (p / "SKILL.md").is_file()}
        self.assertEqual(plugin - {"acadus"}, set(sync.SKILLS))

    def test_both_registries_have_the_same_entries(self):
        kotlin = (sync.ROOT / "jetbrains/src/main/kotlin/io/acadus/engine/SkillRegistry.kt").read_text("utf-8")
        typescript = (sync.ROOT / "vscode/packages/core/src/skills/SkillRegistry.ts").read_text("utf-8")
        ids = [*sync.OWN, *sync.SKILLS]
        self.assertEqual(re.findall(r'^\s+id = "([^"]+)"', kotlin, re.M), ids)
        self.assertEqual(re.findall(r"^\s+id: '([^']+)'", typescript, re.M), ids)

    def test_the_scripts_a_skill_names_are_copied(self):
        for skill in sync.SKILLS:
            text = (sync.SOURCE / skill / "SKILL.md").read_text("utf-8")
            for name in re.findall(r"<folder of this skill>/(\S+)", text):
                self.assertIn(name, sync.files_of(skill))


if __name__ == "__main__":
    unittest.main()
