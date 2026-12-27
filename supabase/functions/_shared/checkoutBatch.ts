import { UUID_PATTERN } from "./validation.ts";

// Only the authenticated profile supplies workspaceId. An invalid entry
// disables the entire cohort, including otherwise valid entries.
export function checkoutBatchEnabled(
  workspaceId: string,
  enabled: string | undefined,
  cohort: string | undefined,
): boolean {
  if (enabled !== "true" || !cohort || !UUID_PATTERN.test(workspaceId)) return false;
  const ids = cohort.split(",").map((id) => id.trim().toLowerCase());
  return ids.every((id) => UUID_PATTERN.test(id)) && ids.includes(workspaceId.toLowerCase());
}
