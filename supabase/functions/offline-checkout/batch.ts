import type { OfflineSyncItem } from "./contracts.ts";

type Transition = {
  status: "synced" | "idempotent" | "needs_review";
  reason?: string;
  refresh_state: boolean;
};

const reasons = new Set([
  "item_unavailable",
  "item_identity_changed",
  "access_changed",
  "access_or_pack_changed",
  "server_state_changed",
]);

const invalid = () => new Error("Invalid offline batch result.");

// An incomplete response is never permission to retry. Only resume after a
// deliberate pause for Deno to describe the last item's current visible state.
export function readOfflineBatch(
  value: unknown,
  items: OfflineSyncItem[],
): Transition[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  const { results, remaining } = value as Record<string, unknown>;
  if (!Array.isArray(results) || results.length < 1 || results.length > items.length ||
    remaining !== items.length - results.length) throw invalid();

  return results.map((row, i) => {
    if (!row || typeof row !== "object" || Array.isArray(row) ||
      row.ordinal !== i + 1 || row.item_id !== items[i].item_id ||
      typeof row.refresh_state !== "boolean") throw invalid();
    const { status, reason, refresh_state } = row;
    if (status === "needs_review") {
      if (!reasons.has(reason) || refresh_state) throw invalid();
    } else if ((status !== "synced" && status !== "idempotent") ||
      reason !== undefined || (refresh_state && status !== "idempotent")) {
      throw invalid();
    }
    const pause = status === "needs_review" || refresh_state;
    if (pause ? i !== results.length - 1 : i === results.length - 1 && remaining !== 0) {
      throw invalid();
    }
    return { status, reason, refresh_state };
  });
}

// Yield control for state reads before touching the remainder. A rejected
// request or invalid response aborts sync without switching engines.
export async function* offlineBatches(
  items: OfflineSyncItem[],
  apply: (suffix: OfflineSyncItem[]) => Promise<unknown>,
) {
  let offset = 0;
  while (offset < items.length) {
    const suffix = items.slice(offset);
    const rows = readOfflineBatch(await apply(suffix), suffix);
    for (const result of rows) yield { item: items[offset++], result };
  }
}
