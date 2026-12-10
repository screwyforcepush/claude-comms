import { v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { requirePassword } from "./auth";
import { sourceNameRefusal } from "./lib/signals";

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
    const id = await ctx.db.insert("signals", {
      namespaceId: args.namespaceId,
      source: args.source,
      payload: args.payload,
      dedupeKey: args.dedupeKey,
      createdAt: Date.now(),
    });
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
