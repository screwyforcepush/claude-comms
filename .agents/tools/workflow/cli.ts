#!/usr/bin/env npx tsx
/**
 * Workflow Engine CLI
 *
 * Interface to the Convex backend for managing assignments and job groups.
 * Primary consumers: PM agent, PO agent
 *
 * Environment Variables (auto-injected):
 *   WORKFLOW_ASSIGNMENT_ID   Current assignment (used as default for assignment commands)
 *   WORKFLOW_GROUP_ID        Current group (used as default --after for insert-job)
 *   WORKFLOW_JOB_ID          Current job
 *   WORKFLOW_THREAD_ID       Current chat thread (used for auto-linking assignments)
 *   WORKFLOW_ARTIFACTS       Current artifacts (append base for PM updates)
 *   WORKFLOW_DECISIONS       Current decisions (append base for PM updates)
 *
 * Usage:
 *   npx tsx cli.ts <command> [args]
 *
 * Commands:
 *   help                                Show this usage information
 *   assignments [--status <status>]     List assignments
 *   assignment <id> [--nudge]            Get assignment details (--nudge: only pmNudge field)
 *   groups [--status <status>]          List job groups
 *   group <id>                          Get group details with jobs
 *   jobs [--status <status>] [--group <groupId>] [--assignment <assignmentId>]   List jobs
 *   job <id>                            Get job details
 *   queue                               Show queue status
 *   reflections [status|on|off|coverage] [--since <t>] [--until <t>] [--batch <N>]
                                      Show/set per-namespace reflection capture; coverage sums
                                      terminal vs reflected jobs and gaps over a window (default 7d)
 *
 *   create <northStar> [--priority N] [--independent] [--thread <threadId>]   Create assignment
 *   insert-job [assignmentId] [--type <type>] [--jobs <json>] [--jobs-file <path>] [--harness <harness>] [--context <ctx>] [--after <groupId>]
 *              assignmentId defaults to WORKFLOW_ASSIGNMENT_ID
 *              --jobs: JSON array of job definitions: [{"jobType":"review"},{"jobType":"implement","harness":"codex"}]
 *                      Jobs in the same group run in parallel and share a groupId
 *              --jobs-file: path to a JSON file containing the same array shape as --jobs
 *                           (use this to escape heredoc/JSON quoting)
 *              --type: single job type (shorthand for --jobs with one entry)
 *              --after defaults to WORKFLOW_GROUP_ID, then auto-finds tail group of assignment
 *   update-assignment [id] [--status <pending|active|blocked|complete>] [--reason <str>]
 *                          [--artifacts <str> | --artifacts-file <path|->] [--decisions <str> | --decisions-file <path|->]
 *                          [--alignment <aligned|uncertain|misaligned>]
 *              --artifacts-file / --decisions-file: read the text from a file ("-" = stdin) instead of argv;
 *                           use for anything multi-line or with quotes/colons/commas. Text is appended as-is.
 *              --reason required when setting status to blocked
 *   delete-assignment <id>              Delete assignment and all its groups/jobs
 *
 *   start-job <jobId>                   Mark job as running
 *   complete-job <jobId> --result <str> Mark job as complete
 *   fail-job <jobId> [--result <str>]   Mark job as failed
 *
 * Chat Commands:
 *   chat-threads                        List chat threads
 *   chat-search <words...> [--limit N]  Full-text search threads (title tier first) in this namespace
 *   chat-thread <threadId>              Get thread with messages
 *   chat-create [--title <title>]       Create a new chat thread
 *   chat-send <threadId> <message>      Send message and create chat job
 *   chat-mode <threadId> <jam|cook|guardian>  Change thread mode
 *   chat-title <threadId> <title>       Update thread title
 *   attachment-fetch <storageId> --out <path>  Fetch a chat attachment to a local file (password-gated)
 *   attachment-share <threadId> <path>  Attach a local file to the Steward's next reply in the thread
 *
 * Signal Commands:
 *   signals [--limit N]                 List this namespace's most recent signals
 *   signal-sources                      List sources registered to post signals
 *   signal-source-add <name>            Register a source (or rotate its secret); prints the secret once
 *   signal-source-remove <name>         Remove a source; its secret stops working
 */

import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { createHash, randomBytes } from "crypto";
import { basename, dirname, join, resolve } from "path";
import { fileURLToPath } from "url";
import { HarnessDefaults, HarnessModelEntry, parseHarnessDefaults, resolveJobType, DEFAULT_HARNESS_DEFAULTS } from "./lib/harness-defaults.js";
import { collapseFanOutDuplicates } from "./lib/collapse-fanout.js";
import { getEngineIdentity } from "./lib/engine-version.js";
import { mergeCoverage, parseTimeArg, summarizeGaps, CoverageBatch, GapRow } from "./lib/coverage-merge.js";
import {
  ATTACHMENT_FETCH_COMMAND,
  buildAttachmentRequest,
  deriveSiteUrl,
  describeFetchFailure,
  successVerdict,
  ATTACHMENT_SHARE_COMMAND,
  mimeForFilename,
  shareRefusal,
} from "./lib/attachments.js";

// Use anyApi for portability (same as runner.ts)
const api = anyApi;

type Id<T extends string> = string & { __tableName: T };

// Load config
type Harness = "claude" | "codex" | "gemini";

interface Config {
  convexUrl: string;
  convexSiteUrl?: string;
  namespace: string;
  password: string;
  timeoutMs: number;
}


const __dirname = dirname(fileURLToPath(import.meta.url));
const configPath = join(__dirname, "config.json");
const config: Config = JSON.parse(readFileSync(configPath, "utf-8"));

const client = new ConvexHttpClient(config.convexUrl);

// Cached namespace ID (resolved at runtime)
let namespaceId: Id<"namespaces"> | null = null;

async function getNamespaceId(): Promise<Id<"namespaces">> {
  if (namespaceId) return namespaceId;

  const namespace = await client.query(api.namespaces.getByName, {
    password: config.password,
    name: config.namespace,
  });

  if (!namespace) {
    error(`Namespace "${config.namespace}" not found. Run 'npx tsx init.ts' first.`);
  }

  namespaceId = namespace._id as Id<"namespaces">;
  return namespaceId;
}

