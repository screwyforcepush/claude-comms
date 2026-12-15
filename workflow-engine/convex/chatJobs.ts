import { v } from "convex/values";
import { internal } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import { MutationCtx, mutation, query } from "./_generated/server";
import { requirePassword } from "./auth";
import {
  DEFAULT_HARNESS_DEFAULTS,
  parseHarnessDefaults,
  resolveJobType,
  HarnessModelEntry,
} from "./lib/harnessDefaults";
import { renderAttachmentsBlock } from "./lib/attachments";

/**
 * Chat Jobs - Separate from assignment-based jobs
 *
 * Chat jobs are processed by the runner but don't create assignments.
 * They use session resume for conversation continuity within a thread.
 */

/**
 * A Steward job the engine started for a signal has ended, however it ended:
 * let the next unclaimed signal have its thread.
 * @see docs/project/spec/mental-model.md#mm-signals
 */
async function afterSignalEscalation(ctx: MutationCtx, id: Id<"chatJobs">) {
  const job = await ctx.db.get(id);
  if (!job) return;
  try {
    if (JSON.parse(job.context).isSignalEscalation !== true) return;
  } catch {
    return;
  }
  await ctx.scheduler.runAfter(0, internal.signals.drainEscalations, {
    namespaceId: job.namespaceId,
  });
}

/**
 * Trigger a chat job for a thread
 */
export const trigger = mutation({
  args: {
    password: v.string(),
    threadId: v.id("chatThreads"),
    triggerMessageId: v.id("chatMessages"),
    harness: v.optional(
      v.union(v.literal("claude"), v.literal("codex"), v.literal("gemini"))
    ),
    model: v.optional(v.string()),
    // Guardian mode: if true, this is a PO evaluation of PM report
    isGuardianEvaluation: v.optional(v.boolean()),
    // Completion summary: if true, this is the executive summary of a completed assignment
    isCompletionSummary: v.optional(v.boolean()),
    // Block assessment: the Steward reads a blocked PM report for the user
    isBlockAssessment: v.optional(v.boolean()),
    blockedReason: v.optional(v.string()),
    checkpoint: v.optional(v.object({
      round: v.number(),
      completionReviews: v.number(),
      chainShape: v.string(),
    })),
  },
  handler: async (ctx, args) => {
    requirePassword(args);
    const now = Date.now();

    // 1. Get thread
    const thread = await ctx.db.get(args.threadId);
    if (!thread) {
      throw new Error("Thread not found");
    }

    // 2. Resolve harness+model: explicit args > namespace config > default
    let harness = args.harness;
    let model = args.model;
    if (!harness) {
      const ns = await ctx.db.get(thread.namespaceId);
      const defaults = ns?.harnessDefaults
        ? parseHarnessDefaults(ns.harnessDefaults)
        : DEFAULT_HARNESS_DEFAULTS;
      const resolved = resolveJobType(defaults, "chat");
      // Chat doesn't fan out — take first entry if array
      const entry: HarnessModelEntry = Array.isArray(resolved) ? resolved[0] : resolved;
      harness = entry.harness;
      if (!model) model = entry.model;
    }

    // 3. Get the trigger message directly
    const triggerMessage = await ctx.db.get(args.triggerMessageId);
    if (!triggerMessage) {
      throw new Error("Trigger message not found");
    }

    // 4. Build chat context (including session ID for resume)
    // Determine effective prompt mode (guardian uses cook for normal interactions)
    const effectivePromptMode = thread.mode === "guardian" ? "cook" : thread.mode;

    // One thread, one session: every mode (jam, cook, guardian) resumes the
    // thread's session. Session forking is a user move (chatThreads.fork),
    // never a side effect of a mode.
    // @see docs/project/spec/mental-model.md#mm-one-thread-one-session
    const chatContext = {
      threadId: args.threadId,
      namespaceId: thread.namespaceId,
      mode: thread.mode,
      effectivePromptMode,
      lastPromptMode: thread.lastPromptMode,
      latestUserMessage: renderAttachmentsBlock(
        triggerMessage.content,
        triggerMessage.attachments
      ),
      claudeSessionId: thread.claudeSessionId,
      forkSession: false,
      assignmentId: thread.assignmentId,
      isGuardianEvaluation: args.isGuardianEvaluation ?? false,
      isCompletionSummary: args.isCompletionSummary ?? false,
      isBlockAssessment: args.isBlockAssessment ?? false,
      blockedReason: args.blockedReason,
      ...(args.checkpoint ? { checkpoint: args.checkpoint } : {}),
    };

    // 5. Create chat job (no assignment!)
    const jobId = await ctx.db.insert("chatJobs", {
      threadId: args.threadId,
      namespaceId: thread.namespaceId,
      harness,
      model,
      context: JSON.stringify(chatContext),
      status: "pending",
      createdAt: now,
    });

    return { jobId, mode: thread.mode };
  },
});

/**
 * Mark a chat job as running
 */
