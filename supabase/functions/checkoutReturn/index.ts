import { onlineCheckoutBatchEnabled } from "../_shared/checkoutBatch.ts";
import { serve } from "../_shared/serve.ts";
import { getExternalAuthUser } from "../_shared/externalAuth.ts";
import { createClient } from "npm:@supabase/supabase-js@2.121.0";
import { isKillSwitchWriteBlocked } from "../_shared/killSwitch.ts";
import { resolveCorsHeaders } from "../_shared/cors.ts";
import {
  BARCODE_PATTERN,
  optionalText,
  requireEnum,
  requireText,
  requireTextArray,
  ValidationError,
} from "../_shared/validation.ts";
import { validateAccountDeviceSession } from "../_shared/accountSessions.ts";
import { readJsonBody } from "../_shared/requestBody.ts";
import { requireTrustedEdgeIngress } from "../_shared/trustedIngress.ts";
import { logError, withRequestSpan } from "../_shared/observability.ts";
import { sha256Hex } from "../_shared/sha256.ts";
import { hashBorrowerId } from "../_shared/encryptedBorrower.ts";
import { borrowerEncryptionEnabled } from "../_shared/borrowerEncryptionMode.ts";
import { readCheckoutBatch } from "./batch.ts";
import { buildQuickReturnAuditRecord } from "./adminAudit.ts";

const baseCorsHeaders = {
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-request-id, traceparent, tracestate",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  Vary: "Origin",
};

type RateLimitResult = {
  allowed: boolean;
  retry_after_seconds: number | null;
};

const CHECKOUT_ACTIONS = new Set(
  ["checkout", "return", "auto", "admin_return", "quick_return"] as const,
);

