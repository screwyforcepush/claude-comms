# Workflow Engine

Job queue system for orchestrating sequential Claude/Codex/Gemini runs.

## Architecture

```
Convex Backend (workflow-engine/)
        ↑
        │ WebSocket subscription
        │
Runner Daemon (runner.ts)
        │
        │ spawns
        ↓
Claude/Codex/Gemini harness processes
        │
        ├─ Claude headless: claude -p --output-format stream-json
        └─ Claude interactive: PTY wrapper + explicit hook settings
```

## Quick Start

### 1. Configure

Copy the example config and edit:

```bash
cp config.example.json config.json
```

Edit `config.json`:

```json
{
  "convexUrl": "https://<convex-deployment>.convex.cloud",
  "convexSiteUrl": "https://<convex-deployment>.convex.site",
  "namespace": "your-repo-name",
  "password": "your-admin-password",
  "timeoutMs": 5400000,
  "idleTimeoutMs": 900000,
  "claudeBashTimeoutMs": 840000,
  "reflectionTimeoutMs": 300000,
  "claudeExecutionMode": "headless",
  "claudeInteractiveSettingsPath": ".agents/tools/workflow/claude-hook-settings.json",
  "claudeInteractiveSettingSources": "user",
  "claudeInteractiveStopGraceMs": 3000
}
```

`timeoutMs` is the wall-clock cap per job. `idleTimeoutMs` kills a job that
emits no stream events for that long. `claudeBashTimeoutMs` is the foreground
Bash ceiling handed to every Claude job (as both `BASH_DEFAULT_TIMEOUT_MS` and
`BASH_MAX_TIMEOUT_MS`); it must be below `idleTimeoutMs`, and the runner refuses
to start if it is not. When omitted it is derived as `idleTimeoutMs` minus one
minute. A Bash call emits nothing while it runs, so the ceiling is what lets a
long validate finish in one blocking call without the runner reading it as a
stall.

Every Claude job (chat and crew alike) also runs with the harness's background
tasks, cron, terminal title and non-essential traffic disabled, with
`--permission-prompts none`, and with the `Monitor` tool removed. Crew jobs
additionally get the harness retry watchdog on transient provider errors; chat
jobs fail fast so the user can re-send. Every Claude spawn is also launched
with `--strict-mcp-config`, handing back only the user-level `mcpServers` block
of the host's own `.claude.json` (under `CLAUDE_CONFIG_DIR` or the home
directory), so connectors attached to the claude.ai login never load; a server
a job should have is declared there, not in a project `.mcp.json`. See
`docs/project/spec/mental-model.md#mm-headless-runtime-levers` for the why.

`convexSiteUrl` is optional. The workflow CLI derives the HTTP-actions host by
turning a `.convex.cloud` `convexUrl` into `.convex.site`; set
`convexSiteUrl` only for custom/self-hosted deployments or when derivation
cannot work.

`claudeExecutionMode` is optional and defaults to `headless`, the existing
`claude -p --output-format stream-json` path. Set it to `interactive` to run
Claude through the PTY wrapper. Interactive mode starts Claude without `-p`,
injects the prompt into the TUI, and captures lifecycle/tool/subagent events
through explicit hook settings.

The hook settings live at `.agents/tools/workflow/claude-hook-settings.json`
and are passed only through `--settings` in interactive mode. They are not
installed under project `.claude/`, so the feature flag is benign when
`claudeExecutionMode` is `headless`. `claudeInteractiveSettingSources` may be
set to `user` to keep project/local Claude settings from being loaded alongside
the explicit wrapper hook settings.

Jobs whose harness is `gemini` run through Antigravity headless mode
(`agy --output-format stream-json`), reading the same stdout NDJSON path as
Claude and Codex. Nothing is installed in the user's home config. An agy
quota wall fails the job fast with a `rate_limited` reason instead of
pausing it; the gemini slot is an expendable fan-out reviewer and the agy
reset windows run to days.

### 2. Start the Runner

```bash
bash .agents/tools/workflow/restart-runner.sh
```

Starts the runner under its auto-restart wrapper, or replaces a running one.
It checks the Claude login with a live request first and refuses while other
jobs are in flight. Stopping the runner never stops its jobs: a chat job that
outlives the runner is adopted by the next one, which is what lets a Steward
run this from its own thread. The wrapper resolves `CLAUDE_CODE_OAUTH_TOKEN`
from `~/.bashrc` or the container environment (see `runner-env.sh`), so the
runner comes up the same however it is started. For a bare foreground run,
`npx tsx .agents/tools/workflow/runner.ts` still works.