async function getHarnessDefaults(): Promise<HarnessDefaults> {
  const nsId = await getNamespaceId();
  try {
    const defaults = await client.query(api.namespaces.getHarnessDefaults, {
      password: config.password,
      namespaceId: nsId,
    });
    return defaults as HarnessDefaults;
  } catch {
    return DEFAULT_HARNESS_DEFAULTS;
  }
}

// Argument parsing helpers
function parseArgs(args: string[]): { flags: Record<string, string>; positional: string[] } {
  const flags: Record<string, string> = {};
  const positional: string[] = [];

  let i = 0;
  while (i < args.length) {
    if (args[i].startsWith("--")) {
      const key = args[i].slice(2);
      const value = args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : "true";
      flags[key] = value;
      i += value === "true" ? 1 : 2;
    } else {
      positional.push(args[i]);
      i++;
    }
  }

  return { flags, positional };
}

function output(data: unknown) {
  console.log(JSON.stringify(data, null, 2));
}

function error(message: string): never {
  console.error(JSON.stringify({ error: message }));
  process.exit(1);
}

// Accepted flags per command (for validation — unknown flags are rejected)
const COMMAND_FLAGS: Record<string, string[]> = {
  help: [],
  assignments: ["status"],
  assignment: ["nudge"],
  groups: ["status", "assignment"],
  group: [],
  jobs: ["status", "group", "assignment"],
  job: [],
  queue: [],
  reflections: ["since", "until", "batch"],
  create: ["priority", "independent", "thread"],
  "insert-job": ["type", "jobs", "jobs-file", "harness", "model", "context", "after"],
  "update-assignment": ["artifacts", "artifacts-file", "decisions", "decisions-file", "alignment", "status", "reason", "nudge", "clear-nudge", "append-northstar"],
  "delete-assignment": [],
  "start-job": [],
  "complete-job": ["result"],
  "fail-job": ["result"],
  "chat-threads": [],
  "chat-search": ["limit"],
  "chat-thread": [],
  "chat-create": ["title"],
  "chat-send": ["harness"],
  "chat-mode": ["assignment"],
  "chat-title": [],
  [ATTACHMENT_FETCH_COMMAND]: ["out"],
  [ATTACHMENT_SHARE_COMMAND]: ["name"],
  signals: ["limit"],
  "signal-sources": [],
  "signal-source-add": [],
  "signal-source-remove": [],
};

function validateFlags(command: string, flags: Record<string, string>) {
  const accepted = COMMAND_FLAGS[command];
  if (!accepted) return; // unknown command handled elsewhere

  const unknown = Object.keys(flags).filter((f) => !accepted.includes(f));
  if (unknown.length > 0) {
    const accepted_str = accepted.length > 0
      ? `Accepted flags: --${accepted.join(", --")}`
      : "This command accepts no flags.";
    error(`Unknown flag${unknown.length > 1 ? "s" : ""} "${unknown.map(f => `--${f}`).join(", ")}" for command "${command}". ${accepted_str}`);
  }
}

// Commands
async function listAssignments(status?: string) {
  const validStatuses = ["pending", "active", "blocked", "complete"];
  if (status && !validStatuses.includes(status)) {
    error(`Invalid status. Must be one of: ${validStatuses.join(", ")}`);
  }

  const nsId = await getNamespaceId();
  const result = await client.query(api.assignments.list, {
    password: config.password,
    namespaceId: nsId,
    status: status as any,
  });
  output(result);
}

async function getAssignment(id: string) {
  const result = await client.query(api.assignments.getWithGroups, {
    password: config.password,
    id: id as Id<"assignments">,
  });
  if (!result) error("Assignment not found");
  output(result);
}

async function listGroups(status?: string, assignmentId?: string) {
  const validStatuses = ["pending", "running", "complete", "failed"];
  if (status && !validStatuses.includes(status)) {
    error(`Invalid status. Must be one of: ${validStatuses.join(", ")}`);
  }

  const result = await client.query(api.jobs.listGroups, {
    password: config.password,
    status: status as any,
    assignmentId: assignmentId as Id<"assignments"> | undefined,
  });
  output(result);
}

async function getGroup(id: string) {
  const result = await client.query(api.jobs.getGroupWithJobs, {
    password: config.password,
    id: id as Id<"jobGroups">,
  });
  if (!result) error("Group not found");
  output(result);
}

async function listJobs(status?: string, groupId?: string, assignmentId?: string) {
  const validStatuses = ["pending", "running", "complete", "failed"];
  if (status && !validStatuses.includes(status)) {
    error(`Invalid status. Must be one of: ${validStatuses.join(", ")}`);
  }

  // Assignment-scoped: get groups for assignment, then jobs for each group
  if (assignmentId) {
    const groups = await client.query(api.jobs.listGroups, {
      password: config.password,
      assignmentId: assignmentId as Id<"assignments">,
    });
    let allJobs: any[] = [];
    for (const group of groups) {
      const jobs = await client.query(api.jobs.list, {
        password: config.password,
        groupId: group._id as Id<"jobGroups">,
        status: status as any,
      });
      allJobs.push(...jobs);
    }
    output(allJobs);
    return;
  }

  const result = await client.query(api.jobs.list, {
    password: config.password,
    status: status as any,
    groupId: groupId as Id<"jobGroups"> | undefined,
  });
  output(result);
}

async function getJob(id: string) {
  const result = await client.query(api.jobs.getWithGroup, {
    password: config.password,
    id: id as Id<"jobs">,
  });
  if (!result) error("Job not found");
  output(result);
}

