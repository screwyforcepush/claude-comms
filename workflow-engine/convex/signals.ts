import { v } from "convex/values";
import { internal } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import {
  MutationCtx,
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { requirePassword } from "./auth";
import {
  DEFAULT_HARNESS_DEFAULTS,
  HarnessModelEntry,
  parseHarnessDefaults,
  resolveJobType,
} from "./lib/harnessDefaults";
import {
  TRIAGE_NOTE_MAX_CHARS,
  TRIAGE_QUIET_MS,
  batchTake,
  settleDueAt,
  signalDigest,
  sourceNameRefusal,
  unnotedAfterRun,
} from "./lib/signals";

/**
 * Signals — the log of things that happened in the world and were pushed in.
 *
 * Rows are written only by the engine's own doors (http.ts), never by a
 * password-holding client, so the write path is internal.
 */

export const resolveNamespace = internalQuery({
  args: { names: v.array(v.string()) },
  handler: async (ctx, args) => {
    for (const name of args.names) {
      const ns = await ctx.db
        .query("namespaces")
        .withIndex("by_name", (q) => q.eq("name", name))
        .first();
      if (ns) return ns._id;
    }
    return null;
  },
});

export const record = internalMutation({
  args: {
    namespaceId: v.id("namespaces"),
    source: v.string(),
    payload: v.string(),
    dedupeKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // A webhook is retried until acknowledged; the same event must log once.
    if (args.dedupeKey) {
      // Source names repeat across namespaces; a key only collides within one.
      const sameKey = await ctx.db
        .query("signals")
        .withIndex("by_source_dedupe", (q) =>
          q.eq("source", args.source).eq("dedupeKey", args.dedupeKey)
        )
        .collect();
      const existing = sameKey.find((s) => s.namespaceId === args.namespaceId);
      if (existing) return { id: existing._id, duplicate: true };
    }
    const now = Date.now();
    const id = await ctx.db.insert("signals", {
      namespaceId: args.namespaceId,
      source: args.source,
      payload: args.payload,
      dedupeKey: args.dedupeKey,
      createdAt: now,
      triage: "pending",
    });
    await noteArrival(ctx, args.namespaceId, now);
    return { id, duplicate: false };
  },
});

export const list = query({
  args: {
    password: v.string(),
    namespaceId: v.id("namespaces"),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requirePassword(args);
    const limit = Math.min(Math.max(args.limit ?? 20, 1), 100);
    return await ctx.db
      .query("signals")
      .withIndex("by_namespace_created", (q) => q.eq("namespaceId", args.namespaceId))
      .order("desc")
      .take(limit);
  },
});

// ── Sources: who may post through the generic door ──────────────────────────

/** Door-side lookup: the registered source for a namespace name, or null. */
export const sourceForDoor = internalQuery({
  args: { namespace: v.string(), source: v.string() },
  handler: async (ctx, args) => {
    const ns = await ctx.db
      .query("namespaces")
      .withIndex("by_name", (q) => q.eq("name", args.namespace))
      .first();
    if (!ns) return null;
    const src = await ctx.db
      .query("signalSources")
      .withIndex("by_namespace_name", (q) =>
        q.eq("namespaceId", ns._id).eq("name", args.source)
      )
      .first();
    if (!src) return null;
    return { namespaceId: ns._id, secretHash: src.secretHash };
  },
});

/**
 * Register a source, or rotate its secret if it already exists. The caller
 * generates the secret and sends only its hash.
 */
export const registerSource = mutation({
  args: {
    password: v.string(),
    namespaceId: v.id("namespaces"),
    name: v.string(),
    secretHash: v.string(),
  },
  handler: async (ctx, args) => {
    requirePassword(args);
    const refusal = sourceNameRefusal(args.name);
    if (refusal) throw new Error(refusal);
    if (!/^[0-9a-f]{64}$/.test(args.secretHash)) {
      throw new Error("secretHash must be a sha256 hex digest");
    }
    const now = Date.now();
    const existing = await ctx.db
      .query("signalSources")
      .withIndex("by_namespace_name", (q) =>
        q.eq("namespaceId", args.namespaceId).eq("name", args.name)
      )
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, { secretHash: args.secretHash, updatedAt: now });
      return { rotated: true };
    }
    await ctx.db.insert("signalSources", {
      namespaceId: args.namespaceId,
      name: args.name,
      secretHash: args.secretHash,
      createdAt: now,
      updatedAt: now,
    });
    return { rotated: false };
  },
});

