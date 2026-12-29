#!/usr/bin/env npx tsx
/**
 * Workflow Runner Daemon
 *
 * Subscribes to Convex and executes jobs as they become ready.
 * Runs forever, reacting to database changes.
 *
 * Supports parallel job execution within groups:
 * - Scheduler returns ALL pending jobs in a ready group
 * - Runner executes them in parallel
 * - When group completes, aggregated results go to PM
 *
 * Usage:
 *   nohup npx tsx runner.ts > /tmp/runner.log 2>&1 &
 *
 * Config via config.json in same directory.
 */

import { ConvexClient } from "convex/browser";
import { anyApi } from "convex/server";
import { spawn } from "child_process";
import { readFileSync } from "fs";
import { dirname, isAbsolute, join } from "path";
import { fileURLToPath } from "url";

// Prompt building (extracted module)
import {
  Assignment,
  Job,
  JobGroup,
  ChatJobContext,
  AccumulatedJobResult,
  buildPrompt,
  buildChatPrompt,
  buildTriagePrompt,
  SignalDigest,
  parseChatContext,
  isChatJob,
  determinePromptType,
} from "./lib/prompts.js";
import { type ChainGroup, type GuardianCheckpoint } from "./lib/guardian-checkpoint.js";
import { decidePmCompletion } from "./lib/pm-completion.js";

// Harness executor (file-based event streaming for crash resilience)
import { HarnessExecutor, Harness, OrphanInfo, ExecutionCallbacks, removeLegacyAgyHookEntry } from "./lib/harness-executor.js";
import { resolveClaudeBashTimeoutMs } from "./lib/claude-runtime.js";

// Harness defaults (namespace-scoped harness+model config)
import { HarnessDefaults, resolveJobType, DEFAULT_HARNESS_DEFAULTS } from "./lib/harness-defaults.js";

// File tracker utilities for orphan reconciliation
import { writeJobStatus, utcNowIso, orphanKind, planOrphan, TimeoutReason } from "./lib/file-tracker.js";

// Stream metrics extraction
import {
  METRICS_HEARTBEAT_MS,
  createMetricsState,
  formatContextPressure,
  recordMetricsEvent,
} from "./lib/metrics.js";
import { composeNotificationBody } from "./lib/notify-lib.js";

// Prefix all console output with a UTC timestamp — runner.log is append-only
// (via run-runner.sh) and untimestamped lines are impossible to correlate.
for (const level of ["log", "warn", "error"] as const) {
  const original = console[level].bind(console);
  console[level] = (...args: unknown[]) => original(`[${utcNowIso()}]`, ...args);
}

// Use anyApi for dynamic function references (works with ConvexClient)
const api = anyApi;

// Chat job from chatJobs table (separate from assignment jobs)
interface ChatJob {
  _id: string;
  _creationTime: number;
  threadId: string;
  namespaceId: string;
  harness: "claude" | "codex" | "gemini";
  model?: string;
  context: string;
  status: "pending" | "running" | "complete" | "failed";
  result?: string;
  startedAt?: number;
  completedAt?: number;
  createdAt: number;
}

