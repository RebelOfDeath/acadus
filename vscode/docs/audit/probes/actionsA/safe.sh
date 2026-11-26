#!/bin/bash
# usage: safe.sh <probe.ts> <logname>
# Makes a temporary copy of the iris example whose agent engine is the fake one (acadus.conf) and whose claude and
# codex executables point to nothing, then runs the probe in VS Code with the AI rewrite backend off. Never use a
# project without these settings: the default engine is the real claude CLI.
cd "$(dirname "$0")/../../../.."
P=$(node docs/audit/probes/actionsA/prep-iris.mjs '{"acadus.agents.claudeCli.executablePath":"/nonexistent/claude","acadus.agents.codex.executablePath":"/nonexistent/codex","acadus.citations.claudeExecutablePath":"/nonexistent/claude"}' 'acadus.agents.default-engine = "fake"')
echo "project $P" > /tmp/$2.log
node docs/audit/probes/run-probe.mjs "$P" "$1" '{"acadus.ai.backend":"none"}' >> /tmp/$2.log 2>&1
grep -a "^PROBE\|^project" /tmp/$2.log
