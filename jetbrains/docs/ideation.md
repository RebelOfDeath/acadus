# Ideas and results

An [acadus-kb](https://github.com/JetBrains-Research/acadus-kb) knowledge base can hold the ideas a
project is testing (its `ideation` extension) and the results that tested them. Acadus supplies the
other end of that link: a run of a producer, with the fingerprint that makes it checkable. This page
covers how a run reaches an idea version. The ideas themselves, their versions and statuses, and how
results are stored are in acadus-kb's own documentation under "Results" and "The run export format".

The link is optional. A project with no knowledge base, or a knowledge base without the ideation
extension, behaves as before.

## What each side keeps

| Acadus (the project) | acadus-kb (the knowledge base) |
|---|---|
| The run record in `.acadus/runs/`, with the run's id and its fingerprint as it stood right after the run | The idea, its versions, and its status |
| The `tests` declaration of a producer in the manifest | The result: its outcome, its statement, and a copy of what made the run checkable (script, inputs, hashes, commit) |
| The export of a run, `.acadus/exports/<run id>.json` | The status proposal a result earns, which a person approves |

Acadus never writes into the knowledge base and acadus-kb never reads the project. Each side holds
the other's id: the result cites the run as `acadus:<project>/<producer id>/<run id>`, and a
producer's `tests` names an idea version.

The outcome of a result and its statement are yours to write. Acadus does not infer them, and it
never changes an idea's status. acadus-kb files a proposal for that, and a person decides.

## Declaring what a producer tests

Add a `tests` list to a producer in `.acadus/manifest.yaml`:

```yaml
producers:
  - id: calibration
    script: scripts/calibration.py
    artifacts:
      - {id: calibration_error, kind: value, path: out/calibration.json, selector: "$.error"}
    tests:
      - idea: idea-trust-calibration-probe-k3x5q2
        version: 2
        kb: kb-01jb3k9x4q8m2r7t5v6w0y1z2a   # optional
```

`idea` is the idea's id in the knowledge base, `version` the version that the producer's runs test,
and `kb` the knowledge base's id as `acadus-kb id` prints it. With `kb`, acadus-kb refuses to record
a run in a different knowledge base by mistake. Without it, any knowledge base accepts the entry.
The declaration is optional: a producer without one exports an empty list, and you name the idea
version when you record the result.

A malformed entry is reported as a manifest problem and skipped, the same way the other manifest
fields are. The [manifest page](manifest.md#producer-fields) has the field rules.

## Exporting a run

Every run of a producer now writes its record with a `run_id` (the same as the file's name in
`.acadus/runs/`), and the fingerprint of that run: the hash of the inputs, the hash of each output
that was written, the full commit id, the time, and whether the working tree had uncommitted changes.
Exporting an earlier run stays true after the producer has run again, because the record keeps its own
fingerprint. A run recorded by an older version of Acadus has none of this and cannot be exported;
run the producer again.

To export a run, right-click it in the **Runs** tab and choose **Export Run for acadus-kb**, or let an
agent call `acadus_export_run`. The file is `.acadus/exports/<run id>.json` in the `acadus-run/1`
format, at most 1 MB. It holds:

- `project`: the IDE project's name (the folder name unless you renamed the project), with
  characters other than letters, digits, and `. _ : + -` replaced by `-`.
- `producer`: the id, the script, the inputs, and the artifacts, as the run record kept them.
- `run`: the run record's fields, with `in_git`, `timed_out`, and `cancelled`.
- `fingerprint`: as the graph's fingerprint, with the full commit. A project outside git has a null
  commit and `in_git: false`.
- `tests`: the producer's manifest declaration.

Every path in the file is relative to the project with forward slashes. A run whose script or
outputs are outside the project (a script registered by absolute path, for instance) is refused with
the reason, since acadus-kb needs paths that make sense in a clone of the project. A run with no
commit and a clean tree is refused too: commit once and run the producer again. A run that failed
is exported as it is (with its exit code); acadus-kb decides whether to accept it.

The graph's own fingerprints keep their seven-character commits. Only the run record and the export
use the full id.

## Recording a result

Record a result in the knowledge base with acadus-kb:

```sh
acadus-kb ideation result add --run .acadus/exports/calibration-2026-10-19T09-14-22-481.json \
    --outcome supports --statement "Calibration error fell by a third." \
    --tests idea-trust-calibration-probe-k3x5q2@2
```

`--tests` can be left out when the export's `tests` names exactly one idea version. acadus-kb checks
the export against its schema, that the idea has that version, and the fingerprint, then files a
status proposal.

An agent can do the same with `acadus_record_result(runId, outcome, statement, tests)`. The tool
exports the run, runs the command above against the project's knowledge base, and returns the result
id and acadus-kb's own answer, which includes the status proposal. It asks you first, unless MCP
brave mode is on, because it writes into the knowledge base. The knowledge base has to be a local
folder with the ideation extension enabled. For a command or a server connection, and for an
acadus-kb without `ideation`, the result has `supported: false` and a message that says why, and
nothing is written. Run the command where the knowledge base lives instead.

Agents should ask you for the outcome and the statement. They are findings, and a person owns them.