export const removeSource = mutation({
  args: { password: v.string(), namespaceId: v.id("namespaces"), name: v.string() },
  handler: async (ctx, args) => {
    requirePassword(args);
    const existing = await ctx.db
      .query("signalSources")
      .withIndex("by_namespace_name", (q) =>
        q.eq("namespaceId", args.namespaceId).eq("name", args.name)
      )
      .first();
    if (!existing) return { removed: false };
    await ctx.db.delete(existing._id);
    return { removed: true };
  },
});

export const listSources = query({
  args: { password: v.string(), namespaceId: v.id("namespaces") },
  handler: async (ctx, args) => {
    requirePassword(args);
    const rows = await ctx.db
      .query("signalSources")
      .withIndex("by_namespace_name", (q) => q.eq("namespaceId", args.namespaceId))
      .collect();
    return rows.map(({ name, createdAt, updatedAt }) => ({ name, createdAt, updatedAt }));
  },
});

// ── Triage: one wake per burst ──────────────────────────────────────────────
// @see docs/project/spec/mental-model.md#mm-signals

const batchByStatus = (
  ctx: MutationCtx,
  namespaceId: Id<"namespaces">,
  status: "collecting" | "ready" | "running"
) =>
  ctx.db
    .query("signalBatches")
    .withIndex("by_namespace_status", (q) => q.eq("namespaceId", namespaceId).eq("status", status))
    .first();

/** An arrival joins the namespace's collecting batch, opening one if none is. */
async function noteArrival(ctx: MutationCtx, namespaceId: Id<"namespaces">, now: number) {
  const open = await batchByStatus(ctx, namespaceId, "collecting");
  if (open) {
    await ctx.db.patch(open._id, { lastSignalAt: now });
    return;
  }
  const batchId = await ctx.db.insert("signalBatches", {
    namespaceId,
    status: "collecting",
    firstSignalAt: now,
    lastSignalAt: now,
    createdAt: now,
  });
  await ctx.scheduler.runAfter(TRIAGE_QUIET_MS, internal.signals.settle, { batchId });
}

/**
 * Hand a collecting batch to the runner once it is due and no other batch is
 * out. Not due yet: look again when it will be. Another batch out: do nothing,
 * the run that finishes calls back here.
 */
export const settle = internalMutation({
  args: { batchId: v.id("signalBatches") },
  handler: async (ctx, args) => {
    const batch = await ctx.db.get(args.batchId);
    if (!batch || batch.status !== "collecting") return;

    const now = Date.now();
    const dueAt = settleDueAt(batch.firstSignalAt, batch.lastSignalAt);
    if (now < dueAt) {
      await ctx.scheduler.runAfter(dueAt - now, internal.signals.settle, args);
      return;
    }

    const out =
      (await batchByStatus(ctx, batch.namespaceId, "ready")) ??
      (await batchByStatus(ctx, batch.namespaceId, "running"));
    if (out) return;

    // Oldest first. Read lazily: one more than the cap tells us whether any are left over.
    const waiting = [];
    for await (const signal of ctx.db
      .query("signals")
      .withIndex("by_namespace_triage", (q) =>
        q.eq("namespaceId", batch.namespaceId).eq("triage", "pending")
      )) {
      waiting.push(signal);
      if (batchTake(waiting.map((s) => s.payload.length)) < waiting.length) break;
    }
    const taken = waiting.slice(0, batchTake(waiting.map((s) => s.payload.length)));
    if (taken.length === 0) {
      await ctx.db.delete(batch._id);
      return;
    }
    for (const signal of taken) {
      await ctx.db.patch(signal._id, {
        triage: "batched",
        batchId: batch._id,
        triageAttempts: (signal.triageAttempts ?? 0) + 1,
      });
    }

    // Stamped when the batch is sealed, like any job: the run is a complete spec.
    const ns = await ctx.db.get(batch.namespaceId);
    let entry: HarnessModelEntry = DEFAULT_HARNESS_DEFAULTS.default;
    try {
      const defaults = ns?.harnessDefaults
        ? parseHarnessDefaults(ns.harnessDefaults)
        : DEFAULT_HARNESS_DEFAULTS;
      const resolved = resolveJobType(defaults, "triage");
      entry = Array.isArray(resolved) ? resolved[0] : resolved;
    } catch {
      // A broken config must not strand the inbox; fall back to the default harness.
    }
    await ctx.db.patch(batch._id, {
      status: "ready",
      signalCount: taken.length,
      harness: entry.harness,
      model: entry.model,
    });

    // Leftovers have already waited: their batch is due the moment this one finishes.
    const leftover = waiting[taken.length];
    if (leftover) {
      await ctx.db.insert("signalBatches", {
        namespaceId: batch.namespaceId,
        status: "collecting",
        firstSignalAt: leftover.createdAt,
        lastSignalAt: leftover.createdAt,
        createdAt: now,
      });
    }
  },
});

