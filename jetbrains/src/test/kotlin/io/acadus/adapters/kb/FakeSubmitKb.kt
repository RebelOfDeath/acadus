package io.acadus.adapters.kb

import java.io.File

/** The report fixture shared with acadus-kb's own tests and the TypeScript core. */
val SUBMIT_CHECK_FIXTURE = File("src/test/testData/submit-check/report.json")

/**
 * A scripted stand-in for `acadus-kb submit-check`, in its own directory. It lists two venues and prints the
 * shared report fixture with the manuscript's folder as the project. With [submitCheck] false it is an
 * acadus-kb without the command. Every call's arguments go to [calls], one JSON array per line.
 */
class FakeSubmitKb(private val dir: File, submitCheck: Boolean = true) {

    val executable: File = File(dir, "acadus-kb")

    init {
        File(dir, "report.json").writeText(SUBMIT_CHECK_FIXTURE.readText())
        executable.writeText(SCRIPT.replace("@HAS@", if (submitCheck) "True" else "False"))
        executable.setExecutable(true)
    }

    fun calls(): List<String> = File(dir, "calls.log").let { if (it.isFile) it.readLines() else emptyList() }

    /** The calls that ran a check or listed venues, not the `--version` and `--help` probes. */
    fun runs(): List<String> = calls().filter { "\"--json\"" in it }

    private companion object {
        val SCRIPT = """
#!/usr/bin/env python3
import json, pathlib, sys
here = pathlib.Path(__file__).resolve().parent
args = sys.argv[1:]
with (here / "calls.log").open("a") as f:
    f.write(json.dumps(args) + "\n")
if args == ["--version"]:
    print("acadus-kb 3.2.0")
    sys.exit(0)
if not @HAS@:
    print("acadus-kb: error: argument command: invalid choice: 'submit-check'", file=sys.stderr)
    sys.exit(2)
if args == ["submit-check", "--help"]:
    print("usage: acadus-kb submit-check [-h] [--venue ID] [--venues] file")
    sys.exit(0)
if "--venues" in args:
    venues = [{"id": "neurips-2026", "name": "NeurIPS 2026, main track submission", "year": 2026, "read": "2026-12-24", "old": True},
              {"id": "icml-2027", "name": "ICML 2027, submission", "year": 2027, "read": "2026-12-24", "old": False}]
    print(json.dumps({"status": "success", "venues": venues, "guess": "icml-2027"}))
    sys.exit(0)
tex = pathlib.Path(args[args.index("submit-check") + 1])
if "--venue=nope" in args:
    print("acadus-kb submit-check: no rules for the venue 'nope'", file=sys.stderr)
    sys.exit(2)
report = json.loads((here / "report.json").read_text())
report["project"] = str(tex.parent.parent if tex.parent.name == "paper" else tex.parent)
report["files"] = [tex.relative_to(report["project"]).as_posix()]
print(json.dumps(report))
sys.exit(1)
""".trimStart()
    }
}
