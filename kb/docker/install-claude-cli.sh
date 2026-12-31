#!/bin/sh
# Installs Node.js and the Claude Code CLI at the version given, and removes npm again.
set -eu
apt-get update
apt-get install -y --no-install-recommends nodejs npm
npm install -g "@anthropic-ai/claude-code@$1"
npm cache clean --force
apt-get purge -y npm
apt-get autoremove -y
rm -rf /var/lib/apt/lists/*
