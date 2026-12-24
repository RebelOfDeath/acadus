---
title: Concepts
order: 4
description: The five words Acadus uses, and how it decides that a result is stale.
section: Use
---

# Concepts

Acadus keeps a map of your project. The map links the scripts that compute results to the places in the paper that show them. Five words describe it.

## The map

```
script (scripts/train.py)  writes  result (fig_loss, acc)
        ^                               |
   inputs (data/)                  shown in
                                        v
                         paper (\acadusvalue{acc} in main.tex)
```

| Word | Meaning | Example |
|---|---|---|
| Producer | A script or program, with the files it reads | `scripts/train.py` and `data/iris.csv` |
| Artifact | One result a producer writes. Either a figure, or a value such as a number | `fig_loss`, `acc` |
| Binding | A place in the paper that shows an artifact | `\acadusvalue{acc}` in `main.tex` |
| Fingerprint | A short code for what a producer read and wrote the last time it ran | A hash of `train.py` and the data |
| Stale | The paper may show an old result | You edited `train.py` after the last run |

## Where the map lives

You declare producers in `.acadus/manifest.yaml`. In both editors, right-click a script and choose **Register as Producer**. Acadus finds the lines that write files and offers to declare them. It reads Python, R, Julia, MATLAB, Octave and Stata scripts. The producer can also be a compiled program, see [Languages](languages.md).

Each run is stored in `.acadus/runs/` with the git commit it ran on. These files go into git with your project, and both editors and the command line read them.

## When is a result stale?

A result is stale in four common cases.

- **Input changed.** The script, its data or its settings changed since the last run.
- **Output missing.** The figure or file is gone.
- **Never produced.** The script has never run in this project.
- **Value mismatch.** The paper shows a different number than the result holds.

Run **Explain Freshness** on any result to see which case applies. Acadus compares fingerprints to decide.

![The Issues tab after a change to the training script](../images/jetbrains/issues.png)

## The loop

1. **Regenerate** reruns the stale scripts in the right order.
2. **Propagate** writes the new numbers into the paper and updates the fingerprints.
3. **Check** tests the claims in your text on the new numbers. For a claim that no longer holds, Acadus can propose new wording, and you approve it.
4. **Compile** builds the PDF.

## Next

- [Manuscript](manuscript.md)
- [Experiments](experiments.md)

Full reference: [agent docs](../agents/index.md)