serve((req) => withRequestSpan(req, "POST /functions/checkoutReturn", async (span, requestId) => {
  const { hasOrigin, originAllowed, headers } = resolveCorsHeaders(req, baseCorsHeaders);

  const jsonResponse = (status: number, body: Record<string, unknown>) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...headers, "Content-Type": "application/json" },
    });

  const internalQueryFailure = (operation: string, error: unknown) => {
    logError(
      "checkoutReturn database operation failed",
      requestId,
      error,
      { operation },
      span.context,
    );
    return jsonResponse(500, { error: "Request failed" });
  };

  if (req.method === "OPTIONS") {
    if (!originAllowed) {
      return new Response("Origin not allowed", { status: 403, headers });
    }
    return new Response(null, { headers });
  }

  if (hasOrigin && !originAllowed) {
    return jsonResponse(403, { error: "Origin not allowed" });
  }

  const ingressError = await requireTrustedEdgeIngress(req, "checkoutReturn", jsonResponse);
  if (ingressError) return ingressError;

  if (isKillSwitchWriteBlocked(req)) {
    return jsonResponse(503, {
      error: "Unfortunately ItemTraxx is currently unavailable.",
    });
  }

  try {
    const authHeader = req.headers.get("authorization");
    if (!authHeader) {
      return jsonResponse(401, { error: "Unauthorized" });
    }
    const authToken = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!authToken) {
      return jsonResponse(401, { error: "Unauthorized" });
    }

    const supabaseUrl = Deno.env.get("ITX_SUPABASE_URL") ?? Deno.env.get("SUPABASE_URL");
    const publishableKey = Deno.env.get("ITX_PUBLISHABLE_KEY") ?? Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("ITX_SECRET_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!supabaseUrl || !publishableKey || !serviceKey) {
      return jsonResponse(500, { error: "Server misconfiguration" });
    }

    const userClient = createClient(supabaseUrl, publishableKey, {
      global: { headers: { Authorization: authHeader, traceparent: span.traceparent() } },
      auth: { persistSession: false },
    });

    const {
      data: { user },
      error: authError,
    } = await getExternalAuthUser(userClient, req.headers.get("Authorization") ?? "");

    if (authError || !user) {
      return jsonResponse(401, { error: "Unauthorized" });
    }

    const { data: callerProfile, error: profileError } = await userClient
      .from("profiles")
      .select("workspace_id, role, is_active")
      .eq("id", user.id)
      .maybeSingle();

    if (profileError) {
      return internalQueryFailure("load_caller_profile", profileError);
    }

    const callerRole = callerProfile?.role;
    if (
      !callerProfile?.workspace_id ||
      callerProfile.is_active === false ||
      !callerRole ||
      !["tenant_account", "workspace_admin", "individual_account"].includes(callerRole)
    ) {
      return jsonResponse(403, { error: "Access denied" });
    }

    const adminClient = createClient(supabaseUrl, serviceKey, {
      global: { headers: { traceparent: span.traceparent() } },
      auth: { persistSession: false },
    });

    const { data: workspaceStatusRow, error: workspaceStatusError } = await adminClient
      .from("workspaces")
      .select("status")
      .eq("id", callerProfile.workspace_id)
      .maybeSingle();

    if (workspaceStatusError) {
      return internalQueryFailure("load_workspace_status", workspaceStatusError);
    }
    if (!workspaceStatusRow) {
      return internalQueryFailure(
        "load_workspace_status_missing_row",
        new Error("Workspace record missing for authenticated profile"),
      );
    }

    if (workspaceStatusRow?.status && workspaceStatusRow.status !== "active") {
      return jsonResponse(403, { error: "Workspace disabled" });
    }

    const { data: rateLimit, error: rateLimitError } = await userClient.rpc(
      "consume_rate_limit",
      {
        p_scope: "workspace",
        p_limit: 10,
        p_window_seconds: 60,
      },
    );

    if (rateLimitError) {
      return internalQueryFailure("consume_rate_limit", rateLimitError);
    }

    const rateLimitResult = Array.isArray(rateLimit)
      ? ((rateLimit[0] as RateLimitResult | undefined) ?? null)
      : ((rateLimit as RateLimitResult | null) ?? null);
    if (!rateLimitResult) {
      return internalQueryFailure(
        "consume_rate_limit_missing_result",
        new Error("Rate limit check returned no result"),
      );
    }
    if (!rateLimitResult.allowed) {
      return jsonResponse(429, {
        error: "Rate limit exceeded, please try again in a minute.",
        retry_after_seconds: rateLimitResult.retry_after_seconds ?? 60,
      });
    }

    const { borrower_id, item_barcodes, action_type, device_id, operation_id } =
      await readJsonBody(req);
    const actionType = requireEnum(action_type, CHECKOUT_ACTIONS);
    const itemBarcodes = requireTextArray(item_barcodes, {
      minItems: 1,
      maxItems: 100,
      maxLen: 64,
      pattern: BARCODE_PATTERN,
    });
    const requestIdFallback = optionalText(req.headers.get("x-request-id"), {
      maxLen: 128,
    });
    const operationId = optionalText(operation_id, { maxLen: 128 }) ||
      requestIdFallback ||
      crypto.randomUUID();

    const isAdminReturn = actionType === "admin_return";
    const isQuickReturn = actionType === "quick_return";
    if (
      (isAdminReturn || isQuickReturn) &&
      callerRole !== "workspace_admin" && callerRole !== "individual_account"
    ) {
      return jsonResponse(403, { error: "Access denied" });
    }

    {
      const deviceId = optionalText(device_id, { maxLen: 128 });
      if (!deviceId) {
        return jsonResponse(400, { error: "Device session is required." });
      }

      const activeAdminSession = await validateAccountDeviceSession(
        adminClient,
        {
          workspaceId: callerProfile.workspace_id,
          profileId: user.id,
          deviceId,
          authToken,
        },
      );
      if (activeAdminSession.relationMissing) {
        return jsonResponse(503, {
          error: "Session controls unavailable. Run latest SQL setup.",
        });
      }
      if (!activeAdminSession.valid) {
        return jsonResponse(401, { error: "Session revoked" });
      }
    }

    let borrower: { id: string; workspace_id: string; access_mode: string } | null = null;

    if (!isAdminReturn && !isQuickReturn) {
      const encryptedMode = await borrowerEncryptionEnabled(adminClient, callerProfile.workspace_id, Deno.env.get("ITX_ENCRYPTED_BORROWERS_LOCAL") === "true");
      const borrowerId = requireText(borrower_id, encryptedMode ? { maxLen: 32 } : { maxLen: 32, transform: "uppercase" });
      const lookupValue = encryptedMode
        ? await hashBorrowerId(callerProfile.workspace_id, borrowerId, Deno.env.get("ITX_SGW_INTERNAL_SECRET") ?? "")
        : borrowerId;
      const { data: borrowerData, error: borrowerError } = await adminClient
        .from("borrowers")
        .select("id, workspace_id, access_mode")
        .eq(encryptedMode ? "borrower_id_hash" : "borrower_id", lookupValue)
        .eq("workspace_id", callerProfile.workspace_id)
        .is("deleted_at", null)
        .maybeSingle();

      if (borrowerError) {
        return internalQueryFailure("load_borrower", borrowerError);
      }
      if (!borrowerData?.id || !borrowerData.workspace_id) {
        return jsonResponse(404, { error: "Borrower not found." });
      }

      if (encryptedMode && callerRole === "individual_account" && borrowerData.access_mode !== "all") {
        return jsonResponse(404, { error: "Borrower not found." });
      }

      if (callerRole === "tenant_account" && borrowerData.access_mode === "restricted") {
        const { data: grant, error: grantError } = await adminClient
          .from("borrower_access_grants")
          .select("borrower_id")
          .eq("borrower_id", borrowerData.id)
          .eq("profile_id", user.id)
          .maybeSingle();
        if (grantError) {
          return internalQueryFailure("load_borrower_access_grant", grantError);
        }
        // Matches checkout-borrower-lookup: a missing grant returns the same 404 as an
        // unknown borrower so a restricted borrower's existence is not revealed.
        if (!grant) return jsonResponse(404, { error: "Borrower not found." });
      }
      borrower = borrowerData;
    }

    let processed = 0;
    let auditCount = 0;
    const skippedBarcodes: string[] = [];

    if (onlineCheckoutBatchEnabled(
        callerProfile.workspace_id,
        Deno.env.get("ITX_CHECKOUT_BATCH_ENABLED"),
        Deno.env.get("ITX_CHECKOUT_BATCH_WORKSPACES"),
      )) {
      const { data, error } = await adminClient.rpc("apply_checkout_return_batch_v1", {
        p_workspace_id: callerProfile.workspace_id,
        p_profile_id: user.id,
        p_operation_id: operationId,
        p_action_type: actionType,
        p_borrower_id: borrower?.id ?? null,
        p_barcodes: itemBarcodes,
      });
      const summary = error ? null : readCheckoutBatch(data, itemBarcodes);
      if (!summary) {
        // Never switch engines here. The batch may have committed a prefix.
        logError("checkoutReturn batch transition failed", requestId,
          error ?? new Error("Invalid or failed batch result"), { action_type: actionType }, span.context);
        return jsonResponse(500, { error: "Checkout/return operation failed" });
      }
      processed = summary.processed;
      auditCount = summary.auditCount;
      skippedBarcodes.push(...summary.skippedBarcodes);
    } else {
      for (const barcode of itemBarcodes) {
        const { data: item, error: itemError } = await adminClient
          .from("items")
          .select("id, workspace_id, checked_out_by, status, access_mode")
          .eq("barcode", barcode)
          .eq("workspace_id", callerProfile.workspace_id)
          .is("deleted_at", null)
          .maybeSingle();

        if (itemError) {
          return internalQueryFailure("load_item", itemError);
        }

        if (!item) {
          skippedBarcodes.push(barcode);
          continue;
        }

        if (callerRole === "tenant_account" && item.access_mode === "restricted") {
          const { data: grant, error: grantError } = await adminClient
            .from("item_access_grants")
            .select("item_id")
            .eq("item_id", item.id)
            .eq("profile_id", user.id)
            .maybeSingle();
          if (grantError) {
            return internalQueryFailure("load_item_access_grant", grantError);
          }
          if (!grant) { skippedBarcodes.push(barcode); continue; }
        }

        const { data: transition, error: transitionError } = await adminClient.rpc(
          "apply_checkout_return_item",
          {
            p_workspace_id: callerProfile.workspace_id,
            p_profile_id: user.id,
            p_item_id: item.id,
            p_operation_id: operationId,
            p_action_type: actionType,
            p_borrower_id: borrower?.id ?? null,
          },
        );

        if (transitionError) {
          logError("checkoutReturn atomic transition failed", requestId, transitionError, {
            action_type: actionType,
          }, span.context);
          return jsonResponse(500, { error: "Checkout/return operation failed" });
        }

        const transitionStatus = transition && typeof transition === "object"
          ? (transition as { status?: unknown }).status
          : null;
        if (transitionStatus === "processed" || transitionStatus === "idempotent") {
          processed += 1;
          // Offline Quick Return commits its own audit with the item. A retry
          // of this same online action can still repair a failed audit insert.
          if ((transition as { retry_audit?: boolean }).retry_audit !== false) auditCount += 1;
        } else {
          skippedBarcodes.push(barcode);
        }
      }
    }

    if (
      (actionType === "admin_return" || actionType === "quick_return") &&
      auditCount > 0
    ) {
      const operationFingerprint = await sha256Hex(JSON.stringify({
        operationId,
        actionType,
        itemBarcodes: [...itemBarcodes].sort(),
      }));
      const { error: auditError } = await adminClient
        .from("admin_audit_logs")
        .insert(
          buildQuickReturnAuditRecord({
            workspaceId: callerProfile.workspace_id,
            actorId: user.id,
            operationId,
            operationFingerprint,
            actionType,
            processedCount: auditCount,
          }),
        );
      if (auditError && auditError.code !== "23505") {
        return internalQueryFailure("write_quick_return_audit", auditError);
      }
    }

    return jsonResponse(200, {
      success: true,
      processed,
      skipped_barcodes: skippedBarcodes,
    });
  } catch (error) {
    if (error instanceof ValidationError) {
      return jsonResponse(error.status, { error: error.message });
    }
    logError("checkoutReturn function error", requestId, error, {}, span.context);
    return jsonResponse(500, { error: "Request failed" });
  }
}));
