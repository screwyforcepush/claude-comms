/**
 * Signal door — pure decisions.
 *
 * A signal is something that happened in the world and was pushed into the
 * engine by a source nobody in the machine authored. These helpers decide who
 * may post, which namespace a mail belongs to, and what is kept on the log line.
 */

/** Svix rejects anything older or newer than five minutes; so do we. */
const SVIX_TOLERANCE_MS = 5 * 60 * 1000;

/** Per-body cap: one mail must fit a Convex document (1 MiB) with room to spare. */
export const EMAIL_BODY_MAX_CHARS = 200_000;

export interface SvixVerifyInput {
  /** Signing secret as issued, `whsec_<base64>` */
  secret: string;
  id: string | null;
  timestamp: string | null;
  signature: string | null;
  /** The raw request body, byte-for-byte as received */
  body: string;
  nowMs: number;
}

/**
 * Verify a Svix-signed webhook (the scheme Resend signs with).
 * HMAC-SHA256 over `${id}.${timestamp}.${body}`, keyed by the base64-decoded secret.
 */
export async function verifySvixSignature(input: SvixVerifyInput): Promise<boolean> {
  const { secret, id, timestamp, signature, body, nowMs } = input;
  if (!secret || !id || !timestamp || !signature) return false;

  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds)) return false;
  if (Math.abs(nowMs - seconds * 1000) > SVIX_TOLERANCE_MS) return false;

  let keyBytes: Uint8Array;
  try {
    keyBytes = base64ToBytes(secret.startsWith("whsec_") ? secret.slice(6) : secret);
  } catch {
    return false;
  }

  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes.buffer as ArrayBuffer,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${id}.${timestamp}.${body}`)
  );
  const expected = bytesToBase64(new Uint8Array(mac));

  let matched = false;
  for (const candidate of signature.split(" ")) {
    const [version, value] = candidate.split(",");
    if (version !== "v1" || !value) continue;
    if (constantTimeEqual(value, expected)) matched = true;
  }
  return matched;
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/**
 * Namespace names a mail is addressed to: the local part of every address at
 * the receiving domain, lowercased, plus-suffix dropped, in order, deduped.
 * One receiving domain serves every namespace; the local part is the routing key.
 */
export function namespaceCandidates(addresses: string[], receivingDomain: string): string[] {
  const domain = receivingDomain.trim().toLowerCase();
  const out: string[] = [];
  for (const raw of addresses) {
    if (typeof raw !== "string") continue;
    const angled = raw.match(/<([^>]+)>/);
    const address = (angled ? angled[1] : raw).trim().toLowerCase();
    const at = address.lastIndexOf("@");
    if (at <= 0) continue;
    if (address.slice(at + 1) !== domain) continue;
    const local = address.slice(0, at).split("+")[0];
    if (local && !out.includes(local)) out.push(local);
  }
  return out;
}

export interface EmailSignalPayload {
  /** Pointer back to the source: the provider's id for this mail */
  emailId: string;
  messageId?: string;
  from: string;
  fromHeader?: string;
  to: string[];
  cc?: string[];
  receivedFor?: string[];
  subject: string;
  text?: string;
  /** Kept only when the mail has no text part */
  html?: string;
  truncated?: boolean;
  authentication?: { spf?: string; dkim?: string; dmarc?: string };
  attachments: { id: string; filename?: string; contentType?: string; size?: number }[];
}

/**
 * What of an email is kept on the log line. The webhook event carries the
 * envelope; the fetched email carries the body. The mail itself stays with the
 * provider — attachments ride as metadata, and no signed download link is kept.
 */
export function buildEmailPayload(event: any, email: any): EmailSignalPayload {
  const e = event ?? {};
  const m = email ?? {};
  let truncated = false;
  const cap = (s: unknown): string | undefined => {
    if (typeof s !== "string" || s.length === 0) return undefined;
    if (s.length <= EMAIL_BODY_MAX_CHARS) return s;
    truncated = true;
    return s.slice(0, EMAIL_BODY_MAX_CHARS);
  };
  const list = (x: unknown): string[] | undefined =>
    Array.isArray(x) && x.length > 0 ? x.filter((a) => typeof a === "string") : undefined;

  const text = cap(m.text);
  const html = text === undefined ? cap(m.html) : undefined;
  const auth = m.authentication;
  const attachments = Array.isArray(m.attachments) && m.attachments.length > 0
    ? m.attachments
    : Array.isArray(e.attachments) ? e.attachments : [];
  const fromHeader = typeof m.headers?.from === "string" ? m.headers.from : undefined;

  const payload: EmailSignalPayload = {
    emailId: String(e.email_id ?? m.id ?? ""),
    messageId: e.message_id ?? m.message_id ?? undefined,
    from: String(e.from ?? m.from ?? ""),
    ...(fromHeader ? { fromHeader } : {}),
    to: list(e.to) ?? list(m.to) ?? [],
    ...(list(e.cc) ?? list(m.cc) ? { cc: list(e.cc) ?? list(m.cc) } : {}),
    ...(list(e.received_for) ?? list(m.received_for)
      ? { receivedFor: list(e.received_for) ?? list(m.received_for) }
      : {}),
    subject: String(e.subject ?? m.subject ?? ""),
    ...(text !== undefined ? { text } : {}),
    ...(html !== undefined ? { html } : {}),
    ...(auth && typeof auth === "object"
      ? { authentication: { spf: auth.spf, dkim: auth.dkim, dmarc: auth.dmarc } }
      : {}),
    attachments: attachments.map((a: any) => ({
      id: String(a.id ?? ""),
      ...(a.filename ? { filename: a.filename } : {}),
      ...(a.content_type ? { contentType: a.content_type } : {}),
      ...(typeof a.size === "number" ? { size: a.size } : {}),
    })),
  };
  if (truncated) payload.truncated = true;
  return payload;
}

// ── Generic door ────────────────────────────────────────────────────────────
// Any source a namespace has registered may post to
// `/signals/in/<namespace>/<source>` with its own secret as a bearer token.
// The secret can add rows to that one source's log and do nothing else.

export const SIGNAL_IN_ROUTE_PREFIX = "/signals/in/";

/** One signal must fit a Convex document (1 MiB) with room to spare. */
export const SIGNAL_PAYLOAD_MAX_BYTES = 512 * 1024;

/** Sources the engine's own doors write; a namespace cannot register these. */
export const RESERVED_SOURCES = ["email"];

const NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** Why a source name cannot be registered, or null when it can. */
export function sourceNameRefusal(name: string): string | null {
  if (!NAME_PATTERN.test(name)) {
    return "Source name must be 1-64 chars of a-z, 0-9, dot, dash or underscore, starting with a letter or digit";
  }
  if (RESERVED_SOURCES.includes(name)) {
    return `"${name}" is reserved for the engine's own door`;
  }
  return null;
}

