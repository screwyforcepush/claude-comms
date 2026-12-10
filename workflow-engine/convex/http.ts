import { httpRouter } from "convex/server";
import { Id } from "./_generated/dataModel";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  SIGNAL_IN_ROUTE_PREFIX,
  SIGNAL_PAYLOAD_MAX_BYTES,
  buildEmailPayload,
  namespaceCandidates,
  parseSignalPath,
  secretMatches,
  verifySvixSignature,
} from "./lib/signals";
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_ROUTE_PREFIX,
  attachmentResponseHeaders,
  bearerFrom,
  corsHeaders,
  isAuthorized,
  parseAttachmentPath,
} from "./lib/attachments";

const http = httpRouter();

// @see docs/project/spec/mental-model.md — UI Mental Model / Message Attachments
const getAttachment = httpAction(async (ctx, request) => {
  try {
    const url = new URL(request.url);
    const storageId = parseAttachmentPath(url.pathname);
    if (!storageId) {
      return textResponse("Bad attachment path", 400);
    }

    const expected = process.env.ADMIN_PASSWORD;
    if (!expected) {
      return textResponse("Server misconfigured", 500);
    }

    const bearer = bearerFrom(request.headers.get("Authorization"));
    if (!isAuthorized(bearer, expected)) {
      return textResponse("Unauthorized", 401);
    }

    let blob: Blob | null;
    try {
      blob = await ctx.storage.get(storageId as Id<"_storage">);
    } catch {
      return textResponse("Attachment not found", 404);
    }

    if (!blob) {
      return textResponse("Attachment not found", 404);
    }

    if (blob.size > ATTACHMENT_MAX_BYTES) {
      return textResponse("Attachment exceeds the 20 MB fetch limit", 413);
    }

    return new Response(blob, {
      status: 200,
      headers: attachmentResponseHeaders({
        mime: blob.type,
        size: blob.size,
        name: url.searchParams.get("filename") || storageId,
      }),
    });
  } catch {
    const expected = process.env.ADMIN_PASSWORD;
    return textResponse(expected ? "Unauthorized" : "Server misconfigured", expected ? 401 : 500);
  }
});

const optionsAttachment = httpAction(async () => {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(),
  });
});

http.route({
  pathPrefix: ATTACHMENT_ROUTE_PREFIX,
  method: "GET",
  handler: getAttachment,
});

http.route({
  pathPrefix: ATTACHMENT_ROUTE_PREFIX,
  method: "OPTIONS",
  handler: optionsAttachment,
});

// Signal door: inbound email via Resend. The webhook carries the envelope
// only; the body is fetched from Resend before the row is written. Any
// non-2xx answer makes Resend retry, so a failed fetch is never a lost mail.
const RESEND_SIGNAL_ROUTE = "/signals/resend";

const postResendSignal = httpAction(async (ctx, request) => {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  const apiKey = process.env.RESEND_API_KEY;
  const domain = process.env.RESEND_INBOUND_DOMAIN;
  if (!secret || !apiKey || !domain) {
    return textResponse("Server misconfigured", 500);
  }

  const body = await request.text();
  const verified = await verifySvixSignature({
    secret,
    id: request.headers.get("svix-id"),
    timestamp: request.headers.get("svix-timestamp"),
    signature: request.headers.get("svix-signature"),
    body,
    nowMs: Date.now(),
  });
  if (!verified) {
    return textResponse("Unauthorized", 401);
  }

  let event: any;
  try {
    event = JSON.parse(body);
  } catch {
    return textResponse("Bad payload", 400);
  }
  if (event?.type !== "email.received" || !event.data?.email_id) {
    return textResponse("Ignored", 200);
  }
  const data = event.data;

  const addresses = [data.to, data.cc, data.bcc, data.received_for]
    .filter(Array.isArray)
    .flat();
  const names = namespaceCandidates(addresses, domain);
  const namespaceId = names.length > 0
    ? await ctx.runQuery(internal.signals.resolveNamespace, { names })
    : null;
  if (!namespaceId) {
    console.warn(`[signals] email ${data.email_id} matched no namespace (candidates: ${names.join(", ") || "none"})`);
    return textResponse("No namespace", 200);
  }

  const res = await fetch(
    `https://api.resend.com/emails/receiving/${encodeURIComponent(data.email_id)}?html_format=cid`,
    { headers: { Authorization: `Bearer ${apiKey}` } }
  );
  if (!res.ok) {
    console.error(`[signals] Resend fetch for ${data.email_id} failed: ${res.status}`);
    return textResponse("Upstream fetch failed", 502);
  }
  const email = await res.json();

  const result = await ctx.runMutation(internal.signals.record, {
    namespaceId,
    source: "email",
    payload: JSON.stringify(buildEmailPayload(data, email)),
    dedupeKey: String(data.email_id),
  });
  return textResponse(result.duplicate ? "Duplicate" : "Recorded", 200);
});

http.route({
  path: RESEND_SIGNAL_ROUTE,
  method: "POST",
  handler: postResendSignal,
});

// Signal door: generic. A source the namespace registered posts any body to
// /signals/in/<namespace>/<source> with its own secret as a bearer token. The
// body is logged verbatim. An unknown namespace, an unknown source and a wrong
// secret all answer the same, so the door reveals nothing about what exists.
const postSignal = httpAction(async (ctx, request) => {
  const target = parseSignalPath(new URL(request.url).pathname);
  if (!target) {
    return textResponse("Bad signal path", 400);
  }

  const registered = await ctx.runQuery(internal.signals.sourceForDoor, target);
  const presented = bearerFrom(request.headers.get("Authorization"));
  // Hash even when nothing is registered, so timing does not tell the cases apart.
  const admitted = await secretMatches(presented, registered?.secretHash ?? "");
  if (!registered || !admitted) {
    return textResponse("Unauthorized", 401);
  }

  const body = await request.text();
  if (body.length === 0) {
    return textResponse("Empty payload", 400);
  }
  if (new TextEncoder().encode(body).byteLength > SIGNAL_PAYLOAD_MAX_BYTES) {
    return textResponse("Payload exceeds the 512 KB signal limit", 413);
  }

  const result = await ctx.runMutation(internal.signals.record, {
    namespaceId: registered.namespaceId,
    source: target.source,
    payload: body,
    dedupeKey: request.headers.get("Idempotency-Key") || undefined,
  });
  return textResponse(result.duplicate ? "Duplicate" : "Recorded", 200);
});

http.route({
  pathPrefix: SIGNAL_IN_ROUTE_PREFIX,
  method: "POST",
  handler: postSignal,
});

export default http;

function textResponse(message: string, status: number): Response {
  return new Response(message, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Access-Control-Allow-Origin": "*",
    },
  });
}
