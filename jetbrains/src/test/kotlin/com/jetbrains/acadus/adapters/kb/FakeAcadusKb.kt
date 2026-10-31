package com.jetbrains.acadus.adapters.kb

import java.io.File

/**
 * A scripted stand-in for the acadus-kb CLI: answers `--version`, `init`, `agent install`,
 * `sync --plan`, `add --plan`, `kind show`, `upstreams`, `pull`, `contribute`, and `serve web`
 * (a tiny server with `/healthz`). Every call's arguments go to [calls], one JSON array per line,
 * and every call's access-token environment variables (names starting with `ACADUS_PAT_`) go to
 * [environments], so a test can assert that a token reached the process through its environment
 * and never through its arguments.
 *
 * [contribute] switches the `contribute` command on, as in a build that has it. [ideation] does the
 * same for `ideation` (on by default); its `result add` reads the `--run` export, answers with a
 * result id and a status proposal as acadus-kb does, and fails when the statement contains FAIL (and
 * with acadus-kb's "unknown run export format" for an `acadus-run/2` file unless [runExport2]). `pull` behaves as
 * the file `pull-mode` in the tool directory says: `ok` (default), `stale401` (the server refused
 * the token), or `offline`. An `[[upstreams]]` entry named `reject-me` makes `upstreams` fail, to
 * exercise the plugin undoing a change acadus-kb will not read.
 */
class FakeAcadusKb(private val dir: File, version: String = "1.1.0", contribute: Boolean = false, ideation: Boolean = true, runExport2: Boolean = true, experimentBundle: Boolean = true, sessionSeed: Boolean = false, readOnlyMcp: Boolean = false) {

    val executable: File = File(dir, "acadus-kb")
    private val log = File(dir, "calls.log")
    private val envLog = File(dir, "env.log")

    init {
        executable.writeText(SCRIPT.replace("@VERSION@", version).replace("@CONTRIBUTE@", if (contribute) "True" else "False").replace("@IDEATION@", if (ideation) "True" else "False").replace("@EXPORT2@", if (runExport2) "True" else "False").replace("@BUNDLE@", if (experimentBundle) "True" else "False").replace("@SEED@", if (sessionSeed) "True" else "False").replace("@READONLY@", if (readOnlyMcp) "True" else "False"))
        executable.setExecutable(true)
    }

    fun calls(): List<String> = if (log.isFile) log.readLines() else emptyList()

    /** One JSON object per call: the call's token variables, name to value. */
    fun environments(): List<String> = if (envLog.isFile) envLog.readLines() else emptyList()

    /** The `--statement` of the last `ideation result add`, as the fake's parser read it. */
    fun lastStatement(): String? = File(dir, "statement.log").takeIf { it.isFile }?.readText()

    /** The `format` of each run export `result add` was given, oldest first. */
    fun exportFormats(): List<String> = File(dir, "formats.log").let { if (it.isFile) it.readLines() else emptyList() }

    /** The `--experiment` bundle path of each `result add` that carried one, oldest first. */
    fun experimentBundles(): List<String> = File(dir, "bundles.log").let { if (it.isFile) it.readLines() else emptyList() }

    /** How many `--run` exports each `result add` was given, oldest first. */
    fun runCounts(): List<Int> = File(dir, "runcounts.log").let { if (it.isFile) it.readLines().map { l -> l.toInt() } else emptyList() }

    /** One JSON object per `ideation suggest` or `propose-edit` call: `{command, args}`, the values as `--flag=value`. */
    fun proposalCalls(): List<String> = File(dir, "proposals.log").let { if (it.isFile) it.readLines() else emptyList() }

    /** What `ideation trajectory IDEA` answers for the idea named in [json]'s `idea.id` (any other idea: no such idea). */
    fun setTrajectory(json: String) = File(dir, "trajectory.json").writeText(json)

    /** What `ideation result show` answers, whatever the id. */
    fun setResultShow(json: String) = File(dir, "result-show.json").writeText(json)

