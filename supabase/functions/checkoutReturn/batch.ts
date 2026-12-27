// A batch can already have committed by the time we decode its response.
// Reject incomplete, reordered or failed results before building any receipt or audit.
export function readCheckoutBatch(value: unknown, barcodes: readonly string[]) {
  if (
    !Array.isArray(value) || value.length !== barcodes.length || !value.length
  ) return null;
  let processed = 0;
  let auditCount = 0;
  const skippedBarcodes: string[] = [];
  for (const [index, row] of value.entries()) {
    if (
      !row || row.ordinal !== index + 1 ||
      typeof row.retry_audit !== "boolean" ||
      (!row.retry_audit && row.status !== "idempotent")
    ) return null;

    switch (row.status) {
      case "processed":
      case "idempotent":
        processed++;
        if (row.retry_audit) auditCount++;
        break;
      case "skipped":
        skippedBarcodes.push(barcodes[index]);
        break;
      default:
        // Includes an item error and any unattempted suffix.
        return null;
    }
  }
  return { processed, auditCount, skippedBarcodes };
}
