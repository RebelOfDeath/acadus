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
| The `tests` declaration of a producer in the manifest, copied into each run record when the run starts | The result: its outcome, its statement, and a copy of what made the run checkable (script, inputs, hashes, commit) |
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

Every run of a producer writes its record with a `run_id` (the same as the file's name in
`.acadus/runs/`, claimed when the run starts) and the fingerprint of that run:

- the hash of the inputs (fingerprint version 2: the environment is the interpreter's version and the
  project's lockfile, never a path);
- the hash of each output the run wrote. An output file last modified before the run started is not
  this run's, and has no hash;
- the full commit id and whether the tree was dirty, taken from the git repository that holds the
  producer's script (when that repository is not the project root's own, the record says where it
  is in `repo_root`, relative to the project), and for a dirty tree the `patch_hash`, a hash of the
  uncommitted changes of tracked files and of the untracked or ignored files the producer uses, so
  that two dirty runs with different code have different hashes;
- the hashes of the exact stdout and stderr the command wrote, and the run's lifecycle: its `state`
  and the times it entered each one;
- the time of the run, and the producer's `tests` declaration as the manifest had it at that moment.

A tree counts as dirty when a tracked file has uncommitted changes, and also when the producer's
script, a declared input, or a file named in its `args` is untracked, ignored by git, or changed: the
run used code that no commit holds. Other untracked files, such as the outputs, do not count.

Exporting an earlier run stays true after the producer or the manifest has changed, because the
export is built from the record alone. A run recorded by an older version of Acadus has none of this
and cannot be exported (its `tests` read as empty); run the producer again.

Runs of one producer take turns, so two runs never read each other's half-written outputs.

To export a run, right-click it in the **Runs** tab and choose **Export Run for acadus-kb**, or let an
agent call `acadus_export_run`. The file is `.acadus/exports/<run id>.json` in the **`acadus-run/2`**
format, at most 1,000,000 bytes (acadus-kb's limit), and is written atomically. `acadus-run/2` is a
superset of `acadus-run/1`: every key of `/1` keeps its name, and the keys marked below are new.
acadus-exp owns the format and exports the same file for its own runs; see its
[Run format](https://github.com/JetBrains-Research/acadus-exp/blob/main/docs/run-format.md) page for every field and for the checks that refuse an export.
`acadus_export_run` takes `format: "acadus-run/1"` for an acadus-kb that does not read `/2` yet. `.acadus/exports/` is local, like `runs/`: a
project made by Acadus ignores it in git, and an existing project's `.gitignore` needs the line
`.acadus/exports/`. The file holds:

- `project`: the manifest's top-level `project:` name when it has one, else the project folder's
  name, with characters other than letters, digits, and `. _ : + -` replaced by `-`.
- `producer`: the id, the script, the inputs, and the artifacts, as the run record kept them.
- `run`: the run record's fields, with `in_git`, `timed_out`, and `cancelled`, and `repo` for a
  nested repository. The interpreter's path is left out, since it belongs to one machine; the
  Python version and the dependency hash are kept when the record has them. New in `/2`: `runner`
  (`built-in` here), `state`, `environment_identity` (`kind` and `identity` only), and, for runs
  that have them, `experiment_id`, `seed`, `params`, and a `target` reduced to its name and the
  kinds of its host, scheduler, and environment. The command, working directory, host name,
  hashes of the logs, and the state history stay in the record.
- `fingerprint`: as the graph's fingerprint, with the full commit. A project outside git has a null
  commit and `in_git: false`. New in `/2`: `fingerprintVersion` and, for a dirty run, `patchHash`.
- `tests`: the declaration the record carries.

A value that is absent is left out of the file. The one `null` is `producedAtCommit` outside git or
before the first commit, since the format requires the key.

Every path in the file is relative to the project with forward slashes. A run whose script or
outputs are outside the project (a script registered by absolute path, for instance) is refused with
the reason, since acadus-kb needs paths that make sense in a clone of the project. A run with no
script recorded is refused, and so is a run with no commit and a clean tree: commit once and run the
producer again. A run that has not finished (`queued`, `running`, or `lost`) is refused. A run that
failed or was cancelled is exported as it is (with its exit code); acadus-kb decides whether to
accept it.

Each refusal has a stable code, the same in acadus-exp: `invalid-name`, `not-finished`,
`no-fingerprint`, `inputs-hash-too-long`, `path-invalid`, `path-absolute`, `path-escapes`,
`too-many-artifacts`, `too-many-inputs`, `no-script`, `no-commit-clean-tree`, `bad-commit`,
`too-many-tests`, and `too-large`. The Runs tab shows the message; the code is on the
exception for tools.

The graph's own fingerprints keep their seven-character commits. Only the run record and the export
use the full id.

## Recording a result

Record a result in the knowledge base with acadus-kb:

```sh
acadus-kb ideation result add --run .acadus/exports/calibration-2026-10-19T09-14-22-481.json \
    --outcome supports --statement "Calibration error fell by a third." \
    --tests idea-trust-calibration-probe-k3x5q2@2
```

`--tests` takes the short form above or `acadus-kb:<kb id>/<idea id>@<n>`, and can be left out when
the export's `tests` names exactly one idea version. acadus-kb checks
the export against its schema, that the idea has that version, and the fingerprint, then files a
status proposal.

An agent can do the same with `acadus_record_result(runId, outcome, statement, tests)`. The tool
exports the run, runs the command above against the project's knowledge base, and returns the result
id and acadus-kb's own answer, which includes the status proposal.

The tool exports `acadus-run/2`. An acadus-kb from before it reads `/2` answers that it does not
know the format, and the tool then exports `acadus-run/1` and tries again, once. It tries instead of
reading `acadus-kb --version`, because a build can carry a version number before it has every format of
that release; the result says in `exportFormat` which one acadus-kb accepted. Any other failure is
reported as it is, without a second try. It asks you first, unless MCP
brave mode is on, because it writes into the knowledge base. The prompt names the idea version the
result will test and says that a status proposal will be filed for a person to decide. Acadus passes
each value as `--flag=value`, so a statement that starts with `-` reaches acadus-kb intact. The knowledge base has to be a local
folder with the ideation extension enabled. For a command or a server connection, and for an
acadus-kb without `ideation`, the result has `supported: false` and a message that says why, and
nothing is written. Run the command where the knowledge base lives instead.

Agents should ask you for the outcome and the statement. They are findings, and a person owns them.
