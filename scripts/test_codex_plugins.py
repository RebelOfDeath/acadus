"""Tests for sync-codex-plugins.py and the Codex plugins it writes. Run: python3 -m unittest discover -s scripts"""

import importlib.util
import io
import json
import re
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent

spec = importlib.util.spec_from_file_location("sync_codex_plugins", HERE / "sync-codex-plugins.py")
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)

# The rules of https://agent-plugins.org/schemas/1.0.0/plugin.schema.json and mcp.schema.json, checked here
# so the test needs no network and no jsonschema package.
PLUGIN_KEYS = {"$schema", "name", "version", "description", "author", "homepage", "repository", "license",
               "keywords", "extensions"}
NAME = re.compile(r"^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$")
STDIO_KEYS = {"type", "command", "args", "env", "cwd"}
HTTP_KEYS = {"type", "url", "headers"}


def run(argv):
    out, err = io.StringIO(), io.StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        code = sync.main(argv)
    return code, out.getvalue(), err.getvalue()


class SyncCodexPlugins(unittest.TestCase):
    def test_codex_is_current(self):
        code, out, err = run(["--check"])
        self.assertEqual(code, 0, err)
        self.assertIn("ok:", out)

    def test_a_substitution_that_no_longer_matches_fails(self):
        original = sync.SUBSTITUTIONS
        sync.SUBSTITUTIONS = original + [("acadus", "skills/acadus/SKILL.md", "text that is not there", "x")]
        try:
            code, _, err = run(["--check"])
        finally:
            sync.SUBSTITUTIONS = original
        self.assertEqual(code, 1)
        self.assertIn("no longer matches", err)

    def test_the_launcher_is_the_claude_one(self):
        self.assertEqual(
            (ROOT / "codex/acadus/bin/acadus-mcp.mjs").read_bytes(),
            (ROOT / "claude/acadus/bin/acadus-mcp.mjs").read_bytes(),
        )

    def test_codex_text_names_no_claude_command(self):
        for path in (ROOT / "codex").rglob("SKILL.md"):
            text = path.read_text(encoding="utf-8")
            self.assertNotRegex(text, r"/acadus:|\$ARGUMENTS|(^|\s)/(plugin|mcp)\b|Claude Code", path)

    def test_every_command_is_a_skill(self):
        for command in (ROOT / "claude/acadus/commands").glob("*.md"):
            skill = ROOT / "codex/acadus/skills" / command.stem / "SKILL.md"
            self.assertTrue(skill.is_file(), skill)
            self.assertTrue(skill.read_text(encoding="utf-8").startswith(f"---\nname: {command.stem}\n"))


class Manifests(unittest.TestCase):
    def plugins(self):
        return sorted(p for p in (ROOT / "codex").iterdir() if (p / "plugin.json").is_file())

    def test_plugin_json_follows_the_schema(self):
        self.assertEqual([p.name for p in self.plugins()], ["acadus", "acadus-exp", "acadus-kb", "overleaf"])
        for plugin in self.plugins():
            data = json.loads((plugin / "plugin.json").read_text(encoding="utf-8"))
            self.assertEqual(data["$schema"], sync.PLUGIN_SCHEMA)
            self.assertLessEqual(set(data), PLUGIN_KEYS, plugin.name)
            self.assertRegex(data["name"], NAME)
            self.assertEqual(data["name"], plugin.name)
            self.assertLessEqual(set(data["author"]), {"name", "email", "url"})
            self.assertTrue(all(isinstance(v, dict) for v in data["extensions"].values()))
            interface = data["extensions"]["com.openai"]["interface"]
            for key in ("displayName", "shortDescription", "developerName", "composerIcon", "logo"):
                self.assertTrue(interface[key], key)
            self.assertTrue((plugin / interface["logo"]).is_file())

    def test_mcp_json_follows_the_schema(self):
        for plugin in self.plugins():
            path = plugin / "mcp.json"
            if not path.is_file():
                continue
            data = json.loads(path.read_text(encoding="utf-8"))
            self.assertEqual(set(data), {"$schema", "mcpServers"})
            self.assertEqual(data["$schema"], sync.MCP_SCHEMA)
            for server in data["mcpServers"].values():
                if server["type"] == "stdio":
                    self.assertLessEqual(set(server), STDIO_KEYS)
                    self.assertNotIn("/", server["command"].removeprefix("./"))
                    self.assertFalse({"PLUGIN_ROOT", "PLUGIN_DATA"} & set(server.get("env", {})))
                else:
                    self.assertEqual(server["type"], "streamable-http")
                    self.assertLessEqual(set(server), HTTP_KEYS)
                    self.assertTrue(server["url"].startswith("https://"))

    def test_marketplace_lists_every_plugin(self):
        market = json.loads((ROOT / ".agents/plugins/marketplace.json").read_text(encoding="utf-8"))
        self.assertEqual(market["name"], "acadus")
        for entry in market["plugins"]:
            self.assertTrue((ROOT / entry["source"]["path"] / "plugin.json").is_file(), entry["name"])
        self.assertEqual(sorted(e["name"] for e in market["plugins"]), [p.name for p in self.plugins()])


if __name__ == "__main__":
    unittest.main()
