import { MAX_ACTIVITY_LOGS, UUID_RE } from "./securityAuditIngress.ts";
import { emitAuditEvents, emitEnumerationTripwire, emitIncidentIoSecurityPage } from "./observability.ts";
import { resolveCorsHeaders } from "./cors.ts";

// The Worker forwards the original browser origin on signed read audits.
// Keep any additional origins local to this endpoint.
export const resolveSecurityAuditCors = (
  request: Request,
  baseHeaders: Record<string, string>,
) => resolveCorsHeaders(request, baseHeaders, [
  Deno.env.get("ITX_ALLOWED_ORIGINS"),
  Deno.env.get("ITX_SECURITY_AUDIT_EXTRA_ORIGINS"),
].join(","));

export type SecurityAuditEntry = {
  actor_id: string;
  workspace_id: string;
  action: string;
  target_type: string;
  target_resource_id: string;
  route: string;
  method: string;
  request_id: string;
};

export type SecurityAuditWriteOptions = {
  request?: Request;
  httpStatus?: number;
};

type ActivityRow = { id: string; item_id: string; workspace_id: string };

// An archived item can be hidden by items RLS while its history is readable.
// Require the exact signed log rows under caller RLS, never a sibling log.
export const verifyArchivedActivity = async (
  action: string,
  returnedIds: readonly string[],
  actorWorkspaceId: string,
  targets: readonly { id: string; workspace_id: string; deleted_at: string | null }[],
  evidence: unknown,
  readVisibleLogs: (ids: string[]) => Promise<readonly ActivityRow[]>,
) => {
  const verified = new Set<string>();
  if (action !== "read_item_activity" || !evidence || typeof evidence !== "object" ||
    Array.isArray(evidence)) return verified;
  const returned = new Set(returnedIds);
  const groups = new Map<string, string[]>();
  const logIds = new Set<string>();
  for (const target of targets) {
    if (typeof target.id !== "string" || typeof target.workspace_id !== "string" ||
      target.workspace_id.toLowerCase() !== actorWorkspaceId ||
      typeof target.deleted_at !== "string" || !Number.isFinite(Date.parse(target.deleted_at))) continue;
    const item = target.id.toLowerCase();
    if (!returned.has(item)) continue;
    const group = (evidence as Record<string, unknown>)[item];
    if (!group || typeof group !== "object" ||
      !("workspace_id" in group) || group.workspace_id !== actorWorkspaceId ||
      !("log_ids" in group) || !Array.isArray(group.log_ids) || !group.log_ids.length ||
      !group.log_ids.every((id) => typeof id === "string" && UUID_RE.test(id))) continue;
    for (const id of group.log_ids) {
      if (logIds.has(id) || logIds.size >= MAX_ACTIVITY_LOGS) return verified;
      logIds.add(id);
    }
    groups.set(item, group.log_ids);
  }

  // Primary-key lookups cannot be crowded out by unrelated rows. Bound URL
  // length and issue at most ten queries, all sharing the caller's deadline.
  const ids = [...logIds];
  const reads = [];
  for (let i = 0; i < ids.length; i += 100) reads.push(readVisibleLogs(ids.slice(i, i + 100)));
  const visible = new Map<string, string>();
  for (const row of (await Promise.all(reads)).flat()) {
    if (row.workspace_id === actorWorkspaceId) visible.set(row.id, row.item_id);
  }
  for (const [item, logs] of groups) {
    if (logs.every((id) => visible.get(id) === item)) verified.add(item);
  }
  return verified;
};

export const classifySecurityAuditTargets = (
  itemIds: string[],
  returnedItemIds: string[],
  visibleIds: Set<string>,
  actorWorkspaceId: string,
  targetWorkspaceById: Map<string, string>,
) => {
  const itemIdSet = new Set(itemIds);
  const returnedIds = new Set(returnedItemIds.filter((id) => itemIdSet.has(id)));
  const visibleTargetIds = itemIds.filter((id) => visibleIds.has(id));
  const deniedTargetIds = itemIds.filter((id) => !visibleIds.has(id));
  const confirmedUnauthorizedTargetIds = [...returnedIds].filter((id) =>
    !visibleIds.has(id) &&
    targetWorkspaceById.has(id) &&
    targetWorkspaceById.get(id) !== actorWorkspaceId
  );
  return {
    visibleTargetIds,
    deniedTargetIds,
    confirmedUnauthorizedTargetIds,
  };
};

