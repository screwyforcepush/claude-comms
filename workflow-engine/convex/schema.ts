import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  namespaces: defineTable({
    name: v.string(),
    description: v.optional(v.string()),
    assignmentCounts: v.optional(v.object({
      pending: v.number(),
      active: v.number(),
      blocked: v.number(),
      complete: v.number(),
    })),
    harnessDefaults: v.optional(v.string()), // JSON-encoded HarnessDefaults
    reflectionsEnabled: v.optional(v.boolean()),
    // Standing Slipgate lobby notification is opt-in per namespace (default off)
    lobbyEnabled: v.optional(v.boolean()),
    // The signals brake: triage runs and escalation threads are opt-in per
    // namespace (default off). The door logs either way.
    // @see docs/project/spec/mental-model.md#mm-signals
    signalTriageEnabled: v.optional(v.boolean()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_name", ["name"]),

  assignments: defineTable({
    namespaceId: v.id("namespaces"),
    northStar: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("active"),
      v.literal("blocked"),
      v.literal("complete")
    ),
    blockedReason: v.optional(v.string()),
    // Guardian mode alignment status
    alignmentStatus: v.optional(v.union(
      v.literal("aligned"),
      v.literal("uncertain"),
      v.literal("misaligned")
    )),
    pmNudge: v.optional(v.string()),
    independent: v.boolean(),
    priority: v.number(),
    artifacts: v.string(),
    decisions: v.string(),
    headGroupId: v.optional(v.id("jobGroups")), // Chain starts at group level
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_namespace", ["namespaceId"])
    .index("by_namespace_status", ["namespaceId", "status"])
    .index("by_status", ["status"]),

  // Job groups - parallel execution containers
  // Groups contain 1+ jobs that run in parallel
  // Chain: assignment.headGroupId → group.nextGroupId → ...
  jobGroups: defineTable({
    assignmentId: v.id("assignments"),
    nextGroupId: v.optional(v.id("jobGroups")), // Next group in chain
    // Group status derived from member jobs:
    // - pending: all jobs pending
    // - running: any job running
    // - complete: all jobs terminal, at least one succeeded
    // - failed: all jobs terminal, all failed
    status: v.union(
      v.literal("pending"),
      v.literal("running"),
      v.literal("complete"),
      v.literal("failed")
    ),
    aggregatedResult: v.optional(v.string()), // Combined results for PM
    createdAt: v.number(),
  })
    .index("by_assignment", ["assignmentId"])
    .index("by_status", ["status"]),

  // Jobs - individual work units within a group
  // Multiple jobs in same group run in parallel
  // Each job has its own type, harness, and context
  jobs: defineTable({
    groupId: v.id("jobGroups"), // FK to parent group
    namespaceId: v.optional(v.id("namespaces")), // Denormalized for reflection coverage; historical jobs may omit
    jobType: v.string(), // e.g., "review", "pm", "implement", "uat"
    harness: v.union(
      v.literal("claude"),
      v.literal("codex"),
      v.literal("gemini")
    ),
    context: v.optional(v.string()), // Job-specific context
    prompt: v.optional(v.string()), // Historical only; never written. New prompts live in jobPrompts.
    status: v.union(
      v.literal("pending"),
      v.literal("running"),
      v.literal("complete"),
      v.literal("failed"),
      v.literal("awaiting_retry")
    ),
    result: v.optional(v.string()),
    startedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    toolCallCount: v.optional(v.number()),
    subagentCount: v.optional(v.number()),
    totalTokens: v.optional(v.number()),
    lastEventAt: v.optional(v.number()),
    model: v.optional(v.string()), // Model string passed to harness CLI
    sessionId: v.optional(v.string()), // Harness session/thread ID for resume/debugging
    exitForced: v.optional(v.boolean()),
    reflectionSkipped: v.optional(v.literal("disabled")),
    // Rate-limit auto-retry fields
    retryCount: v.optional(v.number()),      // Increments each retry cycle
    retryAfter: v.optional(v.number()),      // Absolute timestamp (ms) of next retry
    rateLimitType: v.optional(v.string()),   // "five_hour" | "seven_day" (claude), "codex_usage" (codex)
    // Phase 10: Operations Center Upgrade
    killRequested: v.optional(v.boolean()), // R1: Agent kill signal from UI
    createdAt: v.number(),
  })
    .index("by_group", ["groupId"])
    .index("by_group_status", ["groupId", "status"])
    .index("by_status", ["status"])
    .index("by_namespace_completedAt", ["namespaceId", "completedAt"])
    .index("by_status_killRequested", ["status", "killRequested"]),

  // Prompts are fetched by job id and never joined into chain walks.
  // @see docs/project/spec/mental-model.md#mm-prompt-is-visibility-artefact
  jobPrompts: defineTable({
    jobId: v.id("jobs"),
    prompt: v.string(),
    createdAt: v.number(),
  })
    .index("by_job", ["jobId"]),

  reflections: defineTable({
    jobId: v.id("jobs"),
    sessionId: v.string(),

    // Denormalized job-weight metadata, frozen when the reflection is written.
    namespaceId: v.id("namespaces"),
    harness: v.union(
      v.literal("claude"),
      v.literal("codex"),
      v.literal("gemini")
    ),
    jobType: v.string(),
    totalTokens: v.optional(v.number()),
    toolCallCount: v.optional(v.number()),
    durationMs: v.optional(v.number()),

    description: v.string(),
    critique: v.string(),
    alternativeApproach: v.string(),
    improvements: v.string(),
    rubric: v.record(v.string(), v.boolean()),
    keywords: v.array(v.string()),

    reflectionCliVersion: v.string(),
    clientGitSha: v.optional(v.string()),
    engineGitSha: v.optional(v.string()),

    createdAt: v.number(),
  })
    .index("by_job", ["jobId"])
    .index("by_namespace_created", ["namespaceId", "createdAt"])
    .index("by_namespace_harness_created", ["namespaceId", "harness", "createdAt"])
    .index("by_created", ["createdAt"]),

  reflectionsV2: defineTable({
    jobId: v.id("jobs"),
    sessionId: v.string(),

    namespaceId: v.id("namespaces"),
    harness: v.union(
      v.literal("claude"),
      v.literal("codex"),
      v.literal("gemini")
    ),
    jobType: v.string(),
    totalTokens: v.optional(v.number()),
    toolCallCount: v.optional(v.number()),
    durationMs: v.optional(v.number()),

    narrative: v.string(),
    items: v.array(v.object({
      keywords: v.array(v.string()),
      painPoint: v.string(),
      suggestion: v.string(),
    })),
    keywords: v.array(v.string()),
    rubric: v.record(v.string(), v.boolean()),

    reflectionCliVersion: v.string(),
    clientGitSha: v.optional(v.string()),
    engineGitSha: v.optional(v.string()),
    engineVersion: v.optional(v.string()),

    createdAt: v.number(),
  })
    .index("by_job", ["jobId"])
    .index("by_namespace_created", ["namespaceId", "createdAt"])
    .index("by_namespace_harness_created", ["namespaceId", "harness", "createdAt"])
    .index("by_namespace_engineVersion", ["namespaceId", "engineVersion"])
    .index("by_created", ["createdAt"]),

  settings: defineTable({
    key: v.string(),
    value: v.string(),
    updatedAt: v.number(),
  })
    .index("by_key", ["key"]),

  notifications: defineTable({
    namespaceId: v.id("namespaces"),
    threadId: v.id("chatThreads"),
    title: v.string(),
    body: v.string(),
    // Absent = message row. "read" = read receipt: the thread was read somewhere,
    // so the shell retires that thread's notification (body is empty).
    kind: v.optional(v.union(v.literal("message"), v.literal("read"))),
    deliveredAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_thread", ["threadId"]),

  chatThreads: defineTable({
    namespaceId: v.id("namespaces"),
    title: v.string(),
    mode: v.union(v.literal("jam"), v.literal("cook"), v.literal("guardian")),
    // Last prompt mode sent to Claude (for differential prompting)
    // Only jam/cook - guardian is handled separately as an eval injection
    lastPromptMode: v.optional(v.union(v.literal("jam"), v.literal("cook"))),
    assignmentId: v.optional(v.id("assignments")),
    claudeSessionId: v.optional(v.string()),
    // RETIRED (unread): per-assignment guardian session forks. Kept so existing
    // rows validate and trailing runners can still write it harmlessly.
    // @see docs/project/spec/mental-model.md#mm-one-thread-one-session
    guardianSessions: v.optional(v.record(v.string(), v.string())),
    // Phase 10: Operations Center Upgrade
    lastReadAt: v.optional(v.number()), // B1: Unread tracking — timestamp of last read
    assignmentsCreated: v.optional(v.array(v.id("assignments"))), // U6: Multi-assignment history
    latestMessageAt: v.optional(v.number()), // Denormalized: timestamp of most recent message
    pinned: v.optional(v.boolean()),
    // User-initiated thread fork: parent thread this one branched from.
    // History is not copied — the forked Claude session carries the context.
    forkedFrom: v.optional(v.id("chatThreads")),
    // Steward handover: source thread this one was handed over from.
    // The complement of a fork — no session is carried; the new Steward reads
    // the source thread's scrollback by pointer and plays back intent.
    handedOverFrom: v.optional(v.id("chatThreads")),
    // Opened by the engine for a signal triage said needs a person; the
    // signal that triggered it. @see docs/project/spec/mental-model.md#mm-signals
    openedForSignal: v.optional(v.id("signals")),
    // Files the Steward staged mid-turn; swept onto its next assistant message.
    // @see docs/project/spec/mental-model.md#mm-message-attachments
    stagedAttachments: v.optional(v.array(v.object({
      filename: v.string(),
      storageId: v.id("_storage"),
      size: v.number(),
      mime: v.string(),
    }))),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_namespace", ["namespaceId"])
    .index("by_namespace_updated", ["namespaceId", "updatedAt"])
    .index("by_assignment", ["assignmentId"])
    .index("by_latest_message", ["latestMessageAt"])
    // Pinned-first sidebar: eq("pinned", true) then recency, so listAll can fetch
    // the (tiny) pinned set with an index instead of scanning the whole table.
    .index("by_pinned_latest", ["pinned", "latestMessageAt"])
    // Thread search — title tier. namespaceId as a filter field so search obeys
    // the namespace filter. Titles rank above body matches (merged in the query).
    .searchIndex("search_title", {
      searchField: "title",
      filterFields: ["namespaceId"],
    }),

  chatMessages: defineTable({
    threadId: v.id("chatThreads"),
    role: v.union(v.literal("user"), v.literal("assistant"), v.literal("pm")),
    content: v.string(),
    hint: v.optional(v.string()),
    attachments: v.optional(v.array(v.object({
      filename: v.string(),
      storageId: v.id("_storage"),
      size: v.number(),
      mime: v.string(),
    }))),
    createdAt: v.number(),
  })
    .index("by_thread", ["threadId"])
    .index("by_thread_created", ["threadId", "createdAt"])
    // Thread search — content tier. No namespace filter field: chatMessages carry
    // only threadId, so namespace scoping is applied post-hoc by looking up each
    // hit's thread (Option B — avoids denormalizing namespaceId onto this large table).
    .searchIndex("search_content", {
      searchField: "content",
    }),

  // Signals — a log of things that happened in the world and were pushed in
  // through one of the engine's doors (e.g. an inbound email). Nobody in the
  // machine authored the payload; it is kept verbatim as a JSON string.
  signals: defineTable({
    namespaceId: v.id("namespaces"),
    source: v.string(), // which door/kind, e.g. "email"
    payload: v.string(), // JSON, shape owned by the source
    dedupeKey: v.optional(v.string()), // source's own id for the event; retries log once
    createdAt: v.number(),
    // Triage: where the signal stands with the first look, and what the look
    // made of it. Absent on rows logged before triage existed; those never ride.
    // @see docs/project/spec/mental-model.md#mm-signals
    triage: v.optional(v.union(
      v.literal("pending"), // waiting for a batch
      v.literal("batched"), // riding in a batch that has not finished
      v.literal("noted"),
      v.literal("failed"), // rode its allowed runs and got no note
      v.literal("skipped") // arrived, or was still waiting, while triage was off; never rides
    )),
    batchId: v.optional(v.id("signalBatches")), // the last batch it rode in
    triageAttempts: v.optional(v.number()),
    note: v.optional(v.string()), // the first glance, written by the triage agent
    notedAt: v.optional(v.number()),
    // Escalation: triage's answer to "does this need a person?", the thread
    // that took the signal on, and the user's decision closing it.
    needsPerson: v.optional(v.boolean()),
    // Set while a yes has no thread; the queue the engine drains oldest first.
    escalation: v.optional(v.literal("waiting")),
    claimedBy: v.optional(v.id("chatThreads")),
    claimedAt: v.optional(v.number()),
    closedAt: v.optional(v.number()),
  })
    .index("by_namespace_created", ["namespaceId", "createdAt"])
    .index("by_source_dedupe", ["source", "dedupeKey"])
    .index("by_namespace_triage", ["namespaceId", "triage", "createdAt"])
    .index("by_namespace_escalation", ["namespaceId", "escalation", "createdAt"])
    .index("by_batch", ["batchId"]),

  // One triage wake: the signals that arrived together, handed to the
  // namespace's runner as a single run. A namespace has one batch out at a time.
  signalBatches: defineTable({
    namespaceId: v.id("namespaces"),
    status: v.union(
      v.literal("collecting"), // arrivals still settling, or waiting behind the batch that is out
      v.literal("ready"), // sealed; the runner may take it
      v.literal("running"),
      v.literal("complete"),
      v.literal("failed")
    ),
    firstSignalAt: v.number(),
    lastSignalAt: v.number(),
    signalCount: v.optional(v.number()),
    harness: v.optional(v.union(v.literal("claude"), v.literal("codex"), v.literal("gemini"))),
    model: v.optional(v.string()),
    prompt: v.optional(v.string()),
    result: v.optional(v.string()),
    startedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    toolCallCount: v.optional(v.number()),
    totalTokens: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_namespace_status", ["namespaceId", "status"]),

  // A source a namespace has registered to post signals through the generic
  // door. Only the hash of its secret is kept; the secret is shown once.
  signalSources: defineTable({
    namespaceId: v.id("namespaces"),
    name: v.string(),
    secretHash: v.string(), // sha256 hex
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_namespace_name", ["namespaceId", "name"]),

  // Lightweight peer comms for hand-cranked agent batches.
  // groupId is a capability-style string passed in the prompt; position is
  // monotonic within the group and lets agents poll without registration.
  agentComms: defineTable({
    groupId: v.string(),
    position: v.number(),
    instance: v.optional(v.string()),
    message: v.string(),
    createdAt: v.number(),
  })
    .index("by_group_position", ["groupId", "position"]),

  // Separate table for chat jobs - not tied to assignments
  chatJobs: defineTable({
    threadId: v.id("chatThreads"),
    namespaceId: v.id("namespaces"),
    harness: v.union(
      v.literal("claude"),
      v.literal("codex"),
      v.literal("gemini")
    ),
    model: v.optional(v.string()), // Model string passed to harness CLI
    context: v.string(), // JSON with thread info, mode, sessionId
    prompt: v.optional(v.string()), // Complete prompt sent to agent
    status: v.union(
      v.literal("pending"),
      v.literal("running"),
      v.literal("complete"),
      v.literal("failed")
    ),
    result: v.optional(v.string()),
    startedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    toolCallCount: v.optional(v.number()),
    subagentCount: v.optional(v.number()),
    totalTokens: v.optional(v.number()),
    lastEventAt: v.optional(v.number()),
    exitForced: v.optional(v.boolean()),
    // Phase 10: Operations Center Upgrade
    killRequested: v.optional(v.boolean()), // R1/R2: Chat job kill signal from UI
    createdAt: v.number(),
  })
    .index("by_namespace", ["namespaceId"])
    .index("by_status", ["status"])
    .index("by_namespace_status", ["namespaceId", "status"])
    .index("by_thread", ["threadId"])
    .index("by_thread_status", ["threadId", "status"])
    .index("by_status_killRequested", ["status", "killRequested"]),
});