/** Close a run: settle what its signals become, then let the next batch through. */
async function finishBatch(
  ctx: MutationCtx,
  batchId: Id<"signalBatches">,
  status: "complete" | "failed",
  fields: { result?: string; toolCallCount?: number; totalTokens?: number }
): Promise<boolean> {
  const batch = await ctx.db.get(batchId);
  if (!batch || (batch.status !== "running" && batch.status !== "ready")) return false;

  const update: Record<string, any> = { status, completedAt: Date.now() };
  if (fields.result !== undefined) update.result = fields.result;
  if (fields.toolCallCount !== undefined) update.toolCallCount = fields.toolCallCount;
  if (fields.totalTokens !== undefined) update.totalTokens = fields.totalTokens;
  await ctx.db.patch(batchId, update);

  // A signal the run left without a note rides once more, then is marked failed.
  const riders = await ctx.db
    .query("signals")
    .withIndex("by_batch", (q) => q.eq("batchId", batchId))
    .collect();
  for (const signal of riders) {
    if (signal.triage !== "batched") continue;
    await ctx.db.patch(signal._id, { triage: unnotedAfterRun(signal.triageAttempts ?? 1) });
  }

  const nextWaiting = await ctx.db
    .query("signals")
    .withIndex("by_namespace_triage", (q) =>
      q.eq("namespaceId", batch.namespaceId).eq("triage", "pending")
    )
    .first();
  if (nextWaiting) {
    const open = await batchByStatus(ctx, batch.namespaceId, "collecting");
    const nextId =
      open?._id ??
      (await ctx.db.insert("signalBatches", {
        namespaceId: batch.namespaceId,
        status: "collecting",
        firstSignalAt: nextWaiting.createdAt,
        lastSignalAt: nextWaiting.createdAt,
        createdAt: Date.now(),
      }));
    await ctx.scheduler.runAfter(0, internal.signals.settle, { batchId: nextId });
  }
  return true;
}

/** Runner-facing: sealed batches for a namespace, each with its signals' first-glance view. */
export const readyBatches = query({
  args: { password: v.string(), namespaceId: v.id("namespaces") },
  handler: async (ctx, args) => {
    requirePassword(args);
    const ready = await ctx.db
      .query("signalBatches")
      .withIndex("by_namespace_status", (q) =>
        q.eq("namespaceId", args.namespaceId).eq("status", "ready")
      )
      .collect();
    return await Promise.all(
      ready.map(async (batch) => {
        const riders = await ctx.db
          .query("signals")
          .withIndex("by_batch", (q) => q.eq("batchId", batch._id))
          .collect();
        return {
          batch: { _id: batch._id, harness: batch.harness ?? "claude", model: batch.model },
          signals: riders
            .filter((s) => s.triage === "batched")
            .sort((a, b) => a.createdAt - b.createdAt)
            .map(signalDigest),
        };
      })
    );
  },
});

/** Longest a run may stay out before the engine stops waiting for its runner. */
const LEASE_MAX_MS = 6 * 60 * 60 * 1000;

export const startBatch = mutation({
  args: {
    password: v.string(),
    id: v.id("signalBatches"),
    prompt: v.optional(v.string()),
    /** How long the runner allows the run, plus slack; after that the batch is failed. */
    leaseMs: v.number(),
  },
  handler: async (ctx, args) => {
    requirePassword(args);
    const batch = await ctx.db.get(args.id);
    if (!batch || batch.status !== "ready") return { started: false };
    const startedAt = Date.now();
    await ctx.db.patch(args.id, { status: "running", startedAt, prompt: args.prompt });
    // A runner that dies mid-run must not hold the namespace's inbox shut.
    await ctx.scheduler.runAfter(
      Math.min(Math.max(args.leaseMs, 60_000), LEASE_MAX_MS),
      internal.signals.expireBatch,
      { id: args.id, startedAt }
    );
    return { started: true };
  },
});

export const expireBatch = internalMutation({
  args: { id: v.id("signalBatches"), startedAt: v.number() },
  handler: async (ctx, args) => {
    const batch = await ctx.db.get(args.id);
    if (!batch || batch.status !== "running" || batch.startedAt !== args.startedAt) return;
    await finishBatch(ctx, args.id, "failed", {
      result: "The runner never reported back on this run.",
    });
  },
});

const batchOutcomeArgs = {
  password: v.string(),
  id: v.id("signalBatches"),
  result: v.optional(v.string()),
  toolCallCount: v.optional(v.number()),
  totalTokens: v.optional(v.number()),
};

export const completeBatch = mutation({
  args: batchOutcomeArgs,
  handler: async (ctx, { password, id, ...fields }) => {
    requirePassword({ password });
    return { finished: await finishBatch(ctx, id, "complete", fields) };
  },
});

