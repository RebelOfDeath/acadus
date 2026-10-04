package com.jetbrains.acadus.adapters.kb

import java.io.File

/**
 * A scripted stand-in for the acadus-kb CLI: answers `--version`, `init`, `agent install`,
 * `sync --plan`, `add --plan`, and `serve web` (a tiny server with `/healthz`), and logs every
 * call's arguments, one JSON array per line, to [calls].
 */
class FakeAcadusKb(dir: File, version: String = "1.1.0") {

    val executable: File = File(dir, "acadus-kb")
    private val log = File(dir, "calls.log")

    init {
        executable.writeText(SCRIPT.replace("@VERSION@", version))
        executable.setExecutable(true)
    }

    fun calls(): List<String> = if (log.isFile) log.readLines() else emptyList()

    private companion object {
        val SCRIPT = """
#!/usr/bin/env python3
import json, pathlib, sys
here = pathlib.Path(__file__).resolve().parent
with (here / "calls.log").open("a") as f:
    f.write(json.dumps(sys.argv[1:]) + "\n")
args = sys.argv[1:]
if args == ["--version"]:
    print("acadus-kb @VERSION@")
    sys.exit(0)
if args and args[0] == "--kb":
    args = args[2:]
if args and args[0] == "-q":
    args = args[1:]
cmd = args[0]
if cmd == "init":
    root = pathlib.Path(args[1])
    root.mkdir(parents=True, exist_ok=True)
    name = args[args.index("--name") + 1]
    (root / "acadus-kb.toml").write_text('[kb]\nname = "%s"\n' % name)
    (root / "papers").mkdir(exist_ok=True)
    print(json.dumps({"status": "success", "root": str(root)}))
elif cmd == "agent":
    skill = pathlib.Path.cwd() / ".claude" / "skills" / "acadus-kb"
    skill.mkdir(parents=True, exist_ok=True)
    (skill / "SKILL.md").write_text("---\nname: acadus-kb\n---\n")
    print(json.dumps({"status": "success", "steps": ["copy the skill", "claude mcp add --scope local acadus-kb"]}))
elif cmd in ("sync", "add") and "--plan" in args:
    print(json.dumps({"status": "success", "plan": {"intake": 2, "cards_planned": 3, "estimated_cost_usd": 0.75}}))
elif cmd == "serve":
    from http.server import BaseHTTPRequestHandler, HTTPServer
    port = int(args[args.index("--port") + 1])
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200 if self.path == "/healthz" else 404)
            self.end_headers()
            self.wfile.write(b"ok")
        def log_message(self, *a):
            pass
    HTTPServer(("127.0.0.1", port), Handler).serve_forever()
else:
    print(json.dumps({"status": "failure", "reason": "unknown command " + cmd}))
    sys.exit(1)
""".trimStart()
    }
}
