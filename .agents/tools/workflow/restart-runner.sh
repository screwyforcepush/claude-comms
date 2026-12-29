#!/usr/bin/env bash
# Start or restart the workflow runner. Safe to run from a terminal or from an
# agent's shell, including a Steward's own chat job: the runner it replaces
# leaves that job running and the new runner adopts it.
#
# Usage: bash .agents/tools/workflow/restart-runner.sh
#
# Order matters. Everything that can fail happens while the old runner is
# still up, so a failure leaves a working runner behind:
#   1. check the Claude CLI and its login, in the environment the runner will get
#   2. refuse if any other job is in flight
#   3. stop the old runner, confirm it is gone, start the new one (detached)
#   4. wait for the new runner to connect and reconcile, then report
#
# Exit codes: 0 runner is up · 1 preflight failed, old runner untouched
#             2 other jobs in flight, old runner untouched · 3 new runner did not come up

cd "$(dirname "$0")" || exit 1
LOG=/tmp/runner.log

# ---------------------------------------------------------------------------
# Detached half: runs in its own session so it outlives the caller's shell and
# the runner it is about to stop. The process patterns bracket one character so
# they never match this script's own command line.
# ---------------------------------------------------------------------------
if [ "${1:-}" = "--swap" ]; then
  note() { echo "[$(date -u -Iseconds)] [restart-runner] $*" >> "$LOG"; }
  note "stopping old runner"
  pkill -TERM -f 'run-runne[r].sh' 2>/dev/null; pkill -TERM -f 'runner[.]ts' 2>/dev/null
  sleep 3
  pkill -KILL -f 'run-runne[r].sh' 2>/dev/null; pkill -KILL -f 'runner[.]ts' 2>/dev/null
  sleep 1
  if pgrep -f 'run-runne[r].sh|runner[.]ts' > /dev/null; then
    # Two runners would both take the same jobs. Never start a second.
    note "ABORT: old runner still alive after SIGKILL, not starting a second"
    exit 1
  fi
  exec bash ./run-runner.sh
fi

# ---------------------------------------------------------------------------
# 1. Preflight, in the runner's environment.
# ---------------------------------------------------------------------------
. ./runner-env.sh

if ! command -v claude > /dev/null; then
  echo "PREFLIGHT FAILED: claude is not on PATH. Runner left as it was."
  exit 1
fi
echo "claude: $(command -v claude) ($(claude --version 2>/dev/null))"

# --version passes on any binary; the help text shows whether this one has the
# flag the runner needs.
if ! claude --help 2>/dev/null | grep -q -- '--permission-prompts'; then
  echo "PREFLIGHT FAILED: claude is too old for the runner (no --permission-prompts). Runner left as it was."
  exit 1
fi

if [ -n "${CLAUDE_CODE_OAUTH_TOKEN:-}" ]; then
  echo "login: CLAUDE_CODE_OAUTH_TOKEN is set for the runner"
else
  echo "login: no CLAUDE_CODE_OAUTH_TOKEN found; the runner will use the saved login, which expires."
  echo "       Run \`claude setup-token\` and export the token at the top of ~/.bashrc or in the container environment."
fi

# A real request: a dead login passes every check above.
PROBE_OUT=$(cd "${TMPDIR:-/tmp}" && claude -p 'Reply with: ok' --model haiku --no-session-persistence < /dev/null 2>&1)
PROBE_CODE=$?
if [ "$PROBE_CODE" -ne 0 ]; then
  echo "PREFLIGHT FAILED: Claude could not authenticate in the runner's environment (exit $PROBE_CODE). Runner left as it was."
  echo "$PROBE_OUT" | tail -5
  exit 1
fi
echo "login: verified with a live request"

# ---------------------------------------------------------------------------
# 2. Refuse while other jobs are in flight. A job whose process is one of this
#    shell's ancestors is the caller itself and does not count.
# ---------------------------------------------------------------------------
IN_FLIGHT=$(node - "$$" <<'NODE'
const fs = require("fs"), os = require("os"), path = require("path");
const root = process.env.AGENT_JOBS_ROOT || path.join(os.tmpdir(), "agent_jobs", process.env.USER || "unknown");
const ancestors = new Set();
for (let pid = Number(process.argv[2]); pid > 1; ) {
  ancestors.add(pid);
  try { pid = Number(fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").pop().split(" ")[1]); } catch { break; }
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
let self = "", others = [];
for (const id of fs.existsSync(root) ? fs.readdirSync(root) : []) {
  let s; try { s = JSON.parse(fs.readFileSync(path.join(root, id, "status.json"), "utf8")); } catch { continue; }
  if (s.status !== "running" || !s.pid || !alive(s.pid)) continue;
  if (ancestors.has(s.pid)) self = id; else others.push(`${id} (${s.kind || "job"}, ${s.harness})`);
}
console.log(`SELF=${self}`);
for (const o of others) console.log(`OTHER=${o}`);
NODE
)
SELF_JOB=$(echo "$IN_FLIGHT" | sed -n 's/^SELF=//p')
OTHERS=$(echo "$IN_FLIGHT" | sed -n 's/^OTHER=//p')
if [ -n "$OTHERS" ]; then
  echo "NOT RESTARTED: other jobs are in flight. Wait for them to finish, then run this again."
  echo "$OTHERS" | sed 's/^/  - /'
  exit 2
fi
[ -n "$SELF_JOB" ] && echo "caller: this shell belongs to job $SELF_JOB; the new runner will adopt it"

# ---------------------------------------------------------------------------
# 3. Swap, detached from this shell.
# ---------------------------------------------------------------------------
touch "$LOG"
LOG_START=$(stat -c %s "$LOG" 2>/dev/null || wc -c < "$LOG")
setsid nohup bash ./restart-runner.sh --swap > /dev/null 2>&1 < /dev/null &

# ---------------------------------------------------------------------------
# 4. Wait for the new runner to connect and reconcile.
# ---------------------------------------------------------------------------
new_log() { tail -c "+$((LOG_START + 1))" "$LOG"; }
for _ in $(seq 1 45); do
  sleep 2
  if new_log | grep -q 'ABORT: old runner still alive'; then
    echo "NOT RESTARTED: the old runner would not die. Find what is respawning it:"
    pgrep -af 'run-runne[r].sh|runner[.]ts'
    exit 3
  fi
  new_log | grep -q '\[Reconcile\]' && break
done

if ! new_log | grep -q '\[Reconcile\]'; then
  echo "RUNNER DID NOT COME UP within 90s. Last log lines:"
  new_log | tail -15
  echo "Fix the cause, then start it with: bash .agents/tools/workflow/restart-runner.sh"
  exit 3
fi

if [ -n "$SELF_JOB" ]; then
  sleep 2
  if new_log | grep -q "$SELF_JOB: chat PID .* alive, adopting"; then
    echo "RUNNER UP: connected, and it adopted this job ($SELF_JOB). The reply will post normally."
  else
    echo "RUNNER UP, but it did not adopt this job ($SELF_JOB). The reply from this session may not post. Log:"
    new_log | grep -E 'Reconcile|Adopt' | tail -8
    exit 3
  fi
else
  echo "RUNNER UP: connected."
fi
new_log | grep -E 'Workflow runner starting|Found namespace ID|Reconcile' | tail -6
