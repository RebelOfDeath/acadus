---
schema_version: 2
paper_id: liskov2023secondreader-za5r4b
source_ids:
  doi: 10.5555/r2
  file_sha256: d40dcb954621b97722abd696ae3df0a0c10f7ff19a56ee4b974a82173ca487ce
title: Second Reader Study
authors:
- Barbara Liskov
affiliations:
- Delft University of Technology, Netherlands
year: 2023
venue: null
url: https://doi.org/10.5555/r2
abstract: null
tags: []
reading:
  status: read
  added_at: 2026-01-07
  read_at: 2026-02-01
  priority: null
concepts:
- slug: pull-request-triage
  relation: evaluates
  evidence: Contrary to Lovelace we found review latency unchanged after bot triage. The study was
  location: Introduction
challenges: []
claims:
- id: liskov2023secondreader-za5r4b#c1
  kind: finding
  text: Contrary to Lovelace we found review latency unchanged after bot triage.
  strength: qualitative
  evidence: Contrary to Lovelace we found review latency unchanged after bot triage. The study was
  location: Results
related_work:
- paper_id: lovelace2025targetreview-c5skct
  relation: contradicts
  evidence: Contrary to Lovelace we found review latency unchanged after bot triage. The study was
  location: Related Work
mentions:
- citation_text: Lovelace (2025)
  doi: null
  arxiv: null
  title: Target Study of Review Latency
  relation: contradicts
  evidence: Contrary to Lovelace we found review latency unchanged after bot triage. The study was
  location: Related Work
claim_links: []
cites:
- lovelace2025targetreview-c5skct
cited_by_count_external: 7
extraction:
  status: full
  text_source: local-pdf
  text_hash: sha256:780dc629f6e54e28614beb7697e2233815094c9c42d065162a9c27d54f637528
  stages:
    acquire:
      version: acquire-2
      at: 2026-10-16T13:59:21Z
      input: d7917654f7c5
    card:
      version: card-dbfe82
      at: 2026-10-16T13:59:21Z
      input: sha256:780dc629f6e54e28614beb7697e2233815094c9c42d065162a9c27d54f637528
    links:
      version: links-1
      at: 2026-10-16T13:59:21Z
      citations: full
    claimlinks:
      version: claims-575d96
      at: 2026-10-16T13:59:21Z
      pairs:
        lovelace2025targetreview-c5skct: c190b8727ffb
human_reviewed: false
---

## Paper details
- **Authors:** Barbara Liskov
- **Affiliations:** Delft University of Technology, Netherlands
- **Published:** 2023
- **Read the paper:** [doi.org/10.5555/r2](https://doi.org/10.5555/r2)
- **Text:** full text (local-pdf)

## Summary
The paper studies AI assistance for developers.

**Contributions**
- An empirical study.

## Method
A controlled study with professional developers.

## Limitations (as stated by the authors)
The sample is small (Section Limitations).

## Conclusions
Assistance helps in some tasks.

## Claims
- `c1` *finding, qualitative*: Contrary to Lovelace we found review latency unchanged after bot triage. Evidence: "Contrary to Lovelace we found review latency unchanged after bot triage. The study was" (Results)

## Concepts
- [[concepts/pull-request-triage|Pull request triage]]: *evaluates*. "Contrary to Lovelace we found review latency unchanged after bot triage. The study was" (Introduction)

## Challenges
_No challenges linked yet._

## Related work in this knowledge base
- *contradicts* [[papers/lovelace2025targetreview-c5skct]]: "Contrary to Lovelace we found review latency unchanged after bot triage. The study was" (Related Work)
- Cites: [[papers/lovelace2025targetreview-c5skct]]

## Notes