The runner subscribes to Convex and executes jobs as they become ready.

### 3. Create an Assignment

```bash
npx tsx .agents/tools/workflow/cli.ts create "Build user authentication feature"
```

### 4. Add Jobs

```bash
npx tsx .agents/tools/workflow/cli.ts insert-job <assignment_id> \
  --type plan \
  --harness claude \
  --context "Create implementation plan"
```

## CLI Reference

### Queries

```bash
# List assignments
cli.ts assignments [--status pending|active|blocked|complete]

# Get assignment with jobs
cli.ts assignment <id>

# List jobs
cli.ts jobs [--status pending|running|complete|failed]

# Get job details
cli.ts job <id>

# Queue status
cli.ts queue
```

### Mutations

```bash
# Create assignment
cli.ts create "<north_star>" [--priority N] [--independent]

# Insert job (single-job shorthand)
cli.ts insert-job <assignment_id> \
  --type <plan|implement|review|uat|document> \
  --harness <claude|codex|gemini> \
  [--context "instructions"] \
  [--after <job_id>]

# Insert job(s) from a JSON file — the normal path; job context is multi-paragraph prose
cli.ts insert-job <assignment_id> --jobs-file ./path/to/jobs.json

# Insert job(s) from inline JSON — trivial one-liners only (parallel jobs share a groupId)
cli.ts insert-job <assignment_id> \
  --jobs '[{"jobType":"review"},{"jobType":"implement","harness":"codex"}]'

# Update assignment metadata (text is appended verbatim; response echoes what was appended)
cli.ts update-assignment <id> --decisions-file - <<'EOF'
D3: X over Y, because Z
EOF
cli.ts update-assignment <id> \
  [--artifacts "filepath:description" | --artifacts-file <path|->] \
  [--decisions "decision text"      | --decisions-file <path|->]

# Complete assignment
cli.ts update-assignment <assignment_id> --status complete

# Block assignment
cli.ts update-assignment <assignment_id> --status blocked --reason "why"

# Reopen / unblock assignment
cli.ts update-assignment <assignment_id> --status active

# Job status updates (typically used by runner)
cli.ts start-job <job_id>
cli.ts complete-job <job_id> --result "output"
cli.ts fail-job <job_id> [--result "error"]
```

### Chat Attachments

```bash
# Fetch a password-gated chat attachment to a local file
cli.ts attachment-fetch <storageId> --out <path>
```

`attachment-fetch` uses the password from `config.json`, calls the protected
`/attachments/<storageId>` HTTP route with an `Authorization: Bearer ...`
header, creates the output directory, and writes the blob to `--out`.

```bash
# Steward → user: attach a local file to your next reply in the thread
cli.ts attachment-share <threadId> <path> [--name <filename>]
```

`attachment-share` uploads the file through the password-gated upload URL and
stages it on the thread. The server puts staged files on the next assistant
message, so the file shows in the reply's bubble like a user attachment. Files
over 20 MB are refused because the fetch route could not serve them back.

## Job Types

| Type | Purpose |
|------|---------|
| `plan` | Create spec doc + work packages |
| `implement` | Build implementation via engineer batches |
| `review` | Read-only engineering quality review |
| `uat` | User acceptance testing |
| `document` | Update docs and finalize assignment |
| `pm` | (Shadow job) Review result, decide next |

## How It Works

1. **Assignment created** with north star (human intent)
2. **Jobs added** to assignment's linked list
3. **Runner picks up** ready jobs (pending + predecessor complete)
4. **Job executes** via Claude/Codex/Gemini harness process
5. **PM job triggers** automatically after each completion
6. **PM decides**: insert more jobs, complete, or block
7. **Loop** until assignment complete or blocked

## Parallelism Rules

- Jobs within an assignment run **sequentially** (linked list)
- Independent assignments can run **in parallel**
- Non-independent assignments run **one at a time**
- Priority: oldest first, then lowest priority number

## Templates

Prompt templates live in `templates/`:
- `plan.md`
- `implement.md`
- `review.md`
- `uat.md`
- `document.md`
- `pm.md`

Templates use placeholders:
- `{{NORTH_STAR}}` - Assignment goal
- `{{ARTIFACTS}}` - Files produced
- `{{DECISIONS}}` - Decision record
- `{{CONTEXT}}` - Job-specific instructions
- `{{PREVIOUS_RESULT}}` - Prior job output
