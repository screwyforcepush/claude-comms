---
name: install cc3 client
description: Use only if specifically requested by user. Set up and run a new cc3 client.
---
Set up and start the workflow runner client in this project repo.

# What is the client?

This project repo is a **client** in the workflow engine. The Convex workflow engine runs elsewhere as a single shared instance. This client:

```
  Server (shared, already running)           This Project (client)
  ┌────────────────────────────────┐         ┌──────────────────────────────┐
  │ Convex (cloud or local)        │◄────────│ .agents/tools/workflow/      │
  │   jobs, assignments, chat      │  poll   │   runner.ts (daemon)         │
  └────────────────────────────────┘  +write │   - polls for ready jobs     │
                                             │   - spawns claude/codex/agy  │
                                             │     agent sessions           │
                                             │   - reports results back     │
                                             │   config.json (connection)   │
                                             └──────────────────────────────┘
```

The **runner** is a long-lived daemon that subscribes to the Convex backend, picks up ready jobs for this project's namespace, spawns the appropriate agent CLI (`claude`, `codex`, or `agy` for the `gemini` harness), streams their output, and writes results back. Multiple project repos can each run their own runner against the same Convex backend.

# Key files

- Runner daemon: `.agents/tools/workflow/runner.ts`
- Config: `.agents/tools/workflow/config.json` (created from `config.example.json`)
- Init script: `.agents/tools/workflow/init.ts` (creates namespace in Convex)
- Harness executor: `.agents/tools/workflow/lib/harness-executor.ts`
- Stream handlers: `.agents/tools/workflow/lib/streams.ts`
- Job monitor TUI: `.agents/tools/agent-job/agent_monitor.py`
- Spec: `docs/project/spec/workflow-engine-spec.md`

# How agents are spawned

The runner spawns CLI processes per harness:

- **Claude:** `claude --dangerously-skip-permissions --verbose --output-format stream-json --disable-slash-commands --disallowedTools ... -p` with the prompt piped on stdin
- **Codex:** `codex --yolo e - --json` with the prompt piped on stdin
- **Gemini (Antigravity):** `agy --dangerously-skip-permissions --disable-slash-commands --output-format stream-json [--model <model>] [--conversation <id>]` with the prompt piped on stdin. Same stdout NDJSON path as the other two; no hook install.

Each job gets environment variables: `WORKFLOW_ASSIGNMENT_ID`, `WORKFLOW_GROUP_ID`, `WORKFLOW_JOB_ID`.

---

# Setup Steps

## Step 1: Prerequisite check

## Python and UV
Ensure python and UV are installed in the system and install if not.
```bash
uv --version
```

### Convex
Check if convex is installed in the project.
```bash
ls node_modules/convex 
```
install as dev dep if not yet installed: `npm install -D convex`


Check which agent CLIs are installed and authed.

### Claude (required)
If you are reading this then claude is installed and authed!


### Codex (optional - OpenAI)
```bash
codex --version
codex e "is codex authed test: respond 'hello world'"
```
If not installed, `npm install -g @openai/codex` and ask the user to codex -> auth in terminal

### Antigravity (optional - Google, serves the `gemini` harness)
```bash
agy --version
echo "is agy authed test: respond 'hello world'" | agy --dangerously-skip-permissions
```
If not installed, `curl -fsSL https://antigravity.google/cli/install.sh | bash` and ask the user to run `agy` in a terminal to sign in

Tell the user which harnesses are available and authed. If user only wants claude and none/one of the others this system will still work, just not as good quality outcomes.

## Step 2: Configure the client

Check if `.agents/tools/workflow/config.json` exists. If not, create it from the example:

```json
{
  "convexUrl": "<ask the user for their Convex URL - same one used in server setup>",
  "namespace": "<suggest the repo/directory name, ask user to confirm or change>",
  "password": "<the ADMIN_PASSWORD set in the Convex server - ask the user>",
  "timeoutMs": 3600000,
  "idleTimeoutMs": 600000,
  "harnessDefaults": {
    "default": "claude",
    "plan": "claude",
    "implement": "claude",
    "review": "claude",
    "uat": "claude",
    "document": "claude",
    "pm": "claude",
    "chat": "claude"
  }
}
```

**User has provided:** $ARGUMENTS




**Fields to ask the user about (if not provided):**
- `convexUrl`: The Convex deployment URL (cloud: `https://your-deployment.convex.cloud`, local: whatever `npx convex dev` outputs)
- `namespace`: Identifies this project in the workflow engine. Suggest the current directory name. Must match what they'll use in the Workflow Engine UI.
- `password`: The `ADMIN_PASSWORD` set on the Convex server. All Convex calls require this. Must match exactly.


## Step 2b: Configure validation gates

`.agents/tools/validate/config.json` drives the `validate` CLI that agents run for AOP.VALIDATE. It ships carrying **claude-comms' own gate commands**, which will not match this project — you must replace them with THIS project's real validation commands.

Inspect this repo's `package.json` scripts (and any CI config), then rewrite the `gates` array with one entry per check this project actually has — typically lint, typecheck, test, and a build/deploy check. Each gate is `{ "name": "<label>", "command": "<shell command>" }`; the command's **exit code** is the pass/fail verdict (non-zero = fail). Omit gates that don't apply — the array can be any length.

```json
{
  "logDir": "/tmp/<project>-validate",
  "gates": [
    { "name": "lint",      "command": "npm run lint" },
    { "name": "typecheck", "command": "npm run typecheck" },
    { "name": "test",      "command": "npm test" },
    { "name": "build",     "command": "npm run build" }
  ]
}
```

Leave the other keys (`pollIntervalMs`, `metaGraceMs`, `staleLockMs`, `timeoutMs`) at their defaults unless you have reason to change them.


## Step 3: Claude login for the runner

A saved `claude` login expires and cannot be renewed unattended, so a runner host needs a long-lived token. Ask the user to run `claude setup-token` in a terminal, then declare `CLAUDE_CODE_OAUTH_TOKEN` in one of these places:

- the container environment (set where the container is defined), or
- `~/.bashrc`, as an `export` on the first line, above any "return if not interactive" guard.

Do not rely on the shell you are in having it. Claude Code removes this variable from the shells its Bash tool spawns, and those shells read no profile. The runner wrapper resolves the token itself from the two places above, so the runner comes up the same however it is started.

## Step 4: Start the runner

```bash
bash .agents/tools/workflow/restart-runner.sh
```

This one script starts the runner or replaces a running one, never leaving two. It checks the Claude CLI and its login with a live request first, refuses if other jobs are in flight, and prints `RUNNER UP` once the runner has connected. The runner runs under an auto-restart wrapper (`run-runner.sh`). Logs go to `/tmp/runner.log`.

**If namespace not found in database:**
Initialise the namespace
This creates the namespace in the Convex database if it doesn't already exist:
```bash
cd .agents/tools/workflow && npx tsx init.ts
```

## Step 5: Tell the user they're ready

The client is now running and listening for jobs in the `<namespace>` namespace.

**How to use it:**
- Open the **Workflow Engine UI** (where the servers are running) to create threads, chat with the PO, and kick off work
- Monitor agent execution with the TUI: `uv run .agents/tools/agent-job/agent_monitor.py`
- Check runner logs: `tail -f /tmp/runner.log`
