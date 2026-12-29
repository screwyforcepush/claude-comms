# Sourced by run-runner.sh and restart-runner.sh. Not executable on its own.
#
# Makes this shell's Claude-related environment the host's, never that of the
# shell that happened to launch the runner. A runner started from a terminal,
# from an agent's Bash tool or by a Steward mid-job must come up the same,
# because whatever the runner inherits it hands to every job after it.
# @see docs/project/spec/mental-model.md#mm-headless-runtime-levers
#
# Two things go wrong otherwise:
# - Claude Code removes CLAUDE_CODE_OAUTH_TOKEN from the shells its Bash tool
#   spawns, and those shells read no profile, so a runner restarted by an agent
#   comes up without the host's login.
# - That same shell carries the agent's own session variables (session id,
#   child-session flag, messaging socket, job ids), which would leak into
#   every job the runner spawns.
#
# Where the host declares its token, in the order they are consulted:
#   1. the launching shell, when it has one (an explicit override)
#   2. ~/.bashrc, with the export placed ABOVE any "return if not interactive" guard
#   3. the container environment (PID 1)

_runner_launch_token="${CLAUDE_CODE_OAUTH_TOKEN:-}"

# 1. Drop what the launching shell contributed.
for _runner_name in $(compgen -e); do
  case "$_runner_name" in
    CLAUDECODE|CLAUDE_*|WORKFLOW_*|BASH_DEFAULT_TIMEOUT_MS|BASH_MAX_TIMEOUT_MS)
      unset "$_runner_name"
      ;;
  esac
done

# 2. Take back what the container itself declares.
_runner_host_environ="${RUNNER_ENV_HOST_ENVIRON:-/proc/1/environ}"
if [ -r "$_runner_host_environ" ]; then
  while IFS= read -r -d '' _runner_entry; do
    case "$_runner_entry" in
      CLAUDE_*=*) export "${_runner_entry?}" ;;
    esac
  done < "$_runner_host_environ"
fi

# 3. Then the host profile, which wins over the container because it is the
#    one a person can edit without rebuilding the container.
if [ -f "$HOME/.bashrc" ]; then
  # shellcheck disable=SC1091
  . "$HOME/.bashrc" > /dev/null 2>&1 || true
fi

# 4. An explicit token on the launching shell wins over both.
if [ -n "$_runner_launch_token" ]; then
  export CLAUDE_CODE_OAUTH_TOKEN="$_runner_launch_token"
fi

unset _runner_launch_token _runner_name _runner_host_environ _runner_entry