async function getQueueStatus() {
  const nsId = await getNamespaceId();
  // Use namespace's denormalized counts instead of removed scheduler.getQueueStatus
  const ns = await client.query(api.namespaces.get, {
    password: config.password,
    id: nsId,
  });
  if (!ns) error("Namespace not found");
  const counts = ns.assignmentCounts || { pending: 0, active: 0, blocked: 0, complete: 0 };
  output({
    totalAssignments: counts.pending + counts.active + counts.blocked + counts.complete,
    pendingAssignments: counts.pending,
    activeAssignments: counts.active,
    blockedAssignments: counts.blocked,
    completeAssignments: counts.complete,
  });
}

async function reflections(action: string = "status", flags: Record<string, string> = {}) {
  if (action !== "status" && action !== "on" && action !== "off" && action !== "coverage") {
    error("Reflections command must be one of: status, on, off, coverage");
  }

  const nsId = await getNamespaceId();
  const ns = await client.query(api.namespaces.get, {
    password: config.password,
    id: nsId,
  });
  if (!ns) error("Namespace not found");

  if (action === "coverage") {
    // Cursor-batched so the window can span weeks on a busy namespace without
    // tripping Convex's per-execution read limit. Pages are reduced client-side.
    const until = flags.until ? parseTimeArg(flags.until, "until") : Date.now();
    const since = flags.since ? parseTimeArg(flags.since, "since") : until - 7 * 24 * 60 * 60 * 1000;
    const batchSize = flags.batch ? parseInt(flags.batch) : 200;
    if (since > until) error("--since must be before --until");

    const batches: CoverageBatch[] = [];
    let cursor: string | null = null;
    for (;;) {
      const page = await client.query(api.reflectionsV2.coverageRate, {
        password: config.password,
        namespaceId: nsId,
        since,
        until,
        cursor,
        batchSize,
      });
      batches.push(page);
      if (page.isDone || !page.continueCursor) break;
      cursor = page.continueCursor;
    }

    const gapRows: GapRow[] = [];
    cursor = null;
    for (;;) {
      const page = await client.query(api.reflectionsV2.gaps, {
        password: config.password,
        namespaceId: nsId,
        since,
        until,
        cursor,
        batchSize,
      });
      gapRows.push(...(page.page ?? []));
      if (page.isDone || !page.continueCursor) break;
      cursor = page.continueCursor;
    }

    output({
      namespace: ns.name,
      window: { since: new Date(since).toISOString(), until: new Date(until).toISOString() },
      ...mergeCoverage(batches),
      gaps: summarizeGaps(gapRows),
    });
    return;
  }

  if (action === "on" || action === "off") {
    const enabled = action === "on";
    await client.mutation(api.namespaces.setReflectionsEnabled, {
      password: config.password,
      namespaceId: nsId,
      enabled,
    });
    output({
      namespace: ns.name,
      reflectionsEnabled: enabled,
      message: `Reflections ${enabled ? "enabled" : "disabled"}. The sampler band overrides manual state while inside it.`,
    });
    return;
  }

  const identity = getEngineIdentity();
  const result: Record<string, unknown> = {
    namespace: ns.name,
    reflectionsEnabled: ns.reflectionsEnabled !== false,
    engineVersion: identity.engineVersion ?? null,
    engineVersionSource: identity.source,
    countForVersion: null,
  };

  try {
    const countResult = await client.query(api.reflectionsV2.countForEngineVersion, {
      password: config.password,
      namespaceId: nsId,
      engineVersion: identity.engineVersion,
    });
    const count = typeof countResult?.count === "number" ? countResult.count : 0;
    result.countForVersion = count >= 111 ? "111+" : count;
  } catch (err) {
    result.countForVersion = null;
    result.note = `Could not read current-version count: ${(err as Error).message}`;
  }

  output(result);
}

async function createAssignment(
  northStar: string,
  priority?: number,
  independent?: boolean,
  threadId?: string
) {
  const nsId = await getNamespaceId();
  const id = await client.mutation(api.assignments.create, {
    password: config.password,
    namespaceId: nsId,
    northStar,
    priority,
    independent,
  });

  // Link to thread if provided, or use env var (set by runner for chat jobs)
  const effectiveThreadId = threadId || process.env.WORKFLOW_THREAD_ID;
  if (effectiveThreadId) {
    await client.mutation(api.chatThreads.linkAssignment, {
      password: config.password,
      id: effectiveThreadId as Id<"chatThreads">,
      assignmentId: id as Id<"assignments">,
    });
    const source = threadId ? "explicit" : "env";
    output({ id, threadId: effectiveThreadId, message: `Assignment created and linked to thread (${source})` });
  } else {
    output({ id, message: "Assignment created" });
  }
}

// Find the tail group of an assignment (last in chain, no nextGroupId)
async function findTailGroup(assignmentId: string): Promise<string | null> {
  const assignment = await client.query(api.assignments.get, {
    password: config.password,
    id: assignmentId as Id<"assignments">,
  });
  if (!assignment || !assignment.headGroupId) return null;

  // Walk the chain to find the tail
  let currentGroupId: string | undefined = assignment.headGroupId;
  let tailGroupId: string = assignment.headGroupId;

  while (currentGroupId) {
    const group = await client.query(api.jobs.getGroup, {
      password: config.password,
      id: currentGroupId as Id<"jobGroups">,
    });
    if (!group) break;
    tailGroupId = group._id;
    currentGroupId = group.nextGroupId;
  }

  return tailGroupId;
}

// Job definition for CLI input (before resolution)
interface JobDefInput {
  jobType: string;
  harness?: "claude" | "codex" | "gemini";
  model?: string;
  context?: string;
}

// Job definition after resolution (ready for mutation)
interface JobDef {
  jobType: string;
  harness: "claude" | "codex" | "gemini";
  model?: string;
  context?: string;
}

/**
 * Resolve jobs using namespace harnessDefaults from Convex
 * Replaces expandJobs() + AUTO_EXPAND_CONFIG
 */
