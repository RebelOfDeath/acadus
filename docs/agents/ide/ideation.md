---
title: Ideas and results in the IDE
order: 80
description: How a run in PyCharm or VS Code reaches an acadus-kb idea version, covering the tests declaration, run export, recording a result, the idea trajectory and discussing a result.
section: IDE plugins
---

An acadus-kb knowledge base with the ideation extension holds the ideas a project is testing and the results that tested them. The idea format, versions, statuses, result storage and the command line are described in [Ideation](../kb/ideation.md). The IDE supplies the other end of the link: a run of a producer, with the fingerprint that makes it checkable. This page covers how a run reaches an idea version, and how the IDE shows an idea's history.

The link is optional. A project with no knowledge base, or one without the ideation extension, behaves as before.

## What each side keeps

| Acadus (the project) | acadus-kb (the knowledge base) |
|---|---|
| The run record in `.acadus/runs/`, with the run's id and its fingerprint as it stood right after the run | The idea, its versions and its status |
| The `tests` declaration of a producer in the manifest, copied into each run record when the run starts | The result: its outcome, its statement and a copy of what made the run checkable (script, inputs, hashes, commit) |
| The export of a run, `.acadus/exports/<run id>.json` | The status proposal a result earns, which a person approves |

Acadus never writes into the knowledge base itself, and acadus-kb never reads the project. Recording a result runs the `acadus-kb` program on the exported file. Each side holds the other's id: the result cites the run as `acadus:<project>/<producer id>/<run id>`, and a producer's `tests` names an idea version.

The outcome of a result and its statement are yours to write. Acadus does not infer them and never changes an idea's status. acadus-kb files a proposal for that, and a person decides.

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

`idea` is the idea's id in the knowledge base. `version` is the version the producer's runs test. `kb` is the knowledge base's id as `acadus-kb id` prints it, and with it acadus-kb refuses to record a run in a different knowledge base by mistake. The declaration is optional. A producer without one exports an empty list, and you name the idea version when you record the result. A malformed entry is reported as a manifest problem and skipped, like other manifest fields. The field rules are in [Manifest](../manuscript/manifest.md#producer-fields).

## Exporting a run

Every run of a producer writes a record with a `run_id` (the file name in `.acadus/runs/`) and the fingerprint of that run. The fingerprint holds the hash of the inputs, the hash of each output the run wrote, the full commit id and whether the tree was dirty, the hashes of the exact stdout and stderr, the run's lifecycle states, the time, and the `tests` declaration as the manifest had it at that moment. The fields are in [Run format](../exp/run-format.md) and the freshness rules in [Concepts](../manuscript/concepts.md).

A tree counts as dirty when a tracked file has uncommitted changes. It also counts as dirty when the script, a declared input or a file named in `args` is untracked, ignored by git or changed, since the run used code that no commit holds. Other untracked files, such as the outputs, do not count. Runs of one producer take turns, so two runs never read each other's half-written outputs.

Exporting an earlier run stays true after the producer or manifest has changed, because the export is built from the record alone. A run recorded by an older Acadus lacks the fingerprint and cannot be exported. Run the producer again.

