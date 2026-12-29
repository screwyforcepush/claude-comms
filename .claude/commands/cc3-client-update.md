---
name: cc3 update
description: Use only if specifically requested by user. Update existing cc3 client.
---
Update the workflow runner client with latest changes from upstream.

The runner stays up until the last step. Everything that can fail (the pull, the CLI installs, the login check) happens first, so a failure leaves a working runner behind. This command is safe to run from a Steward's chat thread: the runner it replaces leaves that chat job running and the new runner adopts it.

## Step 1: Pull latest changes

```bash
npx claude-comms
```

This pulls the latest client files from upstream, including this command and the restart script used in Step 4. The running runner keeps the code it already loaded.

## Step 2: Sync Codex custom agents

Regenerate Codex custom agent TOML files from Claude agent definitions:

```bash
node .agents/tools/workflow/sync-codex-agents.mjs
```

## Step 3: Update global CLI tools

Update the same Node/npm install the runner uses. Run npm as the current user first; use sudo only if the global prefix is not writable by you. Under NVM, bare `sudo npm` usually resolves to a different Node and prefix, so it updates a copy the runner never runs.

```bash
node --version
npm config get prefix          # must contain the `claude` that `command -v claude` shows
npm install -g @openai/codex@latest @anthropic-ai/claude-code@latest
curl -fsSL https://antigravity.google/cli/install.sh | bash
```

## Step 4: Restart the runner

```bash
bash .agents/tools/workflow/restart-runner.sh
```

The script checks the Claude CLI and its login with a live request, in the environment the runner will get. It then stops the old runner, confirms it is gone, starts the new one detached from your shell, and waits for it to connect. Read its last lines for the verdict:

- `RUNNER UP` — done. If you are a chat job, it also confirms the new runner adopted you; your reply will post normally.
- `PREFLIGHT FAILED` — the old runner was not touched. Fix what it names (an expired login needs the user: see "Claude login for the runner" in `/cc3-client`) and run the script again.
- `NOT RESTARTED: other jobs are in flight` — the old runner was not touched. Do not work around this. Tell the user which jobs are running and stop here; the update is applied on disk and takes effect at the next restart.
- `RUNNER DID NOT COME UP` — there is no runner. Read the log lines it prints, fix the cause and run the script again. Do not end your turn before a runner is up: without one, nothing you say reaches the user.

## Step 5: Commit the client update

The update has likely changed files in the working tree — typically `.agents/` (including the regenerated Codex agent TOMLs from Step 2), `.claude/commands/`, and `CLAUDE.md`. Review `git status` and commit everything the update touched.

For the commit message, read `engineVersion` from `.agents/engine-manifest.json` and reference it, e.g. `chore: update claude-comms client to <engineVersion>`.

Tell the user the client has been updated and the runner is back online.
