---
title: Experiments
order: 6
description: Run scripts and parameter sweeps with acadus-exp and bring the numbers into your paper.
section: Use
---

# Experiments

`acadus-exp` runs your scripts and records each run. It is the default runner in both editors, so you may already be using it.

Install it once with `uv tool install acadus-exp`.

## What it does

- Runs a script on your laptop, on another machine over SSH, or on a cluster through Slurm.
- Runs Python, R, Julia, MATLAB, Octave and Stata scripts, and compiled programs after a build step. See [Languages](languages.md).
- Uses a plain interpreter, a virtual environment, conda, environment modules or a container.
- Keeps a record of each run: the git commit, the environment, the settings and a hash of every file read and written.
- Keeps running when you close the editor.

## One run

```
acadus-exp doctor
acadus-exp run train --param lr=0.01
acadus-exp runs --limit 3
```

`doctor` checks your machine and project. `run` starts a producer that you declared in the manifest. The editors call the same commands when you click **Regenerate**.

## A sweep

An experiment runs one script over several settings and seeds. A seed is the number that fixes randomness, so five seeds give you five runs of each setting. You describe it in a small file, `.acadus/experiments/lr-depth.yaml`:

```yaml
id: lr-depth
producer: train
params:
  grid:
    lr: [0.1, 0.01]
    depth: [2, 4]
seeds: {count: 5}
budget:
  max_runs: 30
```

The experiments view in the editor starts it, follows progress and compares the settings. Each setting gets a mean and a standard deviation across seeds.

## From a sweep to the paper

In the comparison table, select a number and choose **Promote to Manuscript**. Acadus adds a binding at your cursor. The number now follows the experiment. If more runs finish later, Acadus warns that the value is out of date and offers **Update to the latest result**.

## Run somewhere else

Targets such as a lab server or a Slurm cluster live in `.acadus/compute.yaml`. The editors ask which target to use when more than one exists. **Check target** tests the connection first.

## Next

- [Languages](languages.md)
- [Ideas and results](ideas.md)
- [Troubleshooting](troubleshooting.md)

Full reference: [agent docs](../agents/index.md)