To export a run, right-click it in the **Runs** tab (PyCharm) or **Runs** view (VS Code) and choose **Export Run for acadus-kb**, or use the VS Code command `acadus.exportRun`, which asks for a run. An agent calls `acadus_export_run`. VS Code shows a notification with the file name, or "Run not exported" with the reason. The file is `.acadus/exports/<run id>.json` in the `acadus-run/2` format, at most 1,000,000 bytes (acadus-kb's limit), written atomically. `acadus-run/2` is a superset of `acadus-run/1`. acadus-exp owns the format and exports the same file for its own runs. See [Run format](../exp/run-format.md) for every field. `acadus_export_run` takes `format: "acadus-run/1"` for an acadus-kb that does not read `/2` yet.

`.acadus/exports/` is local, like `.acadus/runs/`. A project made by Acadus ignores it in git. In an existing project add the line `.acadus/exports/` to `.gitignore`. See [The .acadus folder](../project/acadus-folder.md).

The export holds the project name (the manifest's top-level `project:` or the folder name, with characters other than letters, digits and `. _ : + -` replaced by `-`), the producer, the run record's fields without the interpreter path (which belongs to one machine), the fingerprint and `tests`. Every path is relative to the project with forward slashes. A value that is absent is left out. The one `null` is `producedAtCommit` outside git or before the first commit.

An export is refused, with a reason, when:

- the run has not finished (`queued`, `running` or `lost`). A run that failed or was cancelled is exported as it is, with its exit code, and acadus-kb decides whether to accept it;
- the run's script or outputs are outside the project, since acadus-kb needs paths that make sense in a clone;
- no script is recorded for the run;
- there is no commit and the tree is clean: commit once and run the producer again.

Each refusal has a stable code, the same in acadus-exp: `invalid-name`, `not-finished`, `no-fingerprint`, `inputs-hash-too-long`, `path-invalid`, `path-absolute`, `path-escapes`, `too-many-artifacts`, `too-many-inputs`, `no-script`, `no-commit-clean-tree`, `bad-commit`, `too-many-tests` and `too-large`. The IDE shows the message. The code is on the error for tools.

The graph's own fingerprints keep seven-character commits. Only the run record and the export use the full id.

## Recording a result

Record a result in the knowledge base with acadus-kb:

```sh
acadus-kb ideation result add --run .acadus/exports/calibration-2026-10-19T09-14-22-481.json \
    --outcome supports --statement "Calibration error fell by a third." \
    --tests idea-trust-calibration-probe-k3x5q2@2
```

`--tests` takes the short form above or `acadus-kb:<kb id>/<idea id>@<n>`, and can be left out when the export's `tests` names exactly one idea version. acadus-kb checks the export against its schema, that the idea has that version, and the fingerprint, then files a status proposal.

An agent does the same with `acadus_record_result(runId, outcome, statement, tests)`. The tool exports the run, runs the command against the project's knowledge base, and returns the result id and acadus-kb's own answer, which includes the status proposal. In VS Code the **Record Result** form and in PyCharm a dialog do the same for a person. An experiment is recorded as one result that cites every finished run ([Experiments in the IDE](experiments.md#recording-an-experiment-as-a-result)).

The tool exports `acadus-run/2`. An acadus-kb from before it reads `/2` answers that it does not know the format, and the tool then exports `acadus-run/1` and tries once more. It does not read `acadus-kb --version` first, because a build can carry a version number before it has every format of that release. The result says in `exportFormat` which one acadus-kb accepted. Any other failure is reported as it is.

The tool asks first, unless brave mode is on (see [MCP tools](mcp-tools.md#calling-conventions)), because it writes into the knowledge base. The prompt names the idea version the result will test and says that a status proposal will be filed for a person to decide. Acadus passes each value as `--flag=value`, so a statement that starts with `-` reaches acadus-kb intact.

The knowledge base has to be a local folder with the ideation extension enabled. For a command or server connection, and for an acadus-kb without `ideation`, the result has `supported: false` and a message that says why, and nothing is written. Run the command where the knowledge base lives instead. Agents should ask you for the outcome and the statement, which are findings that a person owns.

![The idea trajectory in VS Code](../../images/vscode/kb/trajectory-light.png)

## The idea trajectory

An idea's trajectory is one timeline that joins what acadus-kb knows with what the project holds, by the idea's id and version. Open it in one of these ways:

| | PyCharm | VS Code |
|---|---|---|
| Command | **Tools > Acadus > Idea Trajectory** (`Acadus.Trajectory.Show`) | **Acadus: Idea Trajectory...** |
| On a plan, implementation record or experiment file | Takes the idea from the file. Otherwise it lists the knowledge base's ideas | Same, with a quick pick |
| Knowledge base tab | The **Trajectory** button (the idea on screen, else the list) | Same |
| From the file | The banner of a plan or implementation record, the Project view context menu (`Acadus.Trajectory.ShowForFile`), the Experiments tab context menu | The CodeLens line above a plan or implementation record, **Idea Trajectory** in the Explorer or editor tab context menu, the context menu of an experiment |
| Agent | `acadus_idea_trajectory` | `acadus_idea_trajectory` |
| Shown as | A closeable tab of the Acadus tool window, one per idea | An editor tab (a webview), one per idea. Opening the same idea again replaces its tab |

| Kind | From | Dated at |
|---|---|---|
| `version`, `grounding`, `session`, `related-idea`, `status` | acadus-kb's `ideation trajectory` | The time acadus-kb gives |
| `plan` | `.acadus/plans/<id>.md` whose `idea` is this one | The plan's `created_at` |
| `code` | The implementation record in `.acadus/implementations/`, and acadus-kb's `code` event for the same implementation id | The record's `created_at` |
| `experiment` | `.acadus/experiments/<id>.yaml` whose `tests` names the idea | The start of its last invocation, else its first run, else the file's time |
| `run` | A run record whose `tests` names the idea, an experiment's aggregate record included | The record's `timestamp` |
| `result` | acadus-kb | The time acadus-kb gives |

Rules of the join:

- One event per thing. An implementation seen on both sides is one `code` event, dated by the project's record (acadus-kb can only date it at the earliest run it cites) and enriched with the knowledge base's commit ranges, results and run count. An experiment that a result names and a run that a result cites keep their project event and gain the knowledge base side. The row says **Both** and names the result. A run only the knowledge base knows about stays inside its result.
- Events sort by instant, parsed as instants (`...:09.875Z` is after `...:09Z`). Events at the same instant follow the order `version`, `grounding`, `session`, `related-idea`, `plan`, `code`, `experiment`, `run`, `result`, `status`. An event whose time does not parse sorts last. A result sorts after the runs it cites and after the runs of the experiment it records, since acadus-kb dates it to the second. The time shown stays the one acadus-kb gave.
- Without a usable knowledge base (none connected, a server connection, or an acadus-kb without `ideation`) only the project's side is shown, with a note that says why. For an idea the project has never seen only acadus-kb's side is shown. An idea neither side knows is an error.
- A VS Code time that comes from a plan's front matter shows as written in the file. The order of events is the same.

Filters by kind and by idea version are above the table (events that name no version always stay). Double-click or Enter opens the first target of a row, and the context menu lists every target: the paper of a claim or a concept in the knowledge base tab, a session, a result, a plan, a record or an experiment file, the experiment in the Experiments tab, a run's logs, or the diff of a commit range. A grounding target that is neither a claim nor a paper opens a concept page, so a challenge slug may land on a missing page.

`acadus_idea_trajectory(ideaId, kinds, version, limit, open)` returns the same events with `seenIn` and `targets`, `notes`, and the number of events before the filters. It reads only. With `open` it also opens the tab. See [MCP tools](mcp-tools.md#idea-trajectory).

## Discussing a result

After a result is recorded, from the Experiments tab or by an agent (`acadus_record_result`, `acadus_record_experiment_result`), Acadus offers **Discuss this result**. In VS Code **Acadus: Discuss Result...** asks for the id of a result, for example `result-triage-cut-latency-q7m2xa`, and runs the same flow. It is in the Command Palette while the project has a knowledge base that is not a server connection.

The flow starts an ideation session in the knowledge base (`acadus-kb ideation session new`, which calls no model and costs nothing, and which every reader of the knowledge base can see) and opens it in the knowledge base tab. The seed is the result's statement, its outcome, the idea version tested with its statement, and the experiment's aggregate when there is one.

acadus-kb has no way to store an opening context with a new session, so the seed goes in as the first turn (`ideation say`), which calls a model and files suggestions. Acadus asks first, says that a turn costs money, and shows the estimate that `ideation say --plan` gives (VS Code: a modal with **Send** and **Not now**). If you say no, the empty session stays. If the installed acadus-kb offers `--seed` on `session new` (Acadus reads that from the command's help), the seed is stored with the session and nothing is asked.

The agent tool `acadus_discuss_result(resultId, send, session)` starts the session after one confirmation and returns the seed. With `send` it also sends the seed after a second confirmation that names the estimate, or into the `session` an earlier call returned.
