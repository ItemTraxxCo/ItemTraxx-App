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

// Only online checkout supports a fleet-wide rollout. Offline replay must
// continue to use an explicit list, even when online batching is global.
export function onlineCheckoutBatchEnabled(
  workspaceId: string,
  enabled: string | undefined,
  cohort: string | undefined,
): boolean {
  if (cohort === "all") return enabled === "true" && UUID_PATTERN.test(workspaceId);
  return checkoutBatchEnabled(workspaceId, enabled, cohort);
}