type AuditClient = {
  rpc?: (name: string, args?: Record<string, unknown>) => PromiseLike<{
    data?: unknown;
    error: { code?: string } | null;
  }>;
  from: (table: string) => {
    insert: (rows: SecurityAuditEntry[]) => PromiseLike<{
      error: { code?: string } | null;
    }>;
  };
};

/**
 * Store immutable, server-authored audit rows and emit a privacy-preserving
 * PostHog signal. PostHog receives keyed hashes; the database row keeps the
 * actor, workspace, and resource UUIDs needed for an investigation.
 */
export const writeSecurityAuditEntries = async (
  rawClient: unknown,
  entries: SecurityAuditEntry[],
  options: SecurityAuditWriteOptions = {},
) => {
  if (!entries.length) return true;
  const client = rawClient as AuditClient;
  let succeeded = true;
  for (let offset = 0; offset < entries.length; offset += 250) {
    const batch = entries.slice(offset, offset + 250);
    let error: { code?: string } | null = null;
    let tripwireCount = 0;
    try {
      if (client.rpc) {
        const result = await client.rpc("append_security_audit_entries", {
          p_entries: batch,
        });
        error = result.error;
        const firstResult = Array.isArray(result.data)
          ? result.data[0]
          : result.data;
        if (
          firstResult && typeof firstResult === "object" &&
          (firstResult as Record<string, unknown>).enumeration_tripwire === true &&
          typeof (firstResult as Record<string, unknown>).distinct_target_count === "number"
        ) {
          tripwireCount = (firstResult as Record<string, unknown>).distinct_target_count as number;
        }
      } else {
        const result = await client.from("security_audit_logs").insert(batch);
        error = result.error;
      }
    } catch (cause) {
      const code = cause && typeof cause === "object" && "code" in cause &&
          typeof cause.code === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(cause.code)
        ? cause.code
        : "audit_insert_failed";
      error = { code };
    }
    if (error) {
      succeeded = false;
      const code = typeof error.code === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(error.code)
        ? error.code
        : "audit_insert_failed";
      console.error(JSON.stringify({
        event: "security_audit.write_failed",
        level: "error",
        error_code: code,
        request_id: batch[0]?.request_id,
        service: "itemtraxx-supabase-functions",
      }));
      continue;
    }
    emitAuditEvents(batch.map((entry) => ({
        actorId: entry.actor_id,
        workspaceId: entry.workspace_id,
        targetResourceId: entry.target_resource_id,
        targetType: entry.target_type,
        action: entry.action,
        requestId: entry.request_id,
        route: entry.route,
        method: entry.method,
      })));
    if (tripwireCount > 15 && batch[0]) {
      emitEnumerationTripwire({
        actorId: batch[0].actor_id,
        workspaceId: batch[0].workspace_id,
        requestId: batch[0].request_id,
        route: batch[0].route,
        distinctTargetCount: tripwireCount,
        request: options.request,
        httpStatus: options.httpStatus,
      });
    }
  }
  return succeeded;
};

// Page independently of storage. Even a failed first RPC must not suppress
// confirmed foreign evidence. Persist those targets first in the same batch.
export const recordItemReadAudit = (
  client: unknown,
  base: Omit<SecurityAuditEntry, "action" | "target_resource_id">,
  action: string,
  targets: ReturnType<typeof classifySecurityAuditTargets>,
  options: SecurityAuditWriteOptions,
) => {
  const { visibleTargetIds, deniedTargetIds, confirmedUnauthorizedTargetIds } = targets;
  const confirmed = new Set(confirmedUnauthorizedTargetIds);
  if (deniedTargetIds.length) {
    emitIncidentIoSecurityPage({
      attackType: "rls_tenant_breach",
      actorId: base.actor_id,
      requestId: base.request_id,
      route: base.route,
      ...options,
      evidence: confirmed.size ? "cross_workspace_resource_returned" : "cross_workspace_target_requested",
      ...(confirmed.size ? { confirmedBy: "cross_workspace_item_in_upstream_response" as const } : {}),
    });
  }
  const rows = (ids: string[], action: string) =>
    ids.map((id) => ({ ...base, action, target_resource_id: id }));
  return writeSecurityAuditEntries(client, [
    ...rows(confirmedUnauthorizedTargetIds, "confirmed_unauthorized_read"),
    ...rows(deniedTargetIds.filter((id) => !confirmed.has(id)), "denied_read_target"),
    ...rows(visibleTargetIds, action),
  ], options);
};
