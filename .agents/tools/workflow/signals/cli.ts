#!/usr/bin/env npx tsx
/**
 * Signals CLI — set-up and inspection for the signal doors.
 *
 * Kept apart from the workflow CLI on purpose: registering a source is done
 * once per source, not on the assignment path. See README.md beside this file.
 *
 * Usage:
 *   npx tsx .agents/tools/workflow/signals/cli.ts <command>
 *
 * Commands:
 *   log [--limit N] [--days N] [--closed]
 *                            List this namespace's recent open signals
 *   show <signalId>          One signal in full, with its triage note
 *   note <signalId> --needs-person <yes|no> <text> | --file <path|->
 *                            Write the first-glance note onto a signal
 *   claim <signalId>...      Take signals on for a thread
 *   close <signalId>...      Mark signals closed once the user has decided
 *   attachment <signalId> <attachmentId> --out <path>
 *                            Download one of a mail's attachments
 *   sources                  List sources registered to post signals
 *   source-add <name>        Register a source (or rotate its secret); prints the
 *                            webhook URL and the secret once
 *   source-remove <name>     Remove a source; its secret stops working
 */

import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";
import { createHash, randomBytes } from "crypto";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";
import { deriveSiteUrl } from "../lib/attachments.js";

const api = anyApi;

interface Config {
  convexUrl: string;
  convexSiteUrl?: string;
  namespace: string;
  password: string;
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const config: Config = JSON.parse(readFileSync(join(__dirname, "..", "config.json"), "utf-8"));
const client = new ConvexHttpClient(config.convexUrl);

const USAGE = `Signals CLI

Reading the log:
  log [--limit N] [--days N] [--closed]
                           This namespace's signals, newest first, one headline
                           each. By default: open signals only, the most recent
                           100, from the last 30 days. Closed signals are hidden
                           unless --closed is given; widen the window with
                           --limit (up to 500) and --days. Each row shows what
                           triage made of it (note, needsPerson) and, when a
                           thread has taken it on, that thread's id (claimedBy).
  show <signalId>          One signal in full: the payload as sent and its note
  attachment <signalId> <attachmentId> --out <path>
                           Download one of a mail's attachments. Attachment ids
                           are listed on the signal (see show).

Triage:
  note <signalId> --needs-person <yes|no> <text>
  note <signalId> --needs-person <yes|no> --file <path|->
                           Write the first-glance note onto a signal, and say
                           whether it needs a person. From stdin:
                             note <signalId> --needs-person no --file - <<'NOTE'
                             ...
                             NOTE

Taking signals on (from a chat thread):
  claim <signalId>... [--thread <threadId>]
                           This thread takes the signals on. Any signal may be
                           claimed, whatever triage said of it. One already
                           claimed by another thread is refused, with that
                           thread's id: read it with
                             npx tsx .agents/tools/workflow/cli.ts chat-thread <threadId>
  close <signalId>... [--thread <threadId>]
                           The user has decided what to do about these signals,
                           including nothing. Closed signals leave the default
                           log view.
  --thread defaults to WORKFLOW_THREAD_ID, which a chat thread's agent already has.

Sources (set-up, once per source):
  sources                  List sources registered to post signals
  source-add <name>        Register a source (or rotate its secret); prints the
                           webhook URL and the secret once
  source-remove <name>     Remove a source; its secret stops working

Instructions: .agents/tools/workflow/signals/README.md`;

function output(data: unknown) {
  console.log(JSON.stringify(data, null, 2));
}

function error(message: string): never {
  console.error(JSON.stringify({ error: message }));
  process.exit(1);
}

async function getNamespaceId(): Promise<string> {
  const ns = await client.query(api.namespaces.getByName, {
    password: config.password,
    name: config.namespace,
  });
  if (!ns) error(`Namespace "${config.namespace}" not found. Run 'npx tsx init.ts' first.`);
  return ns._id;
}

function positiveInt(flag: string, raw: string | undefined): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) error(`${flag} must be a positive integer`);
  return n;
}