export const failBatch = mutation({
  args: batchOutcomeArgs,
  handler: async (ctx, { password, id, ...fields }) => {
    requirePassword({ password });
    return { finished: await finishBatch(ctx, id, "failed", fields) };
  },
});

// ── Triage agent's tools ────────────────────────────────────────────────────
// Expected refusals come back as { ok: false, error } because production
// hides the text of a thrown error from the caller.

export const get = query({
  args: { password: v.string(), namespaceId: v.id("namespaces"), id: v.string() },
  handler: async (ctx, args) => {
    requirePassword(args);
    const id = ctx.db.normalizeId("signals", args.id);
    const signal = id ? await ctx.db.get(id) : null;
    if (!signal || signal.namespaceId !== args.namespaceId) return null;
    return signal;
  },
});

/** Write the first glance onto the signal's own log line. */
export const note = mutation({
  args: {
    password: v.string(),
    namespaceId: v.id("namespaces"),
    id: v.string(),
    note: v.string(),
  },
  handler: async (ctx, args) => {
    requirePassword(args);
    const id = ctx.db.normalizeId("signals", args.id);
    const signal = id ? await ctx.db.get(id) : null;
    if (!id || !signal || signal.namespaceId !== args.namespaceId) {
      return { ok: false as const, error: `No signal ${args.id} in this namespace` };
    }
    const text = args.note.trim();
    if (!text) return { ok: false as const, error: "The note is empty" };
    if (text.length > TRIAGE_NOTE_MAX_CHARS) {
      return {
        ok: false as const,
        error: `The note is ${text.length} characters; the limit is ${TRIAGE_NOTE_MAX_CHARS}`,
      };
    }
    await ctx.db.patch(id, { note: text, notedAt: Date.now(), triage: "noted" });
    return { ok: true as const };
  },
});

export const forAttachment = internalQuery({
  args: { namespaceId: v.id("namespaces"), id: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("signals", args.id);
    const signal = id ? await ctx.db.get(id) : null;
    if (!signal || signal.namespaceId !== args.namespaceId) return null;
    return { source: signal.source, payload: signal.payload };
  },
});

/**
 * A fresh download link for one of a mail's attachments. The file stays with
 * the mail provider and the provider's key stays here; the reader gets a
 * short-lived link only when it has decided the file is worth opening.
 */
export const attachmentLink = action({
  args: {
    password: v.string(),
    namespaceId: v.id("namespaces"),
    id: v.string(),
    attachmentId: v.string(),
  },
  handler: async (ctx, args): Promise<
    | { ok: false; error: string }
    | { ok: true; filename: string; contentType?: string; size?: number; downloadUrl: string; expiresAt?: string }
  > => {
    requirePassword(args);
    const signal: { source: string; payload: string } | null = await ctx.runQuery(
      internal.signals.forAttachment,
      { namespaceId: args.namespaceId, id: args.id }
    );
    if (!signal) return { ok: false, error: `No signal ${args.id} in this namespace` };
    if (signal.source !== "email") {
      return { ok: false, error: `Signal ${args.id} came from "${signal.source}"; only email signals have attachments` };
    }
    let mail: any;
    try {
      mail = JSON.parse(signal.payload);
    } catch {
      return { ok: false, error: `Signal ${args.id} has no readable mail payload` };
    }
    const listed: { id: string; filename?: string }[] = Array.isArray(mail?.attachments) ? mail.attachments : [];
    if (!listed.some((a) => a.id === args.attachmentId)) {
      const known = listed.map((a) => `${a.id} (${a.filename ?? "unnamed"})`).join(", ");
      return {
        ok: false,
        error: `Signal ${args.id} has no attachment ${args.attachmentId}. Its attachments: ${known || "none"}`,
      };
    }
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) return { ok: false, error: "The engine has no mail provider key configured" };

    const res = await fetch(
      `https://api.resend.com/emails/receiving/${encodeURIComponent(mail.emailId)}/attachments/${encodeURIComponent(args.attachmentId)}`,
      { headers: { Authorization: `Bearer ${apiKey}` } }
    );
    if (!res.ok) {
      return {
        ok: false,
        error:
          res.status === 404
            ? "The mail provider no longer holds this attachment (it keeps mail for 30 days)"
            : `The mail provider refused the attachment request (HTTP ${res.status})`,
      };
    }
    const found: any = await res.json();
    if (typeof found?.download_url !== "string") {
      return { ok: false, error: "The mail provider returned no download link for this attachment" };
    }
    return {
      ok: true,
      filename: found.filename ?? "attachment",
      contentType: found.content_type,
      size: found.size,
      downloadUrl: found.download_url,
      expiresAt: found.expires_at,
    };
  },
});
