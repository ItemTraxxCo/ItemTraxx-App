import { readCheckoutBatch } from "./batch.ts";

const first = { ordinal: 1, status: "processed", retry_audit: true };
const second = { ordinal: 2, status: "idempotent", retry_audit: false };

Deno.test("checkout batch preserves skipped order, repeats and offline audit ownership", () => {
  const result = readCheckoutBatch([
    first,
    second,
    { ordinal: 3, status: "skipped", retry_audit: true },
    { ordinal: 4, status: "idempotent", retry_audit: true },
    { ordinal: 5, status: "skipped", retry_audit: true },
    { ordinal: 6, status: "skipped", retry_audit: true },
  ], ["A", "B", "D", "A", "C", "D"]);
  if (
    result?.processed !== 3 || result.auditCount !== 2 ||
    result.skippedBarcodes.join() !== "D,C,D"
  ) {
    throw new Error("Incorrect batch counts or order");
  }
});

Deno.test("checkout batch rejects incomplete, malformed, reordered and failed results", () => {
  for (
    const value of [
      null,
      {},
      [],
      [first],
      [first, second, second],
      [second, first],
      [first, first],
      [first, null],
      [first, { ...second, ordinal: "2" }],
      [first, { ...second, retry_audit: undefined }],
      [first, { ...second, retry_audit: 1 }],
      [{ ...first, retry_audit: false }, second],
      ...["unknown", "failed", "unattempted"].map((
        status,
      ) => [first, { ...second, status, retry_audit: true }]),
    ]
  ) {
    if (readCheckoutBatch(value, ["A", "B"]) !== null) {
      throw new Error("Accepted invalid result");
    }
  }
});