async function log(args: string[]) {
  const query: { limit?: number; days?: number; includeClosed?: boolean } = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--limit") query.limit = positiveInt("--limit", args[++i]);
    else if (args[i] === "--days") query.days = positiveInt("--days", args[++i]);
    else if (args[i] === "--closed") query.includeClosed = true;
    else error("Usage: log [--limit N] [--days N] [--closed]");
  }
  const { rows, cutShort } = await client.query(api.signals.list, {
    password: config.password,
    namespaceId: await getNamespaceId(),
    ...query,
  });
  output(rows.map(present));
  if (cutShort) {
    console.error("The listing was cut short by size. Narrow it with --limit or --days to see older signals.");
  }
}

const iso = (ms: number) => new Date(ms).toISOString();

function present(r: any) {
  let payload: unknown = r.payload;
  if (typeof r.payload === "string") {
    try { payload = JSON.parse(r.payload); } catch { /* not JSON: show as sent */ }
  }
  return {
    _id: r._id,
    source: r.source,
    createdAt: iso(r.createdAt),
    ...(r.headline ? { headline: r.headline } : {}),
    ...(r.dedupeKey ? { dedupeKey: r.dedupeKey } : {}),
    ...(r.triage ? { triage: r.triage } : {}),
    ...(r.needsPerson !== undefined ? { needsPerson: r.needsPerson } : {}),
    ...(r.note ? { note: r.note, notedAt: iso(r.notedAt) } : {}),
    ...(r.claimedBy ? { claimedBy: r.claimedBy, claimedAt: iso(r.claimedAt) } : {}),
    ...(r.closedAt ? { closedAt: iso(r.closedAt) } : {}),
    ...(payload !== undefined ? { payload } : {}),
  };
}

async function show(id: string) {
  const row = await client.query(api.signals.get, {
    password: config.password,
    namespaceId: await getNamespaceId(),
    id,
  });
  if (!row) error(`No signal ${id} in this namespace. "log" lists recent signal ids.`);
  output(present(row));
}

const NOTE_USAGE = "Usage: note <signalId> --needs-person <yes|no> <text> | --file <path|->";

async function note(id: string, args: string[]) {
  const rest = [...args];
  const flag = rest.indexOf("--needs-person");
  if (flag === -1) {
    error(`Say whether this signal needs a person: add --needs-person yes or --needs-person no. ${NOTE_USAGE}`);
  }
  const answer = rest[flag + 1];
  if (answer !== "yes" && answer !== "no") error(`--needs-person takes yes or no. ${NOTE_USAGE}`);
  rest.splice(flag, 2);

  let text: string;
  if (rest[0] === "--file") {
    if (!rest[1] || rest.length !== 2) error(NOTE_USAGE);
    try {
      text = readFileSync(rest[1] === "-" ? 0 : rest[1], "utf-8");
    } catch (e) {
      error(`Could not read the note from ${rest[1]}: ${e instanceof Error ? e.message : String(e)}`);
    }
  } else {
    text = rest.join(" ");
  }
  if (!text.trim()) error(`The note is empty. ${NOTE_USAGE}`);
  const result = await client.mutation(api.signals.note, {
    password: config.password,
    namespaceId: await getNamespaceId(),
    id,
    note: text,
    needsPerson: answer === "yes",
  });
  if (!result.ok) error(result.error);
  output({ ok: true, noted: id, needsPerson: answer === "yes" });
}

/** Signal ids and the thread acting on them, from `<id>... [--thread <threadId>]`. */
function idsAndThread(command: string, args: string[]): { ids: string[]; threadId?: string } {
  const rest = [...args];
  let threadId = process.env.WORKFLOW_THREAD_ID;
  const flag = rest.indexOf("--thread");
  if (flag !== -1) {
    threadId = rest[flag + 1];
    if (!threadId) error(`--thread needs a thread id. Usage: ${command} <signalId>... [--thread <threadId>]`);
    rest.splice(flag, 2);
  }
  if (rest.length === 0) error(`Usage: ${command} <signalId>... [--thread <threadId>]`);
  return { ids: rest, threadId };
}

/** Run one mutation per signal; report each, and fail the call if any was refused. */
async function eachSignal(
  ids: string[],
  verb: string,
  run: (id: string, namespaceId: string) => Promise<{ ok: boolean; error?: string }>
) {
  const namespaceId = await getNamespaceId();
  const done: string[] = [];
  const refused: { id: string; error: string }[] = [];
  for (const id of ids) {
    const result = await run(id, namespaceId);
    if (result.ok) done.push(id);
    else refused.push({ id, error: result.error ?? "refused" });
  }
  if (refused.length > 0) {
    console.error(JSON.stringify({ error: `Not every signal was ${verb}`, [verb]: done, refused }, null, 2));
    process.exit(1);
  }
  output({ ok: true, [verb]: done });
}

