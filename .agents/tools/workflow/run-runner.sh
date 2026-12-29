#!/usr/bin/env bash
# Auto-restarting wrapper for the workflow runner daemon.
# Start or restart it with: bash .agents/tools/workflow/restart-runner.sh

cd "$(dirname "$0")" || exit 1

# The runner's environment is the host's, not the launching shell's: this
# resolves the Claude login and drops an agent session's inherited variables
# (including CLAUDECODE, which would make spawned Claude jobs refuse to nest).
. ./runner-env.sh

while true; do
  echo "[$(date -u -Iseconds)] Runner starting..." >> /tmp/runner.log
  npx tsx runner.ts >> /tmp/runner.log 2>&1
  EXIT_CODE=$?
  echo "[$(date -u -Iseconds)] Runner exited with code $EXIT_CODE, restarting in 5s..." >> /tmp/runner.log
  sleep 5
done