export const start = mutation({
  args: {
    password: v.string(),
    id: v.id("chatJobs"),
    prompt: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requirePassword(args);
    await ctx.db.patch(args.id, {
      status: "running",
      startedAt: Date.now(),
      prompt: args.prompt,
    });
  },
});

/**
 * Mark a chat job as complete
 */
export const complete = mutation({
  args: {
    password: v.string(),
    id: v.id("chatJobs"),
    result: v.string(),
    toolCallCount: v.optional(v.number()),
    subagentCount: v.optional(v.number()),
    totalTokens: v.optional(v.number()),
    lastEventAt: v.optional(v.number()),
    exitForced: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    requirePassword(args);
    const update: Record<string, any> = {
      status: "complete",
      result: args.result,
      completedAt: Date.now(),
    };
    if (args.toolCallCount !== undefined) update.toolCallCount = args.toolCallCount;
    if (args.subagentCount !== undefined) update.subagentCount = args.subagentCount;
    if (args.totalTokens !== undefined) update.totalTokens = args.totalTokens;
    if (args.lastEventAt !== undefined) update.lastEventAt = args.lastEventAt;
    if (args.exitForced !== undefined) update.exitForced = args.exitForced;
    await ctx.db.patch(args.id, update);
    await afterSignalEscalation(ctx, args.id);
  },
});

/**
 * Mark a chat job as failed
 */
export const fail = mutation({
  args: {
    password: v.string(),
    id: v.id("chatJobs"),
    result: v.optional(v.string()),
    toolCallCount: v.optional(v.number()),
    subagentCount: v.optional(v.number()),
    totalTokens: v.optional(v.number()),
    lastEventAt: v.optional(v.number()),
    exitForced: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    requirePassword(args);
    const update: Record<string, any> = {
      status: "failed",
      result: args.result,
      completedAt: Date.now(),
    };
    if (args.toolCallCount !== undefined) update.toolCallCount = args.toolCallCount;
    if (args.subagentCount !== undefined) update.subagentCount = args.subagentCount;
    if (args.totalTokens !== undefined) update.totalTokens = args.totalTokens;
    if (args.lastEventAt !== undefined) update.lastEventAt = args.lastEventAt;
    if (args.exitForced !== undefined) update.exitForced = args.exitForced;
    await ctx.db.patch(args.id, update);
    await afterSignalEscalation(ctx, args.id);
  },
});

export const updateMetrics = mutation({
  args: {
    password: v.string(),
    id: v.id("chatJobs"),
    toolCallCount: v.optional(v.number()),
    subagentCount: v.optional(v.number()),
    totalTokens: v.optional(v.number()),
    lastEventAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requirePassword(args);
    const update: Record<string, any> = {};
    if (args.toolCallCount !== undefined) update.toolCallCount = args.toolCallCount;
    if (args.subagentCount !== undefined) update.subagentCount = args.subagentCount;
    if (args.totalTokens !== undefined) update.totalTokens = args.totalTokens;
    if (args.lastEventAt !== undefined) update.lastEventAt = args.lastEventAt;
    if (Object.keys(update).length === 0) return;
    await ctx.db.patch(args.id, update);
  },
});

/**
 * Request kill for a running or pending chat job
 */
export const requestKill = mutation({
  args: { password: v.string(), id: v.id("chatJobs") },
  handler: async (ctx, args) => {
    requirePassword(args);
    const job = await ctx.db.get(args.id);
    if (!job) throw new Error("Chat job not found");
    if (job.status !== "running" && job.status !== "pending") {
      throw new Error("Can only kill running or pending chat jobs");
    }
    await ctx.db.patch(args.id, { killRequested: true });
  },
});

/**
 * Get pending chat jobs for a namespace
 */
export const getPending = query({
  args: { password: v.string(), namespaceId: v.id("namespaces") },
  handler: async (ctx, args) => {
    requirePassword(args);
    return await ctx.db
      .query("chatJobs")
      .withIndex("by_namespace_status", (q) =>
        q.eq("namespaceId", args.namespaceId).eq("status", "pending")
      )
      .collect();
  },
});

/**
 * Get a chat job by ID
 */
export const get = query({
  args: { password: v.string(), id: v.id("chatJobs") },
  handler: async (ctx, args) => {
    requirePassword(args);
    return await ctx.db.get(args.id);
  },
});

/**
 * Get active (pending or running) chat job for a thread
 * Used for showing typing indicator while job is processing
 */
export const getActiveForThread = query({
  args: { password: v.string(), threadId: v.id("chatThreads") },
  handler: async (ctx, args) => {
    requirePassword(args);
    // Check pending first, then running. At most 2 indexed lookups.
    const pending = await ctx.db
      .query("chatJobs")
      .withIndex("by_thread_status", (q) =>
        q.eq("threadId", args.threadId).eq("status", "pending"))
      .first();
    if (pending) return pending;

    const running = await ctx.db
      .query("chatJobs")
      .withIndex("by_thread_status", (q) =>
        q.eq("threadId", args.threadId).eq("status", "running"))
      .first();
    return running ?? null;
  },
});