function resolveJobs(harnessDefaults: HarnessDefaults, jobs: JobDefInput[]): JobDef[] {
  const resolved: JobDef[] = [];

  for (const job of jobs) {
    if (job.harness) {
      // Explicit harness override — use as-is
      resolved.push({
        jobType: job.jobType,
        harness: job.harness,
        model: job.model,
        context: job.context,
      });
    } else {
      const config = resolveJobType(harnessDefaults, job.jobType);
      if (Array.isArray(config)) {
        // Fan-out: create one job per entry
        for (const entry of config) {
          resolved.push({
            jobType: job.jobType,
            harness: entry.harness,
            model: job.model || entry.model,
            context: job.context,
          });
        }
      } else {
        resolved.push({
          jobType: job.jobType,
          harness: config.harness,
          model: job.model || config.model,
          context: job.context,
        });
      }
    }
  }

  return resolved;
}

async function insertJobs(
  assignmentId: string,
  jobs: JobDefInput[],
  afterGroupId?: string,
) {
  if (jobs.length === 0) {
    error("At least one job required");
  }

  // Resolve jobs from namespace config (replaces expandJobs + AUTO_EXPAND_CONFIG)
  const harnessDefaults = await getHarnessDefaults();

  // Repair PM self-fanned fan-out jobs before expansion: duplicate fan-out
  // entries (e.g. a hand-rolled review triple) collapse to one canonical entry.
  const { jobs: guardedJobs, notices: collapseNotices } =
    collapseFanOutDuplicates(harnessDefaults, jobs);

  const expandedJobs = resolveJobs(harnessDefaults, guardedJobs);

  const validHarnesses = ["claude", "codex", "gemini"];
  for (const job of expandedJobs) {
    if (!validHarnesses.includes(job.harness)) {
      error(`Invalid harness "${job.harness}". Must be one of: ${validHarnesses.join(", ")}`);
    }
  }

  // Check assignment status and warn if not active/pending
  const assignment = await client.query(api.assignments.get, {
    password: config.password,
    id: assignmentId as Id<"assignments">,
  });
  const warnings: string[] = [];
  if (assignment && assignment.status !== "active" && assignment.status !== "pending") {
    warnings.push(`Warning: Assignment ${assignmentId.slice(-8)} has status "${assignment.status}". Jobs will not run until assignment status is set to active.`);
  }
  for (const n of collapseNotices) {
    warnings.push(`Collapsed ${n.from} self-fanned "${n.jobType}" jobs into 1 canonical fan-out (expands to ${n.to}). Hand the fan-out job the full brief; let namespace config fan it across harnesses.`);
  }
  const warning = warnings.length > 0 ? warnings.join("\n") : undefined;

  // Determine effective afterGroupId:
  // 1. Explicit --after flag
  // 2. WORKFLOW_GROUP_ID env var (set in runner context)
  // 3. Auto-find tail group of assignment
  let effectiveAfterGroupId = afterGroupId;

  if (!effectiveAfterGroupId) {
    effectiveAfterGroupId = await findTailGroup(assignmentId) || undefined;
  }

  let result: { groupId: string; jobIds: string[] };
  let linkInfo: string;

  if (effectiveAfterGroupId) {
    result = await client.mutation(api.jobs.insertGroupAfter, {
      password: config.password,
      afterGroupId: effectiveAfterGroupId as Id<"jobGroups">,
      jobs: expandedJobs as any,
    });
    linkInfo = `linked after group ${effectiveAfterGroupId.slice(-8)}`;
  } else {
    result = await client.mutation(api.jobs.createGroup, {
      password: config.password,
      assignmentId: assignmentId as Id<"assignments">,
      jobs: expandedJobs as any,
    });
    linkInfo = "created as head group";
  }

  const out: any = {
    groupId: result.groupId,
    jobIds: result.jobIds,
    jobs: expandedJobs.map(j => ({ jobType: j.jobType, harness: j.harness, model: j.model })),
    message: `Group ${linkInfo} with ${result.jobIds.length} job(s)`,
  };
  if (warning) out.warning = warning;
  output(out);
}

async function updateAssignment(
  id: string,
  artifacts?: string,
  decisions?: string,
  alignment?: string,
  status?: string,
  reason?: string,
  nudge?: string,
  clearNudge?: boolean,
  appendNorthstar?: string
) {
  const validAlignments = ["aligned", "uncertain", "misaligned"];
  if (alignment && !validAlignments.includes(alignment)) {
    error(`Invalid alignment. Must be one of: ${validAlignments.join(", ")}`);
  }

  const validStatuses = ["pending", "active", "blocked", "complete"];
  if (status && !validStatuses.includes(status)) {
    error(`Invalid status. Must be one of: ${validStatuses.join(", ")}`);
  }

  if (status === "blocked" && !reason) {
    error("--reason required when setting status to blocked");
  }

  const appendField = (base: string | undefined, addition?: string): string | undefined => {
    if (addition === undefined) return undefined;
    if (!base) return addition;
    if (!addition) return base;
    return `${base}\n${addition}`;
  };

  const baseArtifacts = process.env.WORKFLOW_ARTIFACTS;
  const baseDecisions = process.env.WORKFLOW_DECISIONS;

  // Resolve pmNudge: --clear-nudge takes precedence over --nudge
  let pmNudge: string | undefined = undefined;
  if (clearNudge) {
    pmNudge = "";
  } else if (nudge !== undefined) {
    pmNudge = nudge;
  }

  // Resolve northStar: --append-northstar reads current and appends
  let northStar: string | undefined = undefined;
  if (appendNorthstar) {
    const assignment = await client.query(api.assignments.get, {
      password: config.password,
      id: id as Id<"assignments">,
    });
    if (!assignment) error("Assignment not found");
    northStar = `${assignment!.northStar}\n\n${appendNorthstar}`;
  }

  await client.mutation(api.assignments.update, {
    password: config.password,
    id: id as Id<"assignments">,
    artifacts: appendField(baseArtifacts, artifacts),
    decisions: appendField(baseDecisions, decisions),
    alignmentStatus: alignment as "aligned" | "uncertain" | "misaligned" | undefined,
    status: status as "pending" | "active" | "blocked" | "complete" | undefined,
    blockedReason: status === "blocked" ? reason : undefined,
    pmNudge,
    northStar,
  });
  // Echo back exactly what was appended so a writer can confirm the text
  // survived shell quoting / file read intact.
  const appended: Record<string, string> = {};
  if (artifacts !== undefined) appended.artifacts = artifacts;
  if (decisions !== undefined) appended.decisions = decisions;
  output(Object.keys(appended).length ? { message: "Assignment updated", appended } : { message: "Assignment updated" });
}

