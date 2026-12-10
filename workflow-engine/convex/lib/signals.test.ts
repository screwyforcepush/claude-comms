/**
 * Tests for the signal door's decisions: who may post, which namespace a
 * mail belongs to, and what of an email is kept on the log line.
 *
 * Run with: npx tsx --test workflow-engine/convex/lib/signals.test.ts
 */

import { describe, it } from "node:test";
import assert from "node:assert";
import { createHmac } from "node:crypto";
import {
  EMAIL_BODY_MAX_CHARS,
  buildEmailPayload,
  namespaceCandidates,
  parseSignalPath,
  secretMatches,
  sha256Hex,
  sourceNameRefusal,
  verifySvixSignature,
} from "./signals";

const SECRET_BYTES = Buffer.from("signal-door-test-secret-0123456789");
const SECRET = `whsec_${SECRET_BYTES.toString("base64")}`;
const NOW_MS = 1_800_000_000_000;
const TS = String(NOW_MS / 1000);
const BODY = '{"type":"email.received"}';

function sign(id: string, timestamp: string, body: string, key = SECRET_BYTES): string {
  return "v1," + createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
}

describe("verifySvixSignature", () => {
  it("accepts a body signed with the door's secret", async () => {
    const ok = await verifySvixSignature({
      secret: SECRET, id: "msg_1", timestamp: TS, signature: sign("msg_1", TS, BODY), body: BODY, nowMs: NOW_MS,
    });
    assert.strictEqual(ok, true);
  });

  it("accepts when any one of several space-separated signatures matches", async () => {
    const ok = await verifySvixSignature({
      secret: SECRET, id: "msg_1", timestamp: TS,
      signature: `v1,AAAA ${sign("msg_1", TS, BODY)}`, body: BODY, nowMs: NOW_MS,
    });
    assert.strictEqual(ok, true);
  });

  it("refuses a body signed with another secret", async () => {
    const ok = await verifySvixSignature({
      secret: SECRET, id: "msg_1", timestamp: TS,
      signature: sign("msg_1", TS, BODY, Buffer.from("someone-else")), body: BODY, nowMs: NOW_MS,
    });
    assert.strictEqual(ok, false);
  });

  it("refuses a body altered after signing", async () => {
    const ok = await verifySvixSignature({
      secret: SECRET, id: "msg_1", timestamp: TS,
      signature: sign("msg_1", TS, BODY), body: BODY + " ", nowMs: NOW_MS,
    });
    assert.strictEqual(ok, false);
  });

  it("refuses a validly signed request replayed outside the five-minute window", async () => {
    const stale = String(NOW_MS / 1000 - 301);
    const ok = await verifySvixSignature({
      secret: SECRET, id: "msg_1", timestamp: stale,
      signature: sign("msg_1", stale, BODY), body: BODY, nowMs: NOW_MS,
    });
    assert.strictEqual(ok, false);
  });

  it("refuses when any signing header is missing", async () => {
    const ok = await verifySvixSignature({
      secret: SECRET, id: null, timestamp: TS, signature: sign("msg_1", TS, BODY), body: BODY, nowMs: NOW_MS,
    });
    assert.strictEqual(ok, false);
  });
});

describe("namespaceCandidates", () => {
  const DOMAIN = "inbound.example.app";

  it("names the namespace by the local part at the receiving domain", () => {
    assert.deepStrictEqual(
      namespaceCandidates([`claude-comms@${DOMAIN}`], DOMAIN),
      ["claude-comms"]
    );
  });

  it("ignores addresses at other domains, so a forwarded mail's original recipient never routes", () => {
    assert.deepStrictEqual(
      namespaceCandidates(["alex@work.example", `WebTrack@${DOMAIN.toUpperCase()}`], DOMAIN),
      ["webtrack"]
    );
  });

  it("reads an address wrapped in a display name", () => {
    assert.deepStrictEqual(
      namespaceCandidates([`Ops Desk <webtrack@${DOMAIN}>`], DOMAIN),
      ["webtrack"]
    );
  });

  it("drops a plus-suffix so sub-addressing still lands in the namespace", () => {
    assert.deepStrictEqual(
      namespaceCandidates([`webtrack+vendor@${DOMAIN}`], DOMAIN),
      ["webtrack"]
    );
  });

  it("yields nothing when no address is at the receiving domain", () => {
    assert.deepStrictEqual(namespaceCandidates(["a@b.c"], DOMAIN), []);
  });
});

