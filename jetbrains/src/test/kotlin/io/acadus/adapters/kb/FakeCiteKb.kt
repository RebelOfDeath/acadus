package io.acadus.adapters.kb

import java.io.File

/**
 * A scripted stand-in for `acadus-kb cite-check`, in its own directory so a test can set the executable
 * without the larger [FakeAcadusKb]. It answers `--version` and `cite-check --help`, and `cite-check FILE --json`
 * according to [mode]: `clean` (exit 0), `issues` (a mismatch and a not_found, exit 1), `usage` (a message on
 * stderr, exit 2), `garbage` (no JSON, exit 0), or `sleep` (writes `started` then waits a minute, for cancelling).
 * Every call's arguments go to [calls], one JSON array per line.
 */
class FakeCiteKb(private val dir: File, version: String = "3.0.0", citeCheck: Boolean = true) {

    val executable: File = File(dir, "acadus-kb")

    init {
        executable.writeText(SCRIPT.replace("@VERSION@", version).replace("@CITE@", if (citeCheck) "True" else "False"))
        executable.setExecutable(true)
        mode("clean")
    }

    fun mode(mode: String) = File(dir, "mode").writeText(mode)

    fun calls(): List<String> = File(dir, "calls.log").let { if (it.isFile) it.readLines() else emptyList() }

    /** The calls that ran a check, not the `--version` and `--help` probes. */
    fun checks(): List<String> = calls().filter { "\"cite-check\"" in it && "\"--json\"" in it }

    fun started(): Boolean = File(dir, "started").isFile

    private companion object {
        val SCRIPT = """
#!/usr/bin/env python3
import json, pathlib, sys, time
here = pathlib.Path(__file__).resolve().parent
args = sys.argv[1:]
with (here / "calls.log").open("a") as f:
    f.write(json.dumps(args) + "\n")
if args == ["--version"]:
    print("acadus-kb @VERSION@")
    sys.exit(0)
if args == ["cite-check", "--help"]:
    if not @CITE@:
        print("usage: acadus-kb [-h] ...\nacadus-kb: error: argument command: invalid choice: 'cite-check'", file=sys.stderr)
        sys.exit(2)
    print("usage: acadus-kb cite-check [-h] [-q] [--json] [--offline] [--timeout S] [--only KEY [KEY ...]] file")
    sys.exit(0)
if args and args[0] == "--kb":
    args = args[2:]
if args and args[0] == "-q":
    args = args[1:]
assert args[0] == "cite-check", args
mode = (here / "mode").read_text().strip()
bib = pathlib.Path(args[1])
if mode == "usage" or not bib.is_file():
    print("acadus-kb cite-check: no such file: " + args[1], file=sys.stderr)
    sys.exit(2)
if mode == "garbage":
    print("something unexpected")
    sys.exit(0)
if mode == "sleep":
    (here / "started").write_text("1")
    time.sleep(60)
entries = [
    {"key": "smith2020study", "type": "article", "status": "verified", "reason": "found by its DOI in Crossref", "differences": [], "found": {"title": "A study"}, "kb": {"in_kb": True, "paper_id": "smith2020study-abc123"}},
]
if mode == "issues":
    entries += [
        {"key": "lee2019wrong", "type": "article", "status": "mismatch", "reason": "found by its DOI in Crossref, but the year differ",
         "differences": [{"field": "year", "bib": "2018", "found": 2019}, {"field": "authors", "bib": ["Lee, A."], "found": ["Park, B."]}], "found": {"title": "Wrong year"}, "kb": None},
        {"key": "ghost2021", "type": "inproceedings", "status": "not_found", "reason": "No record in OpenAlex or Crossref matches the title, an author, and the year",
         "differences": [], "found": None, "closest": {"title": "A ghostly paper", "year": 2020, "source": "openalex", "similarity": 0.71}, "kb": None},
    ]
verified = sum(1 for e in entries if e["status"] == "verified")
report = {"status": "issues" if mode == "issues" else "success", "file": args[1], "offline": "--offline" in args,
          "knowledge_base": None, "summary": {"total": len(entries), "verified": verified, "mismatch": 1 if mode == "issues" else 0,
          "not_found": 1 if mode == "issues" else 0, "skipped": 0, "in_kb": None, "lookup_errors": 0, "offline_misses": 0}, "entries": entries}
print(json.dumps(report))
sys.exit(1 if mode == "issues" else 0)
""".trimStart()
    }
}