    /** One JSON array per `ideation session new` call. */
    fun sessionCalls(): List<String> = File(dir, "sessions.log").let { if (it.isFile) it.readLines() else emptyList() }

    /** One JSON array per `ideation say` call that was not a `--plan`: a turn, which a real acadus-kb pays a model for. */
    fun sayCalls(): List<String> = File(dir, "says.log").let { if (it.isFile) it.readLines() else emptyList() }

    fun pullMode(mode: String) = File(dir, "pull-mode").writeText(mode)

    /**
     * A `via` script that stands in for `docker exec -i NAME` or `ssh HOST`: it drops the
     * `acadus-kb` word the plugin appends and runs this fake, logging what it was asked to run
     * in `via.log`. Use `listOf(via.path)` as the command prefix.
     */
    fun via(): File {
        val via = File(dir, "via")
        via.writeText("#!/bin/sh\necho \"\$@\" >> \"${dir.path}/via.log\"\nshift\nexec \"${executable.path}\" \"\$@\"\n")
        via.setExecutable(true)
        return via
    }

    fun viaCalls(): List<String> = File(dir, "via.log").let { if (it.isFile) it.readLines() else emptyList() }

    private companion object {
        val SCRIPT = """
#!/usr/bin/env python3
import json, os, pathlib, re, sys
here = pathlib.Path(__file__).resolve().parent
with (here / "calls.log").open("a") as f:
    f.write(json.dumps(sys.argv[1:]) + "\n")
with (here / "env.log").open("a") as f:
    f.write(json.dumps({k: v for k, v in os.environ.items() if k.startswith("ACADUS_PAT_")}) + "\n")
args = sys.argv[1:]
if args == ["--version"]:
    print("acadus-kb @VERSION@")
    sys.exit(0)
if len(args) == 2 and args[1] == "--help":
    if args[0] == "contribute" and not @CONTRIBUTE@:
        print("usage: acadus-kb [-h] ...\nacadus-kb: error: argument command: invalid choice: 'contribute'", file=sys.stderr)
        sys.exit(2)
    if args[0] == "ideation" and not @IDEATION@:
        print("usage: acadus-kb [-h] ...\nacadus-kb: error: argument command: invalid choice: 'ideation'", file=sys.stderr)
        sys.exit(2)
    print("usage: acadus-kb " + args[0] + (" [--read-only]" if args[0] == "serve" and @READONLY@ else ""))
    sys.exit(0)
if args[:3] == ["ideation", "session", "new"] and args[-1:] == ["--help"]:
    print("usage: acadus-kb ideation session new [-h] [-q] [--title TITLE]" + (" [--seed TEXT]" if @SEED@ else "") + " [--group] [--user EMAIL]")
    sys.exit(0)
kb = None
if args and args[0] == "--kb":
    kb = pathlib.Path(args[1])
    args = args[2:]
if args and args[0] == "-q":
    args = args[1:]
cmd = args[0]

def upstreams():
    if kb is None or not (kb / "acadus-kb.toml").is_file():
        return []
    text = (kb / "acadus-kb.toml").read_text()
    out = []
    for block in text.split("[[upstreams]]")[1:]:
        block = re.split(r"\n\[", block)[0]
        entry = {}
        for m in re.finditer(r'^(\w+)\s*=\s*"([^"]*)"', block, re.M):
            entry[m.group(1)] = m.group(2)
        out.append(entry)
    return out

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
elif cmd == "kind":
    print(json.dumps({"status": "success", "kind": "personal"}))
elif cmd in ("sync", "add") and "--plan" in args:
    print(json.dumps({"status": "success", "plan": {"intake": 2, "cards_planned": 3, "estimated_cost_usd": 0.75}}))
elif cmd == "upstreams":
    ups = upstreams()
    if any(u.get("name") == "reject-me" for u in ups):
        print(json.dumps({"status": "failure", "reason": "upstreams entry 1: the name reject-me is not accepted"}))
        sys.exit(1)
    print(json.dumps({"status": "success", "upstreams": [{"name": u.get("name"), "source": u.get("url") or u.get("path")} for u in ups]}))
elif cmd == "pull":
    mode = (here / "pull-mode").read_text().strip() if (here / "pull-mode").is_file() else "ok"
    wanted = args[1] if len(args) > 1 else None
    results = []
    for u in upstreams():
        if wanted and u.get("name") != wanted:
            continue
        env = u.get("token_env")
        if mode == "ok" and u.get("url") and env and not os.environ.get(env):
            results.append({"name": u["name"], "status": "failed", "reason": "the environment variable %s is not set" % env})
        elif mode == "stale401":
            results.append({"name": u["name"], "status": "stale", "reason": "127.0.0.1:1 answered 401 (the token is not accepted or cannot read this knowledge base)"})
        elif mode == "offline":
            results.append({"name": u["name"], "status": "offline", "reason": "offline: the network is switched off"})
        else:
            results.append({"name": u["name"], "status": "pulled", "papers": 3, "concepts": 2})
    ok = all(r["status"] == "pulled" for r in results)
    print(json.dumps({"status": "success" if ok else "partial", "upstreams": results, "pruned": []}))
    sys.exit(0 if ok else 1)
elif cmd == "contribute":
    print(json.dumps({"status": "success", "message": "filed contribute-paper proposal in " + args[args.index("--to") + 1]}))
elif cmd == "ideation" and args[1:3] == ["result", "add"]:
    # argparse takes `--name=value` and `--name value`; a value that starts with "-" only works in the first form.
    def opt(name):
        for i, a in enumerate(args):
            if a.startswith(name + "="):
                return a[len(name) + 1:]
            if a == name:
                if i + 1 >= len(args) or args[i + 1].startswith("-"):
                    print(json.dumps({"status": "failure", "reason": "argument %s: expected one argument" % name}))
                    sys.exit(2)
                return args[i + 1]
        return None
    bundle_args = [a for a in args if a.startswith("--experiment")]
    if bundle_args and not @BUNDLE@:
        print("usage: acadus-kb ideation result add [-h]\nacadus-kb ideation result add: error: unrecognized arguments: " + " ".join(bundle_args), file=sys.stderr)
        sys.exit(2)
    if bundle_args:
        with (here / "bundles.log").open("a") as f:
            f.write(bundle_args[0].split("=", 1)[1] + "\n")
    with (here / "runcounts.log").open("a") as f:
        f.write(str(len([a for a in args if a.startswith("--run")])) + "\n")
    export = json.loads(pathlib.Path(opt("--run")).read_text())
    with (here / "formats.log").open("a") as f:
        f.write(export.get("format", "") + "\n")
    if export.get("format") == "acadus-run/2" and not @EXPORT2@:
        print(json.dumps({"status": "failure", "error": "unknown run export format 'acadus-run/2'; this acadus-kb reads 'acadus-run/1'"}))
        sys.exit(1)
    if "FAIL" in opt("--statement"):
        print(json.dumps({"status": "failure", "reason": "result add: the run did not pass"}))
        sys.exit(1)
    tests = opt("--tests") or "%s@%d" % (export["tests"][0]["idea"], export["tests"][0]["version"])
    pathlib.Path(here / "statement.log").write_text(opt("--statement"))
    print(json.dumps({"status": "success", "result": {"id": "result-fake-nk2cvj", "outcome": opt("--outcome"), "tests_ref": tests, "runs": len([a for a in args if a.startswith("--run")])},
                      "status_proposal": {"filed": True, "proposal": "prop-1", "previous": "draft", "status": "tested"}}))
elif cmd == "ideation" and args[1] == "show":
    if "missing" in args[2]:
        print(json.dumps({"status": "failure", "error": "no idea %s" % args[2]}))
        sys.exit(1)
    print(json.dumps({"status": "success", "kind": "idea", "id": args[2],
        "frontmatter": {"idea_id": args[2], "type": "hypothesis", "title": "Trust probe", "statement": "Developers calibrate trust better when uncertainty is shown.", "status": "active", "version": 2},
        "current": {"version": 2, "type": "hypothesis", "statement": "Developers calibrate trust better when uncertainty is shown."},
        "grounding": [{"target": "lovelace2024trust-5nqmw5#c3", "relation": "supports", "evidence": "showing uncertainty improved calibration"}],
        "ref": "acadus-kb:kb-3vw0f207sqhmnf7wbj3bk3fda8/%s@2" % args[2]}))
elif cmd == "ideation" and args[1] == "trajectory":
    custom = here / "trajectory.json"
    if custom.is_file():
        body = json.loads(custom.read_text())
        if body["idea"]["id"] != args[2]:
            print(json.dumps({"status": "failure", "error": "no idea %r" % args[2]}))
            sys.exit(1)
        print(json.dumps(body))
    else:
        print(json.dumps({"status": "success", "events": [{"at": "2026-10-01T10:00:00Z", "kind": "version", "version": 1, "statement": "First statement"}, {"at": "2026-10-02T10:00:00Z", "kind": "version", "version": 2, "statement": "Second statement"}]}))
elif cmd == "ideation" and args[1:3] == ["result", "show"]:
    shown = here / "result-show.json"
    if shown.is_file():
        print(shown.read_text().strip())
    else:
        print(json.dumps({"status": "failure", "error": "no result %r" % args[3]}))
        sys.exit(1)
elif cmd == "ideation" and args[1:3] == ["session", "new"]:
    with (here / "sessions.log").open("a") as f:
        f.write(json.dumps(args[3:]) + "\n")
    title = [a for a in args if a.startswith("--title=")]
    if "NOSESSION" in json.dumps(args):
        print(json.dumps({"status": "failure", "reason": "a group session needs a shared knowledge base"}))
        sys.exit(1)
    print(json.dumps({"status": "success", "session": "session-20261031-fake01", "title": title[0].split("=", 1)[1] if title else "", "kind": "chat"}))
elif cmd == "ideation" and args[1] == "say":
    if "--plan" in args:
        print(json.dumps({"status": "success", "plan": True, "session": args[3], "estimate": {"reply_usd": 0.0521, "extract_usd": 0.0128, "total_usd": 0.0649}, "turn_budget_usd": 0.5}))
    else:
        with (here / "says.log").open("a") as f:
            f.write(json.dumps(args[2:]) + "\n")
        if "FAILSAY" in json.dumps(args):
            print(json.dumps({"status": "failure", "reason": "the model did not answer"}))
            sys.exit(1)
        print(json.dumps({"status": "success", "session": args[2], "reply": "ok"}))
elif cmd == "ideation" and args[1] == "list":
    print(json.dumps({"status": "success", "ideas": [{"id": "idea-trust-probe-l5hip2", "type": "hypothesis", "status": "active", "version": 2, "title": "Trust probe"}], "total": 1}))
elif cmd == "ideation" and args[1] in ("suggest", "propose-edit"):
    def opt(name):
        for a in args:
            if a.startswith(name + "="):
                return a[len(name) + 1:]
        return ""
    kind = "ideation-suggest" if args[1] == "suggest" else "ideation-edit"
    with (here / "proposals.log").open("a") as f:
        f.write(json.dumps({"command": args[1], "args": args[2:]}) + "\n")
    blob = json.dumps(args)
    if "NOUSER" in blob and not opt("--user"):
        print(json.dumps({"status": "failure", "reason": "who is acting? pass --user EMAIL or set ACADUS_USER (this knowledge base has no git user.email)"}))
        sys.exit(1)
    if "BROKEN" in blob:
        print(json.dumps({"status": "failure", "error": "the idea moved to a later version"}))
        sys.exit(1)
    n = sum(1 for _ in (here / "proposals.log").open())
    if "DUP" in blob:
        print(json.dumps({"status": "success", "filed": False, "note": "dropped before"}))
    else:
        print(json.dumps({"status": "success", "proposal": "2026-10-31-%s-p%d" % (kind, n), "filed": True}))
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