/**
 * Resolve a text field that may come inline (--<name> <str>) or from a file
 * (--<name>-file <path>, "-" = stdin). Mirrors insert-job's --jobs/--jobs-file
 * split, but the payload is raw text, not JSON: it is appended verbatim with
 * only the trailing newline trimmed.
 */
function resolveTextFlag(
  flags: Record<string, string>,
  name: string,
  stdinTaken: { by?: string }
): string | undefined {
  const inline = flags[name];
  const fileFlag = `${name}-file`;
  const path = flags[fileFlag];
  if (inline !== undefined && path !== undefined) error(`Use only one of --${name} or --${fileFlag}`);
  if (path === undefined) return inline;
  if (path === "true") error(`--${fileFlag} requires a path (or "-" for stdin)`);
  let raw: string;
  if (path === "-") {
    if (stdinTaken.by) error(`stdin already consumed by --${stdinTaken.by}; only one field can read from "-"`);
    stdinTaken.by = fileFlag;
    raw = readFileSync(0, "utf-8");
  } else {
    if (!existsSync(path)) error(`--${fileFlag} not found: ${path}`);
    raw = readFileSync(path, "utf-8");
  }
  const text = raw.replace(/\r?\n$/, "");
  if (!text.trim()) error(`--${fileFlag} ${path} is empty`);
  return text;
}

async function deleteAssignment(id: string) {
  const result = await client.mutation(api.assignments.remove, {
    password: config.password,
    id: id as Id<"assignments">,
  });
  output({ message: `Assignment deleted (${result.groupsDeleted} groups, ${result.jobsDeleted} jobs removed)` });
}

async function startJob(id: string) {
  await client.mutation(api.jobs.start, {
    password: config.password,
    id: id as Id<"jobs">,
  });
  output({ message: "Job started" });
}

async function completeJob(id: string, result: string) {
  await client.mutation(api.jobs.complete, {
    password: config.password,
    id: id as Id<"jobs">,
    result,
  });
  output({ message: "Job completed" });
}

async function failJob(id: string, result?: string) {
  await client.mutation(api.jobs.fail, {
    password: config.password,
    id: id as Id<"jobs">,
    result,
  });
  output({ message: "Job failed" });
}

// Chat commands

async function listChatThreads() {
  const nsId = await getNamespaceId();
  const result = await client.query(api.chatThreads.list, {
    password: config.password,
    namespaceId: nsId,
  });
  output(result);
}

// Full-text thread search, always scoped to this CLI's namespace. Steward recall
// surface ("has this come up in a prior jam?"): rows are title + tier + snippet,
// cheap to read — pull a full thread with chat-thread only once a hit looks relevant.
// No cross-namespace flag by design: tenant content must not be reachable from here.
async function searchChatThreads(words: string[], limitFlag?: string) {
  const term = words.join(" ").trim();
  if (!term) error("Search words required");
  const limit = limitFlag ? parseInt(limitFlag) : 20;
  if (Number.isNaN(limit) || limit < 1) error("--limit must be a positive integer");
  const nsId = await getNamespaceId();
  const results = await client.query(api.chatThreads.search, {
    password: config.password,
    query: term,
    namespaceIds: [nsId],
    limit,
  });
  output(
    (results as Array<Record<string, unknown>>).map((r) => ({
      id: r._id,
      match: r.matchType,
      title: r.title,
      mode: r.mode,
      latestMessageAt: r.latestMessageAt,
      snippet: r.snippet ?? undefined,
    }))
  );
}

async function getChatThread(threadId: string) {
  const thread = await client.query(api.chatThreads.get, {
    password: config.password,
    id: threadId as Id<"chatThreads">,
  });
  if (!thread) error("Thread not found");

  const messages = await client.query(api.chatMessages.list, {
    password: config.password,
    threadId: threadId as Id<"chatThreads">,
  });

  output({ thread, messages });
}

async function createChatThread(title?: string) {
  const nsId = await getNamespaceId();
  const threadId = await client.mutation(api.chatThreads.create, {
    password: config.password,
    namespaceId: nsId,
    title,
    mode: "jam", // Default to safe mode
  });
  output({ threadId, message: "Chat thread created" });
}

async function changeChatMode(threadId: string, mode: string, assignmentId?: string) {
  if (mode !== "jam" && mode !== "cook" && mode !== "guardian") {
    error("Mode must be 'jam', 'cook', or 'guardian'");
  }

  // Guardian mode requires an assignment link and uses atomic mutation
  if (mode === "guardian") {
    if (!assignmentId) {
      error("Guardian mode requires --assignment <id> to link to an assignment");
    }
    // Use atomic mutation to link, set alignment, and change mode
    await client.mutation(api.chatThreads.enableGuardianMode, {
      password: config.password,
      threadId: threadId as Id<"chatThreads">,
      assignmentId: assignmentId as Id<"assignments">,
    });
    output({ message: `Thread mode changed to guardian, linked to assignment ${assignmentId}` });
    return;
  }

  await client.mutation(api.chatThreads.updateMode, {
    password: config.password,
    id: threadId as Id<"chatThreads">,
    mode: mode as "jam" | "cook",
  });
  output({ message: `Thread mode changed to ${mode}` });
}

async function updateChatTitle(threadId: string, title: string) {
  await client.mutation(api.chatThreads.updateTitle, {
    password: config.password,
    id: threadId as Id<"chatThreads">,
    title,
  });
  output({ message: `Thread title updated to "${title}"` });
}

