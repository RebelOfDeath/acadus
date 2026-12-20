---
result_id: result-calibration-error-fell-abcdef
tests: idea-trust-calibration-probe-k3x5q2@1
outcome: supports
statement: Calibration error fell by a third.
runs:
- ref: acadus:trust-study/calibration/calibration-2026-10-19T09-14-22-481
  project: trust-study
  producer_id: calibration
  script: scripts/calibration.py
  inputs:
  - data/sessions.csv
  run_id: calibration-2026-10-19T09-14-22-481
  exit_code: 0
  at: 2026-10-19T09:14:22.481Z
  duration_ms: 8120
  artifacts:
  - id: calibration-error
    kind: value
    path: out/calibration.json
  - id: calibration-plot
    kind: figure
    path: out/calibration.png
  fingerprint:
    inputs_hash: 9f2b7c1e04a8d3f6
    outputs_hash:
      calibration-error: 41d0a9c2b7e8f351
      calibration-plot: 77aa10be5c29d4e0
    produced_at_commit: 3f1c9a7b52e04d8a6c1f90b3e7d2a4c58b6e0f19
    produced_at: 2026-10-19T09:14:30.002Z
    produced_dirty: false
  env:
    python_version: 3.12.4
    deps_hash: c0ffee11d00d
- ref: acadus:trust-study/calibration/calibration-2
  project: trust-study
  producer_id: calibration
  script: scripts/calibration.py
  inputs:
  - data/sessions.csv
  run_id: calibration-2
  exit_code: 2
  at: 2026-10-19T09:14:22.481Z
  duration_ms: 8120
  failed: true
  artifacts:
  - id: calibration-error
    kind: value
    path: out/calibration.json
  - id: calibration-plot
    kind: figure
    path: out/calibration.png
  fingerprint:
    inputs_hash: 9f2b7c1e04a8d3f6
    outputs_hash:
      calibration-error: 41d0a9c2b7e8f351
      calibration-plot: 77aa10be5c29d4e0
    produced_at_commit: 3f1c9a7b52e04d8a6c1f90b3e7d2a4c58b6e0f19
    produced_at: 2026-10-19T09:14:30.002Z
    produced_dirty: true
  env:
    python_version: 3.12.4
    deps_hash: c0ffee11d00d
- ref: acadus:trust-study/calibration/calibration-3
  project: trust-study
  producer_id: calibration
  script: scripts/calibration.py
  inputs:
  - data/sessions.csv
  run_id: calibration-3
  exit_code: 0
  at: 2026-10-19T09:14:22.481Z
  duration_ms: 8120
  in_git: false
  artifacts:
  - id: calibration-error
    kind: value
    path: out/calibration.json
  - id: calibration-plot
    kind: figure
    path: out/calibration.png
  fingerprint:
    inputs_hash: 9f2b7c1e04a8d3f6
    outputs_hash:
      calibration-error: 41d0a9c2b7e8f351
      calibration-plot: 77aa10be5c29d4e0
    produced_at_commit: null
    produced_at: 2026-10-19T09:14:30.002Z
    produced_dirty: false
  env:
    python_version: 3.12.4
    deps_hash: c0ffee11d00d
authors:
- id: roham@example.org
  name: null
created_at: 2026-10-19T10:00:00Z
created_by: roham@example.org
---

## Statement
*Outcome: supports. Tests [[ideas/idea-trust-calibration-probe-k3x5q2]] version 1. Authors: roham@example.org.*

Calibration error fell by a third.

## Runs
| Run | Producer | Exit | At | Commit | Dirty | Artifacts |
|---|---|---|---|---|---|---|
| `acadus:trust-study/calibration/calibration-2026-10-19T09-14-22-481` | calibration | 0 | 2026-10-19T09:14:22.481Z | 3f1c9a7b52e0 | no | calibration-error (value) 41d0a9c2b7e8, calibration-plot (figure) 77aa10be5c29 |
| `acadus:trust-study/calibration/calibration-2` | calibration | 2 FAILED | 2026-10-19T09:14:22.481Z | 3f1c9a7b52e0 | yes | calibration-error (value) 41d0a9c2b7e8, calibration-plot (figure) 77aa10be5c29 |
| `acadus:trust-study/calibration/calibration-3` | calibration | 0 | 2026-10-19T09:14:22.481Z | none | no | calibration-error (value) 41d0a9c2b7e8, calibration-plot (figure) 77aa10be5c29 |

## Notes
Notes by a person.
