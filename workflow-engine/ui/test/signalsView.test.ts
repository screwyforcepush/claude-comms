/**
 * Tests for the signals log table's read-side decisions.
 *
 * Run with: npx tsx --test workflow-engine/ui/test/signalsView.test.ts
 */

import { describe, it } from "node:test";
import assert from "node:assert";
// @ts-ignore buildless UI module
import { needsPersonLabel, signalState } from "../js/components/signals/signalsView.js";

describe("signal state", () => {
  it("the latest step in a signal's life is the state shown", () => {
    const yes = { triage: "noted", needsPerson: true };
    assert.strictEqual(signalState({ ...yes, escalation: "waiting" }).key, "waiting");
    assert.strictEqual(signalState({ ...yes, claimedBy: "t1" }).key, "claimed");
    assert.strictEqual(signalState({ ...yes, claimedBy: "t1", closedAt: 5 }).key, "closed");
  });

  it("a row the Steward claimed is in a thread whatever triage said of it", () => {
    assert.strictEqual(signalState({ triage: "noted", needsPerson: false, claimedBy: "t1" }).key, "claimed");
  });

  it("a skipped row says triage was off, and a row from before triage is only logged", () => {
    assert.strictEqual(signalState({ triage: "skipped" }).key, "skipped");
    assert.strictEqual(signalState({}).key, "logged");
  });

  it("triage's answer is blank until it has answered", () => {
    assert.strictEqual(needsPersonLabel({ triage: "skipped" }), "—");
    assert.strictEqual(needsPersonLabel({ needsPerson: false }), "No");
    assert.strictEqual(needsPersonLabel({ needsPerson: true }), "Yes");
  });
});
