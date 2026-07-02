---
title: Citations via ARS
---

# Citations via ARS

Acadus integrates with the Automated Reference Seeker (ARS) to check that citations in your manuscript are reachable.

## Run a citation check

Use **Acadus → Check Citations (ARS)** from the toolbar or Tools menu. ARS checks each citation key against your bibliography and reports unresolved references.

## Configuration

ARS is configured in `.acadus/manifest.yaml` under the `ars` section (see the manifest reference for details).

## Output

Results appear in a dedicated **Citations** tab in the Acadus tool window. Unresolved references are listed with the reason (key not found, DOI unreachable, etc.).