/** `/signals/in/<namespace>/<source>` → its two parts, or null for any other shape. */
export function parseSignalPath(pathname: string): { namespace: string; source: string } | null {
  if (!pathname.startsWith(SIGNAL_IN_ROUTE_PREFIX)) return null;
  const parts = pathname.slice(SIGNAL_IN_ROUTE_PREFIX.length).split("/");
  if (parts.length !== 2) return null;
  let namespace: string;
  let source: string;
  try {
    namespace = decodeURIComponent(parts[0]);
    source = decodeURIComponent(parts[1]);
  } catch {
    return null;
  }
  if (!namespace || !NAME_PATTERN.test(source)) return null;
  return { namespace, source };
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** True when the presented bearer secret hashes to the stored hash. */
export async function secretMatches(presented: string | null, storedHash: string): Promise<boolean> {
  if (!presented) return false;
  return constantTimeEqual(await sha256Hex(presented), storedHash);
}

// ── Triage: one wake per burst ──────────────────────────────────────────────
// @see docs/project/spec/mental-model.md#mm-signals
// Arrivals open a collecting batch per namespace. It is handed to the runner
// once arrivals go quiet, or once the first arrival has waited long enough,
// and a namespace has one batch out at a time.

/** No new signal for this long and the batch is handed over. */
export const TRIAGE_QUIET_MS = 60_000;
/** A steady trickle cannot hold the first signal back longer than this. */
export const TRIAGE_MAX_WAIT_MS = 5 * 60_000;
export const TRIAGE_BATCH_MAX_SIGNALS = 25;
/** Payload characters one batch may carry, so reading it stays inside a transaction. */
export const TRIAGE_BATCH_MAX_CHARS = 3_000_000;
/** Runs a signal may ride in before it is marked failed; stops a poison payload looping. */
export const TRIAGE_MAX_ATTEMPTS = 2;
export const TRIAGE_NOTE_MAX_CHARS = 4_000;
export const TRIAGE_EXCERPT_CHARS = 1_200;

export type TriageState = "pending" | "batched" | "noted" | "failed";

/** When a collecting batch is due: quiet since the last arrival, or the first has waited the maximum. */
export function settleDueAt(firstSignalAt: number, lastSignalAt: number): number {
  return Math.min(lastSignalAt + TRIAGE_QUIET_MS, firstSignalAt + TRIAGE_MAX_WAIT_MS);
}

/**
 * How many of the waiting signals (oldest first, by payload length) ride in
 * the next batch. Always at least one, so an oversized signal is not stranded.
 */
export function batchTake(payloadLengths: number[]): number {
  let chars = 0;
  let taken = 0;
  for (const length of payloadLengths) {
    if (taken >= TRIAGE_BATCH_MAX_SIGNALS) break;
    if (taken > 0 && chars + length > TRIAGE_BATCH_MAX_CHARS) break;
    chars += length;
    taken++;
  }
  return taken;
}

/** Where a signal that rode in a finished run and got no note goes next. */
export function unnotedAfterRun(attempts: number): TriageState {
  return attempts >= TRIAGE_MAX_ATTEMPTS ? "failed" : "pending";
}

export interface SignalDigest {
  id: string;
  source: string;
  receivedAt: number;
  /** What the triage prompt shows of the signal; the full row is one command away. */
  summary: string;
}

function excerpt(label: string, text: string): string {
  if (text.length <= TRIAGE_EXCERPT_CHARS) return `${label}:\n${text}`;
  return `${label} (first ${TRIAGE_EXCERPT_CHARS} of ${text.length} characters):\n${text.slice(0, TRIAGE_EXCERPT_CHARS)}`;
}

function kilobytes(size: number): string {
  return size >= 1024 * 1024 ? `${(size / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`;
}

/**
 * The first-glance view of a signal. Mail shows who, what and which files;
 * anything else shows the opening of the payload as sent.
 */
export function signalDigest(signal: { _id: string; source: string; payload: string; createdAt: number }): SignalDigest {
  const base = { id: signal._id, source: signal.source, receivedAt: signal.createdAt };
  let mail: Partial<EmailSignalPayload> | null = null;
  if (signal.source === "email") {
    try {
      const parsed = JSON.parse(signal.payload);
      if (parsed && typeof parsed === "object") mail = parsed;
    } catch {
      mail = null;
    }
  }
  if (!mail) return { ...base, summary: excerpt("Payload", signal.payload) };

  const lines = [`From: ${mail.fromHeader || mail.from || "(unknown)"}`, `Subject: ${mail.subject || "(none)"}`];
  const attachments = Array.isArray(mail.attachments) ? mail.attachments : [];
  if (attachments.length > 0) {
    lines.push(`Attachments (${attachments.length}):`);
    for (const a of attachments) {
      const facts = [a.contentType, typeof a.size === "number" ? kilobytes(a.size) : undefined]
        .filter(Boolean)
        .join(", ");
      lines.push(`  - ${a.filename || "(unnamed)"}${facts ? ` (${facts})` : ""}, attachment id ${a.id}`);
    }
  }
  const body = mail.text ?? mail.html ?? "";
  lines.push(body ? excerpt(mail.text ? "Body" : "Body (HTML)", body) : "Body: (empty)");
  return { ...base, summary: lines.join("\n") };
}