describe("buildEmailPayload", () => {
  const event = {
    email_id: "e-1",
    from: "customer@example.com",
    to: ["claude-comms@inbound.example.app"],
    subject: "Feed is down",
    message_id: "<m1@example.com>",
    attachments: [{ id: "a-1", filename: "log.txt", content_type: "text/plain" }],
  };

  it("keeps the envelope, the text body and attachment metadata", () => {
    const p = buildEmailPayload(event, { text: "nothing since 9am", html: "<p>nothing since 9am</p>" });
    assert.strictEqual(p.emailId, "e-1");
    assert.strictEqual(p.from, "customer@example.com");
    assert.strictEqual(p.subject, "Feed is down");
    assert.strictEqual(p.text, "nothing since 9am");
    assert.deepStrictEqual(p.attachments, [{ id: "a-1", filename: "log.txt", contentType: "text/plain" }]);
  });

  it("keeps html only when the mail has no text part", () => {
    assert.strictEqual(buildEmailPayload(event, { text: "t", html: "<p>t</p>" }).html, undefined);
    assert.strictEqual(buildEmailPayload(event, { text: "", html: "<p>h</p>" }).html, "<p>h</p>");
  });

  it("cuts an oversized body and says so, so one mail cannot overflow the log line", () => {
    const p = buildEmailPayload(event, { text: "x".repeat(EMAIL_BODY_MAX_CHARS + 10) });
    assert.strictEqual(p.text?.length, EMAIL_BODY_MAX_CHARS);
    assert.strictEqual(p.truncated, true);
  });

  it("carries the receiving server's authentication verdict", () => {
    const p = buildEmailPayload(event, { text: "t", authentication: { spf: "pass", dkim: "gray", dmarc: "fail" } });
    assert.deepStrictEqual(p.authentication, { spf: "pass", dkim: "gray", dmarc: "fail" });
  });

  it("never keeps the signed raw-download link", () => {
    const p = buildEmailPayload(event, { text: "t", raw: { download_url: "https://signed", expires_at: "x" } } as any);
    assert.ok(!JSON.stringify(p).includes("https://signed"));
  });
});

describe("generic door", () => {
  it("reads namespace and source from the path", () => {
    assert.deepStrictEqual(parseSignalPath("/signals/in/claude-comms/kanban"), {
      namespace: "claude-comms",
      source: "kanban",
    });
  });

  it("refuses any other path shape", () => {
    assert.strictEqual(parseSignalPath("/signals/in/claude-comms"), null);
    assert.strictEqual(parseSignalPath("/signals/in/claude-comms/kanban/extra"), null);
    assert.strictEqual(parseSignalPath("/signals/in//kanban"), null);
    assert.strictEqual(parseSignalPath("/signals/resend"), null);
  });

  it("admits only the secret whose hash was registered", async () => {
    const stored = await sha256Hex("sig_right");
    assert.strictEqual(await secretMatches("sig_right", stored), true);
    assert.strictEqual(await secretMatches("sig_wrong", stored), false);
    assert.strictEqual(await secretMatches(null, stored), false);
  });

  it("keeps the engine's own email source out of a namespace's hands", () => {
    assert.ok(sourceNameRefusal("email"));
  });

  it("accepts a plain source name and refuses one that could not sit in a URL path", () => {
    assert.strictEqual(sourceNameRefusal("kanban"), null);
    assert.strictEqual(sourceNameRefusal("prod-errors.v2"), null);
    assert.ok(sourceNameRefusal("Kanban Board"));
    assert.ok(sourceNameRefusal("a/b"));
    assert.ok(sourceNameRefusal(""));
  });
});