async function sendChatMessage(threadId: string, message: string, harness?: string) {
  // Get thread to check it exists
  const thread = await client.query(api.chatThreads.get, {
    password: config.password,
    id: threadId as Id<"chatThreads">,
  });
  if (!thread) error("Thread not found");

  // Add user message to thread
  const messageId = await client.mutation(api.chatMessages.add, {
    password: config.password,
    threadId: threadId as Id<"chatThreads">,
    role: "user",
    content: message,
  });

  // Trigger chat job (uses chatJobs table, not assignments/jobs)
  const result = await client.mutation(api.chatJobs.trigger, {
    password: config.password,
    threadId: threadId as Id<"chatThreads">,
    triggerMessageId: messageId as Id<"chatMessages">,
    harness: harness as Harness | undefined,
  });

  output({
    threadId,
    jobId: result.jobId,
    mode: result.mode,
    message: "Chat message sent, job created",
  });
}

// Steward → user: upload a local file and stage it on the thread. The server
// puts staged files on the Steward's next reply.
// @see docs/project/spec/mental-model.md#mm-message-attachments
async function shareAttachment(threadId: string, filePath: string, nameOverride?: string) {
  const absolutePath = resolve(filePath);
  let bytes: Buffer;
  try {
    bytes = readFileSync(absolutePath);
  } catch (err) {
    error(`Cannot read ${absolutePath}: ${err instanceof Error ? err.message : String(err)}`);
  }

  const refusal = shareRefusal(bytes.byteLength);
  if (refusal) error(refusal);

  const filename = nameOverride?.trim() || basename(absolutePath);
  const mime = mimeForFilename(filename);

  const uploadUrl: string = await client.mutation(api.files.generateUploadUrl, {
    password: config.password,
  });

  let storageId: string;
  try {
    const response = await fetch(uploadUrl, {
      method: "POST",
      headers: { "Content-Type": mime },
      body: new Uint8Array(bytes),
    });
    if (!response.ok) error(`Upload failed with HTTP ${response.status}`);
    storageId = ((await response.json()) as { storageId: string }).storageId;
  } catch (err) {
    error(`Upload failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  try {
    await client.mutation(api.chatMessages.stageAttachment, {
      password: config.password,
      threadId: threadId as Id<"chatThreads">,
      attachment: { filename, storageId, size: bytes.byteLength, mime },
    });
  } catch (err) {
    // Don't leave an unreferenced blob behind when staging is refused.
    await client
      .mutation(api.chatMessages.discardAttachment, { password: config.password, storageId })
      .catch(() => {});
    throw err;
  }

  output({
    ok: true,
    threadId,
    filename,
    storageId,
    bytes: bytes.byteLength,
    mime,
    message: "Staged; it will appear on your next reply in this thread",
  });
}

// Signals — the log of things pushed in from outside, and who may push.
async function listSignals(limitFlag?: string) {
  const nsId = await getNamespaceId();
  const limit = limitFlag ? Number(limitFlag) : undefined;
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
    error("--limit must be a positive integer");
  }
  const rows = await client.query(api.signals.list, {
    password: config.password,
    namespaceId: nsId,
    ...(limit ? { limit } : {}),
  });
  output(rows.map((r: any) => {
    let payload: unknown = r.payload;
    try { payload = JSON.parse(r.payload); } catch { /* not JSON: show as sent */ }
    return {
      _id: r._id,
      source: r.source,
      createdAt: new Date(r.createdAt).toISOString(),
      ...(r.dedupeKey ? { dedupeKey: r.dedupeKey } : {}),
      payload,
    };
  }));
}

async function listSignalSources() {
  const nsId = await getNamespaceId();
  const rows = await client.query(api.signals.listSources, {
    password: config.password,
    namespaceId: nsId,
  });
  output(rows.map((r: any) => ({
    name: r.name,
    createdAt: new Date(r.createdAt).toISOString(),
    secretSetAt: new Date(r.updatedAt).toISOString(),
  })));
}

async function addSignalSource(name: string) {
  // The server refuses these too, but production hides its error text.
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name)) {
    error("Source name must be 1-64 chars of a-z, 0-9, dot, dash or underscore, starting with a letter or digit");
  }
  if (name === "email") {
    error('"email" is reserved for the engine\'s own inbound mail door');
  }
  const nsId = await getNamespaceId();
  // The secret is made here and only its hash leaves this machine.
  const secret = `sig_${randomBytes(32).toString("base64url")}`;
  const secretHash = createHash("sha256").update(secret).digest("hex");
  const result = await client.mutation(api.signals.registerSource, {
    password: config.password,
    namespaceId: nsId,
    name,
    secretHash,
  });
  const siteUrl = config.convexSiteUrl?.trim() || deriveSiteUrl(config.convexUrl);
  const url = `${siteUrl ?? "<convex-site-url>"}/signals/in/${encodeURIComponent(config.namespace)}/${name}`;
  output({
    ok: true,
    source: name,
    rotated: result.rotated,
    url,
    secret,
    note: "The secret is shown once and cannot be read back. Re-run this command to rotate it.",
    example: `curl -X POST '${url}' -H 'Authorization: Bearer ${secret}' -H 'Idempotency-Key: <optional-event-id>' -d '{"hello":"world"}'`,
  });
}

async function removeSignalSource(name: string) {
  const nsId = await getNamespaceId();
  const result = await client.mutation(api.signals.removeSource, {
    password: config.password,
    namespaceId: nsId,
    name,
  });
  if (!result.removed) error(`No signal source named "${name}" in this namespace`);
  output({ ok: true, removed: name });
}

async function fetchAttachment(storageId: string, outPath: string) {
  const siteUrl = config.convexSiteUrl?.trim() || deriveSiteUrl(config.convexUrl);
  if (!siteUrl) {
    error(describeFetchFailure({ type: "site-url", convexUrl: config.convexUrl }));
  }

  const request = buildAttachmentRequest({
    siteUrl,
    storageId,
    password: config.password,
  });

  let response: Response;
  try {
    response = await fetch(request.url, { headers: request.headers });
  } catch (err) {
    error(describeFetchFailure({ type: "network", siteUrl, error: err }));
  }

  if (!response.ok) {
    error(describeFetchFailure({ type: "http", status: response.status, storageId }));
  }

  let body: ArrayBuffer;
  try {
    body = await response.arrayBuffer();
  } catch (err) {
    error(describeFetchFailure({ type: "network", siteUrl, error: err }));
  }

  const absoluteOut = resolve(outPath);
  const bytes = Buffer.from(body);
  try {
    mkdirSync(dirname(absoluteOut), { recursive: true });
    writeFileSync(absoluteOut, bytes);
  } catch (err) {
    error(`Write failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  output(successVerdict({
    storageId,
    out: absoluteOut,
    bytes: bytes.byteLength,
    contentType: response.headers.get("content-type") || "application/octet-stream",
  }));
}

// Help text
const USAGE = `Workflow Engine CLI

Commands:
  help                                Show this usage information
  assignments [--status <status>]     List assignments
  assignment [id] [--nudge]            Get assignment details (--nudge: only pmNudge field, supports WORKFLOW_ASSIGNMENT_ID)
  groups [--status <status>]          List job groups
  group <id>                          Get group details with jobs
  jobs [--status <status>] [--group <groupId>] [--assignment <assignmentId>]
                                      List jobs (filterable by status, group, or assignment)
  job <id>                            Get job details
  queue                               Show queue status
  reflections [status|on|off|coverage] [--since <t>] [--until <t>] [--batch <N>]
                                      Show/set per-namespace reflection capture; coverage sums
                                      terminal vs reflected jobs and gaps over a window (default 7d)

  create <northStar> [--priority N] [--independent] [--thread <threadId>]
                                      Create assignment
  insert-job [assignmentId] [--type <type>] [--jobs-file <path>] [--jobs <json>] [--harness <harness>] [--context <ctx>] [--after <groupId>]
              assignmentId defaults to WORKFLOW_ASSIGNMENT_ID
              --jobs-file: path to a JSON file holding the jobs array — the normal path. Job context is
                           multi-paragraph prose in practice; write it to a file, never escape it into argv.
                           e.g. cat > /tmp/jobs.json <<'EOF'
                                [{\"jobType\":\"implement\",\"context\":\"WHAT: ...\\nWHY: ...\\nSUCCESS: ...\"}]
                                EOF
                                cli.ts insert-job --jobs-file /tmp/jobs.json
              --jobs: same array inline; only for trivial one-line jobs [{\"jobType\":\"review\"}]
              --type: single job type (shorthand for --jobs with one entry)
              --after defaults to WORKFLOW_GROUP_ID, then auto-finds tail group
  update-assignment [id] [--status <pending|active|blocked|complete>] [--reason <str>]
                         [--artifacts <str> | --artifacts-file <path|->]
                         [--decisions <str> | --decisions-file <path|->]
                         [--alignment <aligned|uncertain|misaligned>]
                         [--nudge <str>] [--clear-nudge] [--append-northstar <str>]
              --artifacts-file / --decisions-file: read the text from a file, or stdin with \"-\".
                           Use for anything multi-line or containing quotes/colons/commas; the text is
                           appended verbatim, no delimiter parsing. Only one field may read stdin per call.
                           e.g. cli.ts update-assignment --decisions-file - <<'EOF'
                                D5: JWT over sessions, because stateless scaling (see auth.ts:12)
                                EOF
              The response echoes back the appended text so you can confirm it landed intact.
              --reason required when setting status to blocked
              --nudge: set pmNudge for next PM   --clear-nudge: clear pmNudge
              --append-northstar: append amendment text to northStar
  delete-assignment <id>              Delete assignment and all its groups/jobs

  start-job <jobId>                   Mark job as running
  complete-job <jobId> --result <str> Mark job as complete
  fail-job <jobId> [--result <str>]   Mark job as failed

Chat Commands:
  chat-threads                        List chat threads
  chat-search <words...> [--limit N]  Full-text search threads (title tier first) in this namespace
  chat-thread <threadId>              Get thread with messages
  chat-create [--title <title>]       Create a new chat thread
  chat-send <threadId> <message>      Send message and create chat job
  chat-mode <threadId> <jam|cook|guardian> [--assignment <id>]  Change thread mode
  chat-title <threadId> <title>       Update thread title

Attachment Commands:
  attachment-fetch <storageId> --out <path>
                                      Fetch a chat attachment to a local file (password-gated)
  attachment-share <threadId> <path> [--name <filename>]
                                      Steward: attach a local file (max 20 MB) to your next reply in the thread

Signal Commands:
  signals [--limit N]                 List this namespace's most recent signals
  signal-sources                      List sources registered to post signals
  signal-source-add <name>            Register a source (or rotate its secret); prints the
                                      webhook URL and the secret once
  signal-source-remove <name>         Remove a source; its secret stops working

Environment Variables (auto-injected):
  WORKFLOW_ASSIGNMENT_ID   Default assignment for commands
  WORKFLOW_GROUP_ID        Default --after for insert-job
  WORKFLOW_JOB_ID          Current job
  WORKFLOW_THREAD_ID       Auto-link thread for create
  WORKFLOW_ARTIFACTS       Append base for update-assignment --artifacts
  WORKFLOW_DECISIONS       Append base for update-assignment --decisions`;

// Main
async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.log(USAGE);
    process.exit(0);
  }

  const command = args[0];

  // Handle --help anywhere
  if (command === "--help" || command === "help") {
    console.log(USAGE);
    process.exit(0);
  }

  const { flags, positional } = parseArgs(args.slice(1));

  // Validate flags before executing command
  validateFlags(command, flags);

  try {
    switch (command) {
      case "assignments":
        await listAssignments(flags.status);
        break;

      case "assignment": {
        const aId = positional[0] || ("nudge" in flags ? process.env.WORKFLOW_ASSIGNMENT_ID : undefined);
        if (!aId) error("Assignment ID required");
        if ("nudge" in flags) {
          const a = await client.query(api.assignments.get, {
            password: config.password,
            id: aId as Id<"assignments">,
          });
          if (!a) error("Assignment not found");
          output({ pmNudge: a!.pmNudge || null });
        } else {
          await getAssignment(aId);
        }
        break;
      }

      case "groups":
        await listGroups(flags.status, flags.assignment);
        break;

      case "group":
        if (!positional[0]) error("Group ID required");
        await getGroup(positional[0]);
        break;

      case "jobs":
        await listJobs(flags.status, flags.group, flags.assignment);
        break;

      case "job":
        if (!positional[0]) error("Job ID required");
        await getJob(positional[0]);
        break;

      case "queue":
        await getQueueStatus();
        break;

      case "reflections":
        await reflections(positional[0] || "status", flags);
        break;

      case "create":
        if (!positional[0]) error("North star text required");
        await createAssignment(
          positional[0],
          flags.priority ? parseInt(flags.priority) : undefined,
          flags.independent === "true",
          flags.thread
        );
        break;

      case "insert-job": {
        // Assignment ID: positional arg > env var
        const assignmentId = positional[0] || process.env.WORKFLOW_ASSIGNMENT_ID;
        if (!assignmentId) error("Assignment ID required (or set WORKFLOW_ASSIGNMENT_ID)");

        // After group ID: --after flag > env var > auto-find tail
        const afterGroupId = flags.after || process.env.WORKFLOW_GROUP_ID;

        // Build jobs array - from --jobs (inline JSON), --jobs-file (path to JSON), or --type (single job)
        const jobsFlagCount = [flags.jobs, flags["jobs-file"], flags.type].filter(Boolean).length;
        if (jobsFlagCount === 0) {
          error("One of --jobs (JSON array), --jobs-file (path), or --type required");
        }
        if (jobsFlagCount > 1) {
          error("Use only one of --jobs, --jobs-file, or --type");
        }

        let jobs: JobDefInput[];

        if (flags.jobs || flags["jobs-file"]) {
          let raw: string;
          let source: string;
          if (flags["jobs-file"]) {
            const path = flags["jobs-file"];
            if (!existsSync(path)) error(`--jobs-file not found: ${path}`);
            raw = readFileSync(path, "utf-8");
            source = `--jobs-file ${path}`;
          } else {
            raw = flags.jobs;
            source = "--jobs";
          }
          try {
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) {
              error(`${source} must be a JSON array`);
            }
            jobs = parsed.map((j: any) => ({
              jobType: j.jobType,
              harness: j.harness,
              model: j.model,
              context: j.context,
            }));
          } catch (e) {
            error(`Invalid JSON for ${source}: ${e instanceof Error ? e.message : String(e)}`);
          }
        } else {
          jobs = [{
            jobType: flags.type,
            harness: flags.harness as "claude" | "codex" | "gemini" | undefined,
            model: flags.model,
            context: flags.context,
          }];
        }

        await insertJobs(assignmentId, jobs, afterGroupId);
        break;
      }

      case "update-assignment": {
        const assignmentId = positional[0] || process.env.WORKFLOW_ASSIGNMENT_ID;
        if (!assignmentId) error("Assignment ID required (or set WORKFLOW_ASSIGNMENT_ID)");
        const stdinTaken: { by?: string } = {};
        await updateAssignment(
          assignmentId,
          resolveTextFlag(flags, "artifacts", stdinTaken),
          resolveTextFlag(flags, "decisions", stdinTaken),
          flags.alignment,
          flags.status,
          flags.reason,
          flags.nudge,
          "clear-nudge" in flags,
          flags["append-northstar"]
        );
        break;
      }

      case "delete-assignment": {
        if (!positional[0]) error("Assignment ID required");
        await deleteAssignment(positional[0]);
        break;
      }

      case "start-job":
        if (!positional[0]) error("Job ID required");
        await startJob(positional[0]);
        break;

      case "complete-job":
        if (!positional[0]) error("Job ID required");
        if (!flags.result) error("--result required");
        await completeJob(positional[0], flags.result);
        break;

      case "fail-job":
        if (!positional[0]) error("Job ID required");
        await failJob(positional[0], flags.result);
        break;

      // Chat commands
      case "chat-threads":
        await listChatThreads();
        break;

      case "chat-search":
        await searchChatThreads(positional, flags.limit);
        break;

      case "chat-thread":
        if (!positional[0]) error("Thread ID required");
        await getChatThread(positional[0]);
        break;

      case "chat-create":
        await createChatThread(flags.title);
        break;

      case "chat-send":
        if (!positional[0]) error("Thread ID required");
        if (!positional[1]) error("Message required");
        await sendChatMessage(positional[0], positional[1], flags.harness);
        break;

      case "chat-mode":
        if (!positional[0]) error("Thread ID required");
        if (!positional[1]) error("Mode required (jam, cook, or guardian)");
        await changeChatMode(positional[0], positional[1], flags.assignment);
        break;

      case "chat-title":
        if (!positional[0]) error("Thread ID required");
        if (!positional[1]) error("Title required");
        await updateChatTitle(positional[0], positional[1]);
        break;

      case ATTACHMENT_FETCH_COMMAND:
        if (!positional[0]) error("storageId required");
        if (!("out" in flags)) error("--out <path> required");
        if (flags.out === "true") error("--out requires a path");
        await fetchAttachment(positional[0], flags.out);
        break;

      case ATTACHMENT_SHARE_COMMAND:
        if (!positional[0]) error("Thread ID required");
        if (!positional[1]) error("File path required");
        if (flags.name === "true") error("--name requires a filename");
        await shareAttachment(positional[0], positional[1], flags.name);
        break;

      case "signals":
        await listSignals(flags.limit);
        break;

      case "signal-sources":
        await listSignalSources();
        break;

      case "signal-source-add":
        if (!positional[0]) error("Source name required");
        await addSignalSource(positional[0]);
        break;

      case "signal-source-remove":
        if (!positional[0]) error("Source name required");
        await removeSignalSource(positional[0]);
        break;

      default:
        error(`Unknown command: ${command}. Run "help" for usage.`);
    }
  } catch (e) {
    error(e instanceof Error ? e.message : String(e));
  }
}

main();