async function claim(args: string[]) {
  const { ids, threadId } = idsAndThread("claim", args);
  if (!threadId) error("claim needs a thread: pass --thread <threadId> (a chat thread's agent has WORKFLOW_THREAD_ID set)");
  await eachSignal(ids, "claimed", (id, namespaceId) =>
    client.mutation(api.signals.claim, { password: config.password, namespaceId, id, threadId })
  );
}

async function close(args: string[]) {
  const { ids, threadId } = idsAndThread("close", args);
  await eachSignal(ids, "closed", (id, namespaceId) =>
    client.mutation(api.signals.close, {
      password: config.password,
      namespaceId,
      id,
      ...(threadId ? { threadId } : {}),
    })
  );
}

async function attachment(id: string, attachmentId: string, outPath: string) {
  const link = await client.action(api.signals.attachmentLink, {
    password: config.password,
    namespaceId: await getNamespaceId(),
    id,
    attachmentId,
  });
  if (!link.ok) error(link.error);
  const res = await fetch(link.downloadUrl);
  if (!res.ok) error(`Download failed (HTTP ${res.status}). Run the command again for a fresh link.`);
  const bytes = Buffer.from(await res.arrayBuffer());
  const path = resolve(outPath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
  output({
    ok: true,
    path,
    filename: link.filename,
    ...(link.contentType ? { contentType: link.contentType } : {}),
    size: bytes.length,
  });
}

async function sources() {
  const rows = await client.query(api.signals.listSources, {
    password: config.password,
    namespaceId: await getNamespaceId(),
  });
  output(rows.map((r: any) => ({
    name: r.name,
    createdAt: new Date(r.createdAt).toISOString(),
    secretSetAt: new Date(r.updatedAt).toISOString(),
  })));
}

async function sourceAdd(name: string) {
  // The server refuses these too, but production hides its error text.
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name)) {
    error("Source name must be 1-64 chars of a-z, 0-9, dot, dash or underscore, starting with a letter or digit");
  }
  if (name === "email") {
    error('"email" is reserved for the engine\'s own inbound mail door');
  }
  // The secret is made here and only its hash leaves this machine.
  const secret = `sig_${randomBytes(32).toString("base64url")}`;
  const secretHash = createHash("sha256").update(secret).digest("hex");
  const result = await client.mutation(api.signals.registerSource, {
    password: config.password,
    namespaceId: await getNamespaceId(),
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

async function sourceRemove(name: string) {
  const result = await client.mutation(api.signals.removeSource, {
    password: config.password,
    namespaceId: await getNamespaceId(),
    name,
  });
  if (!result.removed) error(`No signal source named "${name}" in this namespace`);
  output({ ok: true, removed: name });
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === "help" || command === "--help") {
    console.log(USAGE);
    return;
  }
  try {
    switch (command) {
      case "log":
        await log(rest);
        break;
      case "show":
        if (!rest[0] || rest.length !== 1) error("Usage: show <signalId>");
        await show(rest[0]);
        break;
      case "note":
        if (!rest[0] || rest[0].startsWith("--")) error(NOTE_USAGE);
        await note(rest[0], rest.slice(1));
        break;
      case "claim":
        await claim(rest);
        break;
      case "close":
        await close(rest);
        break;
      case "attachment":
        if (rest.length !== 4 || rest[2] !== "--out") {
          error("Usage: attachment <signalId> <attachmentId> --out <path>");
        }
        await attachment(rest[0], rest[1], rest[3]);
        break;
      case "sources":
        await sources();
        break;
      case "source-add":
        if (!rest[0]) error("Source name required");
        await sourceAdd(rest[0]);
        break;
      case "source-remove":
        if (!rest[0]) error("Source name required");
        await sourceRemove(rest[0]);
        break;
      default:
        error(`Unknown command: ${command}. Run "help" for usage.`);
    }
  } catch (e) {
    error(e instanceof Error ? e.message : String(e));
  }
}

main();
