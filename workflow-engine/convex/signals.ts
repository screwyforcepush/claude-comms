import { v } from "convex/values";
import { internalMutation, internalQuery, query } from "./_generated/server";
import { requirePassword } from "./auth";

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
      const existing = await ctx.db
        .query("signals")
        .withIndex("by_source_dedupe", (q) =>
          q.eq("source", args.source).eq("dedupeKey", args.dedupeKey)
        )
        .first();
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