// Config
interface Config {
  convexUrl: string;
  namespace: string;
  password: string;
  timeoutMs: number;
  idleTimeoutMs?: number;
  /** Foreground Bash ceiling for Claude jobs. Must be below idleTimeoutMs; derived as idle minus 1 min when absent. */
  claudeBashTimeoutMs?: number;
  claudeExecutionMode?: "headless" | "interactive";
  claudeInteractiveSettingsPath?: string;
  claudeInteractiveSettingSources?: string;
  claudeInteractiveStopGraceMs?: number;
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const configPath = join(__dirname, "config.json");
const config: Config = JSON.parse(readFileSync(configPath, "utf-8"));

// Refuses to start on a Bash ceiling at or above the idle timer: that pair
// turns a harness "timed out" back into a runner "stalled".
const claudeBashTimeoutMs = resolveClaudeBashTimeoutMs(config);

// Crews retry transient provider errors in-process up to this bound; chat jobs
// never get it (the user is the retry). The runner's own idle timer still
// applies during the wait, so a silent retry backoff is bounded by it too.
const CREW_RETRY_WATCHDOG_MAX_WAIT_MS = 15 * 60 * 1000;

// Human/PM-facing descriptions of the two distinct timeout causes
function describeTimeout(reason: TimeoutReason): string {
  return reason === "idle_timeout"
    ? `Idle timeout after ${config.idleTimeoutMs}ms with no events (agent stalled)`
    : `Max-duration timeout after ${config.timeoutMs}ms`;
}

function describeTimeoutForChat(reason: TimeoutReason): string {
  return reason === "idle_timeout"
    ? `Agent stalled — no events for ${Math.round((config.idleTimeoutMs ?? 0) / 1000)}s. Partial response shown above.`
    : `Agent hit the ${Math.round(config.timeoutMs / 1000)}s max duration. Partial response shown above.`;
}

// Project root is 3 levels up from .agents/tools/workflow
const projectRoot = join(__dirname, "..", "..", "..");

function resolveProjectPath(path: string | undefined): string | undefined {
  if (!path) return undefined;
  return isAbsolute(path) ? path : join(projectRoot, path);
}

function spawnReflection(jobId: string): void {
  try {
    const child = spawn(
      "npx",
      ["tsx", join(__dirname, "reflect-spawn.ts"), jobId],
      {
        detached: true,
        stdio: "ignore",
        cwd: __dirname,
        env: process.env,
      }
    );
    child.on("error", () => {
      // Silent: reflection coverage is the alarm.
    });
    child.unref();
  } catch {
    // Silent: reflection coverage is the alarm.
  }
}

// State
let client: ConvexClient | null = null;
let unsubscribeJobs: (() => void) | null = null;
let unsubscribeChatJobs: (() => void) | null = null;
let unsubscribeHitList: (() => void) | null = null;
let unsubscribeSignalBatches: (() => void) | null = null;

// Track jobs killed by user (for "Killed by user" reason in onFail)
const killedJobIds = new Set<string>();

// Harness executor (handles process spawning, file-based event streaming, orphan recovery)
const executor = new HarnessExecutor({
  timeoutMs: config.timeoutMs,
  idleTimeoutMs: config.idleTimeoutMs,
  claudeBashTimeoutMs,
  cwd: projectRoot,
  claudeExecutionMode: config.claudeExecutionMode ?? "headless",
  claudeInteractiveSettingsPath: resolveProjectPath(config.claudeInteractiveSettingsPath),
  claudeInteractiveSettingSources: config.claudeInteractiveSettingSources,
  claudeInteractiveStopGraceMs: config.claudeInteractiveStopGraceMs,
});

// agy now streams NDJSON on stdout; the global hook earlier runners installed
// in ~/.gemini/config/hooks.json points at a script that no longer exists.
if (removeLegacyAgyHookEntry()) {
  console.log("[Runner] Removed legacy workflow-runner-agy-events hook from ~/.gemini/config/hooks.json");
}

async function fetchHarnessDefaults(namespaceId: string): Promise<HarnessDefaults> {
  try {
    const defaults = await client!.query(api.namespaces.getHarnessDefaults, {
      password: config.password,
      namespaceId: namespaceId as any,
    });
    return defaults as HarnessDefaults;
  } catch {
    return DEFAULT_HARNESS_DEFAULTS;
  }
}

// Save assistant response to chat thread
async function saveChatResponse(
  threadId: string,
  content: string,
  opts?: { hint?: string; failed?: boolean }
): Promise<void> {
  try {
    const msg: Record<string, any> = {
      password: config.password,
      threadId: threadId as any,
      role: "assistant",
      content,
    };
    if (opts?.hint) msg.hint = opts.hint;
    await client!.mutation(api.chatMessages.add, msg);
    console.log(`[Chat] Saved assistant response to thread ${threadId}`);
    try {
      await client!.mutation(api.notifications.post, {
        password: config.password,
        threadId: threadId as any,
        body: composeNotificationBody({ content, hint: opts?.hint, failed: opts?.failed }),
      });
    } catch (e) {
      console.error(`[Chat] Failed to post notification for thread ${threadId}:`, e);
    }
  } catch (e) {
    console.error(`[Chat] Failed to save response:`, e);
  }
}

// Save Claude session_id to thread for session resume
async function saveSessionId(threadId: string, sessionId: string): Promise<void> {
  try {
    await client!.mutation(api.chatThreads.updateSessionId, {
      password: config.password,
      id: threadId as any,
      sessionId,
    });
    console.log(`[Chat] Saved session_id ${sessionId} to thread ${threadId}`);
  } catch (e) {
    console.error(`[Chat] Failed to save session_id:`, e);
  }
}

// Save lastPromptMode to thread for differential prompting
async function saveLastPromptMode(
  threadId: string,
  mode: "jam" | "cook"
): Promise<void> {
  try {
    await client!.mutation(api.chatThreads.updateLastPromptMode, {
      password: config.password,
      id: threadId as any,
      lastPromptMode: mode,
    });
    console.log(`[Chat] Saved lastPromptMode ${mode} to thread ${threadId}`);
  } catch (e) {
    console.error(`[Chat] Failed to save lastPromptMode:`, e);
  }
}

// Guardian Mode: Trigger PO evaluation at a convergence checkpoint
interface ChatThread {
  _id: string;
  mode: "jam" | "cook" | "guardian";
  assignmentId?: string;
  claudeSessionId?: string;
  namespaceId: string;
}

async function triggerGuardianEvaluation(
  assignment: Assignment,
  pmResult: string,
  checkpoint: GuardianCheckpoint
): Promise<void> {
  try {
    const guardianThread: ChatThread | null = await client!.query(
      api.chatThreads.getGuardianThread,
      { password: config.password, assignmentId: assignment._id as any }
    );

    if (!guardianThread) {
      console.log(`[Guardian] No guardian thread for assignment ${assignment._id}`);
      return;
    }

    console.log(`[Guardian] Found guardian thread ${guardianThread._id}, triggering evaluation`);

    let pmMessageId: string;
    try {
      pmMessageId = await client!.mutation(api.chatMessages.add, {
        password: config.password,
        threadId: guardianThread._id as any,
        role: "pm",
        content: pmResult,
      });
      console.log(`[Guardian] Inserted PM response as message in thread`);
    } catch (msgError) {
      console.error(`[Guardian] Failed to insert PM message:`, msgError);
      throw new Error(`Guardian PM message insert failed: ${msgError}`);
    }

    try {
      await client!.mutation(api.chatJobs.trigger, {
        password: config.password,
        threadId: guardianThread._id as any,
        triggerMessageId: pmMessageId as any,
        isGuardianEvaluation: true,
        checkpoint,
      });
      console.log(`[Guardian] Triggered PO evaluation chatJob`);
    } catch (triggerError) {
      console.error(`[Guardian] Failed to trigger evaluation job:`, triggerError);
      throw new Error(`Guardian evaluation trigger failed: ${triggerError}`);
    }
  } catch (e) {
    console.error(`[Guardian] Evaluation failed for assignment ${assignment._id}:`, e);
  }
}

// Completion Summary: prefer the guardian thread, otherwise the assignment's jam/cook thread
async function triggerCompletionSummary(
  assignment: Assignment,
  pmResult: string
): Promise<void> {
  try {
    const thread: ChatThread | null = await client!.query(
      api.chatThreads.getCompletionThread,
      { password: config.password, assignmentId: assignment._id as any }
    );

    if (!thread) {
      console.log(`[Completion] No completion thread for assignment ${assignment._id}`);
      return;
    }

    console.log(`[Completion] Found thread ${thread._id}, triggering executive summary`);

    const pmMessageId: string = await client!.mutation(api.chatMessages.add, {
      password: config.password,
      threadId: thread._id as any,
      role: "pm",
      content: pmResult,
    });

    await client!.mutation(api.chatJobs.trigger, {
      password: config.password,
      threadId: thread._id as any,
      triggerMessageId: pmMessageId as any,
      isCompletionSummary: true,
    });
    console.log(`[Completion] Triggered executive summary chatJob for thread ${thread._id}`);
  } catch (e) {
    console.error(`[Completion] Summary failed for assignment ${assignment._id}:`, e);
  }
}

// Block Assessment: deliver the PM's questions through the same guardian-first route as completion.
// @see docs/project/spec/mental-model.md § The Machine — Roles and What Each Layer Deliberately Lacks
async function triggerBlockAssessment(
  assignment: Assignment,
  pmResult: string,
  blockedReason: string
): Promise<void> {
  try {
    const thread: ChatThread | null = await client!.query(
      api.chatThreads.getCompletionThread,
      { password: config.password, assignmentId: assignment._id as any }
    );

    if (!thread) {
      console.log(`[Block] No assessment thread for assignment ${assignment._id}`);
      return;
    }

    const pmMessageId: string = await client!.mutation(api.chatMessages.add, {
      password: config.password,
      threadId: thread._id as any,
      role: "pm",
      content: pmResult,
    });

    await client!.mutation(api.chatJobs.trigger, {
      password: config.password,
      threadId: thread._id as any,
      triggerMessageId: pmMessageId as any,
      isBlockAssessment: true,
      blockedReason,
    });
    console.log(`[Block] Triggered block assessment chatJob for thread ${thread._id}`);
  } catch (e) {
    console.error(`[Block] Assessment failed for assignment ${assignment._id}:`, e);
  }
}

// Job execution (uses HarnessExecutor for crash-resilient file-based streaming)
async function executeJob(
  job: Job,
  group: JobGroup,
  assignment: Assignment,
  accumulatedResults: AccumulatedJobResult[],
  previousNonPmGroupResults: AccumulatedJobResult[],
  r1GroupResults: AccumulatedJobResult[]
): Promise<void> {
  const jobId = job._id;
  const isChat = isChatJob(job);
  let chatContext: ChatJobContext | null = null;

  console.log(`[${jobId}] Starting ${job.jobType} job (${job.harness})${isChat ? ' [CHAT]' : ''}`);

  // Build prompt FIRST (before marking as running, so we can save it)
  let prompt: string;

  if (isChat) {
    chatContext = parseChatContext(job.context || "{}");
    if (!chatContext) {
      console.error(`[${jobId}] Invalid chat context, failing job`);
      await client!.mutation(api.jobs.fail, {
        password: config.password,
        id: jobId,
        result: "Invalid chat context provided",
      });
      return;
    }
    prompt = buildChatPrompt(chatContext, config.namespace);
    const resumeInfo = chatContext.claudeSessionId
      ? ` (resuming session ${chatContext.claudeSessionId.slice(0, 8)}...)`
      : ' (new session)';
    console.log(`[${jobId}] Chat mode: ${chatContext.mode}, thread: ${chatContext.threadId}${resumeInfo}`);
  } else {
    prompt = buildPrompt(
      group,
      assignment,
      job,
      accumulatedResults,
      previousNonPmGroupResults,
      r1GroupResults
    );
  }

  // Mark job as running with prompt for visibility
  await client!.mutation(api.jobs.start, { password: config.password, id: jobId, prompt });

  const metrics = createMetricsState();

  const flushMetrics = async (): Promise<void> => {
    if (!client) return;
    const update: {
      password: string;
      id: string;
      toolCallCount?: number;
      subagentCount?: number;
      lastEventAt?: number;
    } = { password: config.password, id: jobId };
    let changed = false;

    if (metrics.toolCallCount !== metrics.lastFlushedToolCallCount) {
      update.toolCallCount = metrics.toolCallCount;
      metrics.lastFlushedToolCallCount = metrics.toolCallCount;
      changed = true;
    }

    if (metrics.subagentCount !== metrics.lastFlushedSubagentCount) {
      update.subagentCount = metrics.subagentCount;
      metrics.lastFlushedSubagentCount = metrics.subagentCount;
      changed = true;
    }

    if (metrics.lastEventAt !== metrics.lastFlushedEventAt) {
      update.lastEventAt = metrics.lastEventAt ?? undefined;
      metrics.lastFlushedEventAt = metrics.lastEventAt;
      changed = true;
    }

    if (!changed) return;

    try {
      await client!.mutation(api.jobs.updateMetrics, update);
    } catch (e) {
      console.error(`[${jobId}] Failed to update job metrics:`, e);
    }
  };

  const ensureHeartbeat = (): void => {
    if (metrics.heartbeat) return;
    metrics.heartbeat = setInterval(() => {
      void flushMetrics();
    }, METRICS_HEARTBEAT_MS);
  };

  const stopHeartbeat = (): void => {
    if (!metrics.heartbeat) return;
    clearInterval(metrics.heartbeat);
    metrics.heartbeat = null;
  };

  // Execute via HarnessExecutor (file-based streaming, crash-resilient)
  const env: Record<string, string> = {
    WORKFLOW_ASSIGNMENT_ID: assignment._id,
    WORKFLOW_GROUP_ID: group._id,
    WORKFLOW_JOB_ID: job._id,
  };
  if (job.jobType === "pm") {
    env.WORKFLOW_ARTIFACTS = assignment.artifacts || "";
    env.WORKFLOW_DECISIONS = assignment.decisions || "";
  }
  // Crews run without auto-memory: they get everything they need from the
  // assignment spec, so a crew-side memory read is a context tax and a crew-side
  // write is unsupervised churn. Chat jobs (Steward) keep memory.
  if (!isChat) {
    env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = "1";
  }

  executor.execute(
    {
      jobId,
      harness: job.harness as Harness,
      prompt,
      model: (job as any).model || undefined,
      sessionId: isChat && chatContext?.claudeSessionId ? chatContext.claudeSessionId : undefined,
      // Chat jobs fail fast on provider errors; the user re-sends.
      retryWatchdogMaxWaitMs: isChat ? undefined : CREW_RETRY_WATCHDOG_MAX_WAIT_MS,
      env,
    },
    {
      onEvent: (event) => {
        recordMetricsEvent(job.harness as Harness, event, metrics);
        ensureHeartbeat();
      },
      onComplete: async (result, sessionId, exitForced) => {
        stopHeartbeat();
        try {
          const res = await client!.mutation(api.jobs.complete, {
            password: config.password,
            id: jobId,
            result,
            toolCallCount: metrics.toolCallCount,
            subagentCount: metrics.subagentCount,
            totalTokens: metrics.totalTokens ?? undefined,
            lastEventAt: metrics.lastEventAt ?? undefined,
            sessionId: sessionId || undefined,
            exitForced: exitForced || undefined,
          });
          if (isChat && chatContext) {
            const pressureLine = metrics.contextPressure != null
              ? formatContextPressure(metrics.contextPressure)
              : undefined;
            const forceKillLine = exitForced
              ? "Background processes were force-killed. Tell me to nohup if persistence is desired."
              : undefined;
            const hint = [pressureLine, forceKillLine].filter(Boolean).join(" ") || undefined;
            await saveChatResponse(chatContext.threadId, result, { hint });
            if (sessionId) {
              await saveSessionId(chatContext.threadId, sessionId);
            }
          } else {
            // groupCompleted is the exactly-once token: only the mutation that
            // flipped the group terminal runs group-completion side effects.
            // ?? true tolerates an older Convex deploy (no return value) by
            // degrading to legacy always-call behavior instead of stalling.
            if (res?.groupCompleted ?? true) {
              await handleGroupCompletion(group, assignment);
            }
            spawnReflection(jobId);
          }
        } catch (e) {
          console.error(`[${jobId}] Error in onComplete:`, e);
        }
      },
      onFail: async (reason, partialResult, exitForced, sessionId) => {
        stopHeartbeat();
        const wasKilled = killedJobIds.delete(jobId);
        const effectiveReason = wasKilled ? "Killed by user" : reason;
        try {
          const res = await client!.mutation(api.jobs.fail, {
            password: config.password,
            id: jobId,
            result: partialResult || effectiveReason,
            toolCallCount: metrics.toolCallCount,
            subagentCount: metrics.subagentCount,
            totalTokens: metrics.totalTokens ?? undefined,
            lastEventAt: metrics.lastEventAt ?? undefined,
            sessionId: sessionId || undefined,
            exitForced: exitForced || undefined,
          });
          if (isChat && chatContext) {
            await saveChatResponse(
              chatContext.threadId,
              partialResult || "",
              { hint: wasKilled ? "Killed by user." : `Agent failed (${reason}). Partial response shown above.`, failed: true }
            );
          } else {
            if (res?.groupCompleted ?? true) {
              await handleGroupCompletion(group, assignment);
            }
            spawnReflection(jobId);
          }
        } catch (e) {
          console.error(`[${jobId}] Error in onFail:`, e);
        }
      },
      onRateLimit: async (rateLimitInfo, partialResult) => {
        stopHeartbeat();
        try {
          await client!.mutation(api.jobs.rateLimited, {
            password: config.password,
            id: jobId,
            resetsAt: rateLimitInfo.resetsAt,
            rateLimitType: rateLimitInfo.rateLimitType,
          });
          console.log(`[${jobId}] Rate limited (${rateLimitInfo.rateLimitType}), retry scheduled for ${new Date(rateLimitInfo.resetsAt * 1000).toISOString()}`);
          // Do NOT call handleGroupCompletion — group stays in progress
        } catch (e) {
          console.error(`[${jobId}] Error in onRateLimit:`, e);
        }
      },
      onTimeout: async (partialResult, sessionId, reason) => {
        stopHeartbeat();
        try {
          const res = await client!.mutation(api.jobs.fail, {
            password: config.password,
            id: jobId,
            result: `${describeTimeout(reason)}. Partial result:\n${partialResult}`,
            toolCallCount: metrics.toolCallCount,
            subagentCount: metrics.subagentCount,
            totalTokens: metrics.totalTokens ?? undefined,
            lastEventAt: metrics.lastEventAt ?? undefined,
            sessionId: sessionId || undefined,
          });
          if (isChat && chatContext) {
            await saveChatResponse(
              chatContext.threadId,
              partialResult || "",
              { hint: describeTimeoutForChat(reason), failed: true }
            );
          } else {
            if (res?.groupCompleted ?? true) {
              await handleGroupCompletion(group, assignment);
            }
            spawnReflection(jobId);
          }
        } catch (e) {
          console.error(`[${jobId}] Error in onTimeout:`, e);
        }
      },
    }
  );
}

// Handle group completion - check if all jobs done, trigger PM if needed.
// Callers gate this on the groupCompleted token from jobs.complete/fail, so
// under a current Convex deploy it runs exactly once per group finalization;
// the terminal re-check below is a sanity guard for the legacy fallback path.
async function handleGroupCompletion(
  group: JobGroup,
  assignment: Assignment
): Promise<void> {
  // Re-fetch group with jobs to get current status
  const currentGroup = await client!.query(api.jobs.getGroupWithJobs, { password: config.password, id: group._id });
  if (!currentGroup) {
    console.error(`[${group._id}] Group not found`);
    return;
  }

  // If group not yet complete, another job is still running
  if (currentGroup.status !== "complete" && currentGroup.status !== "failed") {
    console.log(`[${group._id}] Group still in progress (status: ${currentGroup.status})`);
    return;
  }

  console.log(`[${group._id}] Group completed (status: ${currentGroup.status})`);

  // Check job types in this group to determine behavior
  const jobs = currentGroup.jobs || [];
  const hasPMJob = jobs.some((j: Job) => j.jobType === "pm");

  // A Block reaches the Steward immediately; active work follows checkpoint cadence.
  // @see docs/project/spec/mental-model.md § The Machine — Roles and What Each Layer Deliberately Lacks
  if (hasPMJob) {
    // The PM may have blocked after executeJob captured its assignment snapshot.
    const currentAssignment: Assignment | null = await client!.query(api.assignments.get, {
      password: config.password,
      id: assignment._id as any,
    });
    if (!currentAssignment) {
      console.warn(`[${group._id}] Assignment ${assignment._id} not found after PM completion`);
      return;
    }

    // Find the PM job's result (not aggregatedResult with headers)
    const pmJob = jobs.find((j: Job) => j.jobType === "pm" && j.result);
    const pmResult = pmJob?.result || "";
    const chain: ChainGroup[] = currentAssignment.status === "blocked" ? [] : await client!.query(api.assignments.getChainShape, {
      password: config.password,
      id: assignment._id as any,
    });
    const wake = decidePmCompletion(currentAssignment, chain, group._id);
    switch (wake.kind) {
      case "blocked":
        await triggerBlockAssessment(currentAssignment, pmResult, wake.blockedReason);
        return;
      case "final":
        await checkAndCompleteAssignment(assignment._id, group._id, currentAssignment, pmResult);
        break;
      case "checkpoint":
        await triggerGuardianEvaluation(currentAssignment, pmResult, wake.checkpoint);
        break;
      case "none":
        if (!chain.some(g => g._id === group._id)) {
          console.warn(`[${group._id}] Completed PM group missing from assignment ${assignment._id} chain`);
        } else {
          console.log(`[${group._id}] No guardian checkpoint`);
        }
        break;
    }
    return;
  }

  // Regular group: if next group exists, let scheduler handle it
  if (currentGroup.nextGroupId) {
    console.log(`[${group._id}] Next group exists, scheduler will pick it up`);
    return;
  }

  // No next group and not PM/document - trigger PM review
  const failed = currentGroup.status === "failed";
  await triggerPMGroup(group, assignment, failed);
}

// Check if all groups in assignment are done, if so mark complete
async function checkAndCompleteAssignment(
  assignmentId: string,
  completedGroupId: string,
  assignment: Assignment,
  pmResult: string
): Promise<void> {
  const groups = await client!.query(api.jobs.listGroups, { password: config.password, assignmentId: assignmentId as any });

  const hasIncompleteGroups = groups.some(
    (g: JobGroup) => g.status === "pending" || g.status === "running"
  );

  if (hasIncompleteGroups) {
    console.log(`[${completedGroupId}] Assignment ${assignmentId} still has incomplete groups`);
    return;
  }

  console.log(`[${completedGroupId}] All groups done, marking assignment ${assignmentId} as complete`);
  const completion = await client!.mutation(api.assignments.complete, {
    password: config.password,
    id: assignmentId,
  });
  if (!completion.completed) {
    console.log(`[${completedGroupId}] Assignment ${assignmentId} completion refused (status: ${completion.status})`);
    return;
  }

  // Drop an executive summary into the preferred completion thread.
  await triggerCompletionSummary(assignment, pmResult);
}

// PM group triggering
async function triggerPMGroup(
  completedGroup: JobGroup,
  assignment: Assignment,
  failed: boolean
): Promise<void> {
  const jobType = "pm";
  const context = failed
    ? `Previous group failed. Diagnose issues, decide recovery, and choose next job(s).`
    : undefined;

  console.log(`[${completedGroup._id}] Triggering ${jobType} group`);

  // Resolve harness+model from namespace config
  const defaults = await fetchHarnessDefaults(assignment.namespaceId);
  const resolved = resolveJobType(defaults, jobType);
  const entry = Array.isArray(resolved) ? resolved[0] : resolved;

  await client!.mutation(api.jobs.insertGroupAfter, {
    password: config.password,
    afterGroupId: completedGroup._id,
    jobs: [{
      jobType,
      harness: entry.harness,
      model: entry.model,
      context,
    }],
  });
}

// Scheduler interfaces
interface ReadyJob {
  job: Job;
  group: JobGroup;
  assignment: Assignment;
  accumulatedResults: AccumulatedJobResult[];
  previousNonPmGroupResults: AccumulatedJobResult[];
  r1GroupResults: AccumulatedJobResult[];
}

interface ReadyChatJob {
  chatJob: ChatJob;
}

async function processQueue(readyJobs: ReadyJob[]): Promise<void> {
  if (readyJobs.length === 0) return;

  // Filter out jobs we're already running (tracked by executor)
  const newJobs = readyJobs.filter((r) => !executor.isTracking(r.job._id));
  if (newJobs.length === 0) return;

  console.log(`[Queue] ${newJobs.length} new jobs to execute (parallel if same group)`);

  // Execute all ready jobs - scheduler already handles group logic
  for (const {
    job,
    group,
    assignment,
    accumulatedResults,
    previousNonPmGroupResults,
    r1GroupResults,
  } of newJobs) {
    // Double-check assignment status before executing
    const currentAssignment = await client!.query(api.assignments.get, {
      password: config.password,
      id: assignment._id,
    });
    if (currentAssignment?.status === "blocked") {
      console.log(`[${job._id}] Assignment ${assignment._id} is blocked, skipping`);
      continue;
    }

    executeJob(
      job,
      group,
      assignment,
      accumulatedResults,
      previousNonPmGroupResults,
      r1GroupResults
    ).catch((e) => {
      console.error(`Error executing job ${job._id}:`, e);
    });
  }
}

/**
 * Where a chat job's outcome is owed: the chat job record, the thread's reply,
 * its session and its notification. One definition, so a chat adopted after a
 * runner restart ends exactly like one that ran start to finish.
 * @see docs/project/spec/mental-model.md#mm-self-surgery
 */
function chatJobCallbacks(
  jobId: string,
  harness: Harness,
  chatContext: ChatJobContext
): ExecutionCallbacks {
  const metrics = createMetricsState();

  const flushMetrics = async (): Promise<void> => {
    if (!client) return;
    const update: {
      password: string;
      id: string;
      toolCallCount?: number;
      subagentCount?: number;
      lastEventAt?: number;
    } = { password: config.password, id: jobId };
    let changed = false;

    if (metrics.toolCallCount !== metrics.lastFlushedToolCallCount) {
      update.toolCallCount = metrics.toolCallCount;
      metrics.lastFlushedToolCallCount = metrics.toolCallCount;
      changed = true;
    }

    if (metrics.subagentCount !== metrics.lastFlushedSubagentCount) {
      update.subagentCount = metrics.subagentCount;
      metrics.lastFlushedSubagentCount = metrics.subagentCount;
      changed = true;
    }

    if (metrics.lastEventAt !== metrics.lastFlushedEventAt) {
      update.lastEventAt = metrics.lastEventAt ?? undefined;
      metrics.lastFlushedEventAt = metrics.lastEventAt;
      changed = true;
    }

    if (!changed) return;

    try {
      await client!.mutation(api.chatJobs.updateMetrics, update);
    } catch (e) {
      console.error(`[${jobId}] Failed to update chat job metrics:`, e);
    }
  };

  const ensureHeartbeat = (): void => {
    if (metrics.heartbeat) return;
    metrics.heartbeat = setInterval(() => {
      void flushMetrics();
    }, METRICS_HEARTBEAT_MS);
  };

  const stopHeartbeat = (): void => {
    if (!metrics.heartbeat) return;
    clearInterval(metrics.heartbeat);
    metrics.heartbeat = null;
  };

  return {
    onEvent: (event) => {
      recordMetricsEvent(harness, event, metrics);
      ensureHeartbeat();
    },
    onComplete: async (result, sessionId, exitForced) => {
      stopHeartbeat();
      try {
        await client!.mutation(api.chatJobs.complete, {
          password: config.password,
          id: jobId,
          result,
          toolCallCount: metrics.toolCallCount,
          subagentCount: metrics.subagentCount,
          totalTokens: metrics.totalTokens ?? undefined,
          lastEventAt: metrics.lastEventAt ?? undefined,
          exitForced: exitForced || undefined,
        });
        const pressureLine = metrics.contextPressure != null
          ? formatContextPressure(metrics.contextPressure)
          : undefined;
        const forceKillLine = exitForced
          ? "Background processes were force-killed. Tell me to nohup if persistence is desired."
          : undefined;
        const hint = [pressureLine, forceKillLine].filter(Boolean).join(" ") || undefined;
        await saveChatResponse(chatContext.threadId, result, { hint });
        if (sessionId) {
          // Route session save: guardian mode saves to per-assignment map
          // One thread, one session: every mode saves to the thread session.
          // @see docs/project/spec/mental-model.md#mm-one-thread-one-session
          await saveSessionId(chatContext.threadId, sessionId);
        }
        if (!chatContext.isGuardianEvaluation && !chatContext.isCompletionSummary && !chatContext.isBlockAssessment) {
          await saveLastPromptMode(chatContext.threadId, chatContext.effectivePromptMode);
        }
      } catch (e) {
        console.error(`[${jobId}] Error in onComplete:`, e);
        try {
          await saveChatResponse(chatContext.threadId,
            `I completed processing but encountered a system error saving the result. Please check the logs.`
          );
        } catch {
          // Ignore - best effort
        }
      }
    },
    onFail: async (reason, partialResult, exitForced) => {
      stopHeartbeat();
      const wasKilled = killedJobIds.delete(jobId);
      const effectiveReason = wasKilled ? "Killed by user" : reason;
      try {
        await client!.mutation(api.chatJobs.fail, {
          password: config.password,
          id: jobId,
          result: partialResult || effectiveReason,
          toolCallCount: metrics.toolCallCount,
          subagentCount: metrics.subagentCount,
          totalTokens: metrics.totalTokens ?? undefined,
          lastEventAt: metrics.lastEventAt ?? undefined,
          exitForced: exitForced || undefined,
        });
        await saveChatResponse(
          chatContext.threadId,
          partialResult || "",
          { hint: wasKilled ? "Killed by user." : `Agent failed (${reason}). Partial response shown above.`, failed: true }
        );
      } catch (e) {
        console.error(`[${jobId}] Error in onFail:`, e);
      }
    },
    onTimeout: async (partialResult, _sessionId, reason) => {
      stopHeartbeat();
      try {
        await client!.mutation(api.chatJobs.fail, {
          password: config.password,
          id: jobId,
          result: `${describeTimeout(reason)}. Partial result:\n${partialResult}`,
          toolCallCount: metrics.toolCallCount,
          subagentCount: metrics.subagentCount,
          totalTokens: metrics.totalTokens ?? undefined,
          lastEventAt: metrics.lastEventAt ?? undefined,
        });
        await saveChatResponse(
          chatContext.threadId,
          partialResult || "",
          { hint: describeTimeoutForChat(reason), failed: true }
        );
      } catch (e) {
        console.error(`[${jobId}] Error in onTimeout:`, e);
      }
    },
  };
}

// Chat job execution (separate from assignment jobs, uses HarnessExecutor)
async function executeChatJob(chatJob: ChatJob): Promise<void> {
  const jobId = chatJob._id;
  console.log(`[${jobId}] Starting chat job (${chatJob.harness})`);

  const chatContext = parseChatContext(chatJob.context);
  if (!chatContext) {
    console.error(`[${jobId}] Invalid chat context, failing job`);
    await client!.mutation(api.chatJobs.fail, {
      password: config.password,
      id: jobId,
      result: "Invalid chat context provided",
    });
    return;
  }

  const promptType = determinePromptType(chatContext);
  const prompt = buildChatPrompt(chatContext, config.namespace);
  const resumeInfo = chatContext.claudeSessionId
    ? ` (resuming session ${chatContext.claudeSessionId.slice(0, 8)}...)`
    : " (new session)";
  console.log(`[${jobId}] Chat mode: ${chatContext.mode}, prompt: ${promptType}, thread: ${chatContext.threadId}${resumeInfo}`);

  await client!.mutation(api.chatJobs.start, { password: config.password, id: jobId, prompt });

  // Execute via HarnessExecutor (file-based streaming, crash-resilient)
  executor.execute(
    {
      jobId,
      kind: "chat",
      harness: chatJob.harness as Harness,
      prompt,
      model: chatJob.model || undefined,
      sessionId: chatContext.claudeSessionId || undefined,
      forkSession: chatContext.forkSession || undefined,
      env: {
        WORKFLOW_THREAD_ID: chatContext.threadId,
        WORKFLOW_NAMESPACE_ID: chatContext.namespaceId,
      },
    },
    chatJobCallbacks(jobId, chatJob.harness as Harness, chatContext)
  );
}

async function processChatQueue(readyChatJobs: ReadyChatJob[]): Promise<void> {
  if (readyChatJobs.length === 0) return;

  // Filter out jobs we're already running (tracked by executor)
  const newJobs = readyChatJobs.filter((r) => !executor.isTracking(r.chatJob._id));
  if (newJobs.length === 0) return;

  for (const { chatJob } of newJobs) {
    executeChatJob(chatJob).catch((e) => {
      console.error(`Error executing chat job ${chatJob._id}:`, e);
    });
  }
}

// Signal triage: one run per sealed batch, outside threads and assignments.
// @see docs/project/spec/mental-model.md#mm-signals
interface ReadySignalBatch {
  batch: { _id: string; harness: Harness; model?: string };
  signals: SignalDigest[];
}

// The engine fails a run it has not heard back from; give it the runner's own
// max duration plus slack, so the runner's verdict always arrives first.
const TRIAGE_LEASE_SLACK_MS = 5 * 60 * 1000;

async function executeTriageBatch({ batch, signals }: ReadySignalBatch): Promise<void> {
  const batchId = batch._id;
  const prompt = buildTriagePrompt(config.namespace, signals);

  const { started } = await client!.mutation(api.signals.startBatch, {
    password: config.password,
    id: batchId,
    prompt,
    leaseMs: config.timeoutMs + TRIAGE_LEASE_SLACK_MS,
  });
  if (!started) return;
  console.log(`[${batchId}] Starting triage of ${signals.length} signal(s) (${batch.harness})`);

  const metrics = createMetricsState();
  const report = async (outcome: "completeBatch" | "failBatch", result: string): Promise<void> => {
    try {
      await client!.mutation(api.signals[outcome], {
        password: config.password,
        id: batchId,
        result,
        toolCallCount: metrics.toolCallCount,
        totalTokens: metrics.totalTokens ?? undefined,
      });
    } catch (e) {
      console.error(`[${batchId}] Failed to report triage ${outcome}:`, e);
    }
  };

  executor.execute(
    {
      jobId: batchId,
      kind: "triage",
      harness: batch.harness,
      prompt,
      model: batch.model || undefined,
      // Unattended like a crew: a provider blip is retried in-process.
      retryWatchdogMaxWaitMs: CREW_RETRY_WATCHDOG_MAX_WAIT_MS,
      // Auto-memory stays on: triage reads the Steward's memory to judge who a
      // signal is from and whether it matters. Not writing to it is the
      // template's rule; the harness has no read-only switch.
      // @see docs/project/spec/mental-model.md#mm-memory-one-writer
      env: {
        WORKFLOW_SIGNAL_BATCH_ID: batchId,
      },
    },
    {
      onEvent: (event) => recordMetricsEvent(batch.harness, event, metrics),
      onComplete: (result) => void report("completeBatch", result),
      onFail: (reason, partialResult) => void report("failBatch", partialResult || reason),
      onTimeout: (partialResult, _sessionId, reason) =>
        void report("failBatch", `${describeTimeout(reason)}. Partial result:\n${partialResult}`),
    }
  );
}

async function processSignalBatches(ready: ReadySignalBatch[]): Promise<void> {
  for (const entry of ready) {
    if (executor.isTracking(entry.batch._id)) continue;
    executeTriageBatch(entry).catch((e) => {
      console.error(`Error executing triage batch ${entry.batch._id}:`, e);
    });
  }
}

// Kill handler - processes hit list from Convex subscription
function processHitList(hitList: { jobIds: string[]; chatJobIds: string[] }): void {
  const allIds = [...hitList.jobIds, ...hitList.chatJobIds];
  if (allIds.length === 0) return;

  for (const id of allIds) {
    if (!executor.isTracking(id)) continue;
    console.log(`[Kill] Kill requested for ${id}, sending SIGTERM`);
    killedJobIds.add(id);
    const handle = executor.getHandle(id);
    if (handle) handle.kill();
  }
}

// Orphan reconciliation on runner restart
async function reconcileAllOrphans(): Promise<void> {
  const orphans = executor.scanOrphans();

  if (orphans.length === 0) {
    console.log("[Reconcile] No orphaned jobs found");
    return;
  }

  console.log(`[Reconcile] Found ${orphans.length} orphaned jobs`);

  for (const orphan of orphans) {
    try {
      await reconcileOneOrphan(orphan);
    } catch (err) {
      console.error(`[Reconcile] Error processing ${orphan.jobId} (will retry on next restart):`, err);
    }
  }
}

function closeOrphanFile(orphan: OrphanInfo, status: "complete" | "error", reason: string): void {
  orphan.status.status = status;
  orphan.status.status_reason = reason;
  orphan.status.end_time = utcNowIso();
  writeJobStatus(orphan.paths.statusPath, orphan.status);
}

// A chat orphan owes its thread a reply. Alive, it is adopted and ends like any
// chat job. Dead, its log is replayed: a finished reply is posted, an
// unfinished one fails out loud so the thread is never left silent.
async function reconcileChatOrphan(orphan: OrphanInfo): Promise<void> {
  const { jobId } = orphan;
  const chatJob: ChatJob | null = await client!.query(api.chatJobs.get, {
    password: config.password,
    id: jobId as any,
  });

  const action = planOrphan(chatJob?.status, orphan.pidAlive);
  if (action === "forget") {
    console.log(`[Reconcile] ${jobId}: chat job not found in Convex, skipping`);
    closeOrphanFile(orphan, "error", "not_found_in_convex");
    return;
  }
  if (action === "sync") {
    console.log(`[Reconcile] ${jobId}: chat job already ${chatJob!.status} in Convex, syncing file status`);
    closeOrphanFile(orphan, chatJob!.status === "complete" ? "complete" : "error", `synced_from_convex_${chatJob!.status}`);
    return;
  }

  const chatContext = parseChatContext(chatJob!.context);
  if (!chatContext) {
    console.error(`[Reconcile] ${jobId}: invalid chat context, failing job`);
    await client!.mutation(api.chatJobs.fail, {
      password: config.password,
      id: jobId,
      result: "Invalid chat context provided",
    });
    closeOrphanFile(orphan, "error", "invalid_chat_context");
    return;
  }

  const callbacks = chatJobCallbacks(jobId, chatJob!.harness as Harness, chatContext);

  if (action === "adopt") {
    console.log(`[Reconcile] ${jobId}: chat PID ${orphan.status.pid} alive, adopting`);
    executor.adoptOrphan(orphan, callbacks);
    return;
  }

  console.log(`[Reconcile] ${jobId}: chat PID ${orphan.status.pid} dead, finalizing`);
  const result = await executor.finalizeDeadOrphan(orphan);
  if (result.isComplete) {
    await callbacks.onComplete(result.result || "", result.sessionId, false);
  } else {
    await callbacks.onFail("runner restarted mid-reply", result.result, false, result.sessionId);
  }
}

async function reconcileOneOrphan(orphan: OrphanInfo): Promise<void> {
  const { jobId } = orphan;
  const kind = orphanKind(orphan.status);

  if (kind === "chat") {
    await reconcileChatOrphan(orphan);
    return;
  }

  if (kind === "triage") {
    // The engine's own lease fails a batch it has not heard back from, so a
    // dead run needs nothing from here. A live one is left to finish unheard.
    if (orphan.pidAlive) {
      console.log(`[Reconcile] ${jobId}: triage PID ${orphan.status.pid} alive, leaving it to the engine's lease`);
    } else {
      console.log(`[Reconcile] ${jobId}: triage run dead, leaving it to the engine's lease`);
      closeOrphanFile(orphan, "error", "orphaned_interrupted");
    }
    return;
  }

  // 1. Check Convex state — if already terminal, sync file status and skip
  const jobData = await client!.query(api.jobs.getWithGroup, {
    password: config.password,
    id: jobId as any,
  });

  if (!jobData) {
    console.log(`[Reconcile] ${jobId}: not found in Convex, skipping`);
    // Sync file status so we don't re-scan this orphan
    orphan.status.status = "error";
    orphan.status.status_reason = "not_found_in_convex";
    orphan.status.end_time = utcNowIso();
    writeJobStatus(orphan.paths.statusPath, orphan.status);
    return;
  }

  const convexStatus = jobData.status;
  if (convexStatus === "complete" || convexStatus === "failed") {
    console.log(`[Reconcile] ${jobId}: already ${convexStatus} in Convex, syncing file status`);
    orphan.status.status = convexStatus === "complete" ? "complete" : "error";
    orphan.status.status_reason = `synced_from_convex_${convexStatus}`;
    orphan.status.end_time = utcNowIso();
    writeJobStatus(orphan.paths.statusPath, orphan.status);
    return;
  }

  const group = jobData.group as JobGroup;
  const assignment = jobData.assignment as Assignment;

  if (orphan.pidAlive) {
    // 2. Live orphan — re-adopt with full callbacks
    console.log(`[Reconcile] ${jobId}: PID ${orphan.status.pid} alive, adopting`);

    executor.adoptOrphan(orphan, {
      onComplete: async (result, sessionId, exitForced) => {
        try {
          const res = await client!.mutation(api.jobs.complete, {
            password: config.password,
            id: jobId,
            result,
            sessionId: sessionId || undefined,
            exitForced: exitForced || undefined,
          });
          if (res?.groupCompleted ?? true) {
            await handleGroupCompletion(group, assignment);
          }
          spawnReflection(jobId);
        } catch (e) {
          console.error(`[Reconcile] ${jobId}: error in onComplete:`, e);
        }
      },
      onFail: async (reason, partialResult, exitForced, sessionId) => {
        try {
          const res = await client!.mutation(api.jobs.fail, {
            password: config.password,
            id: jobId,
            result: partialResult || reason,
            sessionId: sessionId || undefined,
            exitForced: exitForced || undefined,
          });
          if (res?.groupCompleted ?? true) {
            await handleGroupCompletion(group, assignment);
          }
          spawnReflection(jobId);
        } catch (e) {
          console.error(`[Reconcile] ${jobId}: error in onFail:`, e);
        }
      },
      onRateLimit: async (rateLimitInfo) => {
        try {
          await client!.mutation(api.jobs.rateLimited, {
            password: config.password,
            id: jobId,
            resetsAt: rateLimitInfo.resetsAt,
            rateLimitType: rateLimitInfo.rateLimitType,
          });
          console.log(`[Reconcile] ${jobId}: rate limited, retry scheduled`);
        } catch (e) {
          console.error(`[Reconcile] ${jobId}: error in onRateLimit:`, e);
        }
      },
      onTimeout: async (partialResult, sessionId, reason) => {
        try {
          const res = await client!.mutation(api.jobs.fail, {
            password: config.password,
            id: jobId,
            result: `${describeTimeout(reason)}. Partial result:\n${partialResult}`,
            sessionId: sessionId || undefined,
          });
          if (res?.groupCompleted ?? true) {
            await handleGroupCompletion(group, assignment);
          }
          spawnReflection(jobId);
        } catch (e) {
          console.error(`[Reconcile] ${jobId}: error in onTimeout:`, e);
        }
      },
    });
  } else {
    // 3. Dead orphan — finalize and do Convex writeback
    console.log(`[Reconcile] ${jobId}: PID ${orphan.status.pid} dead, finalizing`);

    const result = await executor.finalizeDeadOrphan(orphan);
    console.log(`[Reconcile] ${jobId}: ${result.finalStatus}${result.isComplete ? " (complete)" : ""}`);

    if (result.isComplete) {
      const res = await client!.mutation(api.jobs.complete, {
        password: config.password,
        id: jobId,
        result: result.result || "",
        sessionId: result.sessionId || undefined,
      });
      if (res?.groupCompleted ?? true) {
        await handleGroupCompletion(group, assignment);
      }
      spawnReflection(jobId);
    } else if (result.rateLimitInfo) {
      // Dead orphan was rate-limited — schedule retry instead of failing
      await client!.mutation(api.jobs.rateLimited, {
        password: config.password,
        id: jobId,
        resetsAt: result.rateLimitInfo.resetsAt,
        rateLimitType: result.rateLimitInfo.rateLimitType,
      });
      console.log(`[Reconcile] ${jobId}: rate limited, retry scheduled`);
      // Do NOT call handleGroupCompletion — group stays in progress
    } else {
      const res = await client!.mutation(api.jobs.fail, {
        password: config.password,
        id: jobId,
        result: result.result || "Job orphaned without completion",
        sessionId: result.sessionId || undefined,
      });
      if (res?.groupCompleted ?? true) {
        await handleGroupCompletion(group, assignment);
      }
      spawnReflection(jobId);
    }
  }
}

// Main
async function startRunner() {
  console.log(`Workflow runner starting for namespace: ${config.namespace}`);
  console.log(`Convex URL: ${config.convexUrl}`);

  client = new ConvexClient(config.convexUrl);

  const namespace = await client.query(api.namespaces.getByName, {
    password: config.password,
    name: config.namespace,
  });

  if (!namespace) {
    console.error(`Error: Namespace "${config.namespace}" not found in database.`);
    console.error("Run 'npx tsx init.ts' to initialize the namespace first.");
    process.exit(1);
  }

  const namespaceId = namespace._id;
  console.log(`Found namespace ID: ${namespaceId}`);

  // Reconcile any orphaned jobs from previous runner crash
  await reconcileAllOrphans();

  // Subscribe to assignment-based jobs
  unsubscribeJobs = client.onUpdate(
    api.scheduler.getReadyJobs,
    { password: config.password, namespaceId },
    (readyJobs: ReadyJob[]) => {
      console.log(`Queue update: ${readyJobs.length} ready jobs`);
      processQueue(readyJobs).catch((e) => {
        console.error("Error processing queue:", e);
      });
    },
    (error: Error) => {
      console.error("Jobs subscription error:", error);
      cleanup();
      setTimeout(startRunner, 5000);
    }
  );

  // Subscribe to chat jobs (separate from assignments)
  unsubscribeChatJobs = client.onUpdate(
    api.scheduler.getReadyChatJobs,
    { password: config.password, namespaceId },
    (readyChatJobs: ReadyChatJob[]) => {
      if (readyChatJobs.length > 0) {
        console.log(`Chat queue update: ${readyChatJobs.length} ready chat jobs`);
      }
      processChatQueue(readyChatJobs).catch((e) => {
        console.error("Error processing chat queue:", e);
      });
    },
    (error: Error) => {
      console.error("Chat jobs subscription error:", error);
      cleanup();
      setTimeout(startRunner, 5000);
    }
  );

  // Subscribe to kill requests (jobs/chatJobs with killRequested=true)
  unsubscribeHitList = client.onUpdate(
    api.scheduler.getHitList,
    { password: config.password },
    (hitList: { jobIds: string[]; chatJobIds: string[] }) => {
      processHitList(hitList);
    },
    (error: Error) => {
      console.error("Hit list subscription error:", error);
    }
  );

  // Subscribe to sealed signal batches. An engine deploy that predates signal
  // triage has no such query: log it and carry on with everything else.
  unsubscribeSignalBatches = client.onUpdate(
    api.signals.readyBatches,
    { password: config.password, namespaceId },
    (ready: ReadySignalBatch[]) => {
      if (ready.length > 0) {
        console.log(`Signal queue update: ${ready.length} ready batch(es)`);
      }
      processSignalBatches(ready).catch((e) => {
        console.error("Error processing signal batches:", e);
      });
    },
    (error: Error) => {
      console.error("Signal batches subscription error:", error);
    }
  );
}

function cleanup() {
  unsubscribeJobs?.();
  unsubscribeJobs = null;
  unsubscribeChatJobs?.();
  unsubscribeChatJobs = null;
  unsubscribeHitList?.();
  unsubscribeHitList = null;
  unsubscribeSignalBatches?.();
  unsubscribeSignalBatches = null;

  // Jobs are left running on purpose: they write to their own log files, and
  // the next runner adopts them. Stopping the runner never stops its jobs.
  // @see docs/project/spec/mental-model.md#mm-self-surgery

  client?.close();
  client = null;
}

startRunner();

process.on("SIGINT", () => {
  console.log("\nShutting down...");
  cleanup();
  process.exit(0);
});

process.on("SIGTERM", () => {
  console.log("\nShutting down...");
  cleanup();
  process.exit(0);
});

// Keep alive
setInterval(() => {}, 1000);
