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
 *   log [--limit N]          List this namespace's most recent signals
 *   sources                  List sources registered to post signals
 *   source-add <name>        Register a source (or rotate its secret); prints the
 *                            webhook URL and the secret once
 *   source-remove <name>     Remove a source; its secret stops working
 */

import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";
import { createHash, randomBytes } from "crypto";
import { readFileSync } from "fs";
import { dirname, join } from "path";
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

Commands:
  log [--limit N]          List this namespace's most recent signals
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

async function log(limitArg?: string) {
  const limit = limitArg === undefined ? undefined : Number(limitArg);
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
    error("--limit must be a positive integer");
  }
  const rows = await client.query(api.signals.list, {
    password: config.password,
    namespaceId: await getNamespaceId(),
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
      case "log": {
        if (rest.length > 0 && (rest[0] !== "--limit" || rest.length !== 2)) {
          error("Usage: log [--limit N]");
        }
        await log(rest[1]);
        break;
      }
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
