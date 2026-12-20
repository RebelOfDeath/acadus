---
schema_version: 2
slug: dropout
label: Dropout
aliases:
- Dropout regularization
parents:
- regularization
related: []
paper_count: 2
first_seen: 2026-10-04
last_touched: 2026-10-04
synthesis: null
human_reviewed: false
---

## What it is
A regularization technique that randomly deactivates units during training to reduce overfitting in neural networks.

## State of the concept
<!-- BEGIN GENERATED: synthesis -->
_No synthesis yet. Run `acadus-kb synth concept dropout`._
<!-- END GENERATED: synthesis -->

## Challenges scoped to this concept
<!-- BEGIN GENERATED: challenges -->
| Challenge | Status | Raised by | Addressed by |
|---|---|---|---|
<!-- END GENERATED: challenges -->

## Papers
<!-- BEGIN GENERATED: evidence -->
| Paper | Year | Relation | Evidence |
|---|---|---|---|
| [[papers/ioffe2015batchnormalization-ram22t]] | 2015 | evaluates | it also acts as a regularizer, in some cases eliminating the need for Dropout. (Abstract) |
| [[papers/kingma2014adammethod-nva5f4]] | 2014 | assumes | Objectives may also have other sources of noise than data subsampling, such as dropout (Hinton et al., 2012b) regularization. (Introduction) |
<!-- END GENERATED: evidence -->

## Discussion
