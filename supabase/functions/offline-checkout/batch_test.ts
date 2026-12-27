import { offlineBatches, readOfflineBatch } from "./batch.ts";
import type { OfflineSyncItem } from "./contracts.ts";

const items: OfflineSyncItem[] = ["a", "b"].map(item_id => ({
  item_id, barcode: item_id, intent: "checkout", borrower_id: "borrower",
  expected_checked_out_by: null, expected_status: "available",
}));
const first = { item_id: "a", ordinal: 1, status: "synced", refresh_state: false };
const second = { ...first, item_id: "b", ordinal: 2, status: "idempotent" };
const conflict = { ...first, status: "needs_review", reason: "server_state_changed" };

Deno.test("clean offline result preserves input order and drops raw state", () => {
  const rows = readOfflineBatch({
    results: [{ ...first, server_state: { checked_out_by: "hidden" } }, second],
    remaining: 0,
  }, items);
  if (rows[0].status !== "synced" || rows[1].status !== "idempotent" || "server_state" in rows[0]) {
    throw new Error("Unexpected batch result");
  }
});

Deno.test("reject ambiguous, reordered, failed or incomplete offline results", () => {
  for (const value of [
    null, [], {}, { results: [], remaining: 2 },
    { results: [first], remaining: 1 }, { results: [conflict], remaining: 0 },
    { results: [first, second] }, { results: [second, first], remaining: 0 },
    ...[
      conflict, { ...first, ordinal: 2 }, { ...first, item_id: "b" },
      { ...first, status: "failed" }, { ...first, status: "unattempted" },
      { ...first, reason: "item_unavailable" }, { ...first, refresh_state: true },
      { ...first, refresh_state: "false" }, { ...first, status: "idempotent", refresh_state: true },
    ].map(row => ({ results: [row, second], remaining: 0 })),
    ...[{ ...conflict, reason: "unknown" }, { ...conflict, reason: null },
      { ...conflict, refresh_state: true }].map(row => ({ results: [row], remaining: 1 })),
  ]) {
    try {
      readOfflineBatch(value, items);
    } catch {
      continue;
    }
    throw new Error("Accepted invalid offline reply");
  }
});

Deno.test("review and refresh pause before the next transition", async () => {
  for (const pause of [conflict, { ...first, status: "idempotent", refresh_state: true }]) {
    const events: string[] = [];
    const transitions = offlineBatches(items, async suffix => {
      events.push("apply " + suffix.map(i => i.item_id).join(""));
      return suffix.length === 2
        ? { results: [pause], remaining: 1 }
        : { results: [{ ...second, ordinal: 1 }], remaining: 0 };
    });
    for await (const { item } of transitions) events.push("read " + item.item_id);
    if (events.join(",") !== "apply ab,read a,apply b,read b") throw new Error("Wrong replay order");
  }
});

Deno.test("a malformed suffix acknowledgement never retries", async () => {
  let calls = 0;
  try {
    for await (const _ of offlineBatches(items, async () => {
      calls++;
      return { results: [first], remaining: 1 };
    })) throw new Error("Unexpected transition");
  } catch (error) {
    if (calls === 1 && error instanceof Error && error.message === "Invalid offline batch result.") return;
  }
  throw new Error("Ambiguous acknowledgement");
});
