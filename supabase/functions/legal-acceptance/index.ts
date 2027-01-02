import { getSupabasePublishableKey, getSupabaseSecretKey } from "../_shared/supabaseKeys.ts";
import { serve } from "../_shared/serve.ts";
import { getExternalAuthUser } from "../_shared/externalAuth.ts";
import { createClient } from "../_shared/supabaseClient.ts";
import { resolveCorsHeaders } from "../_shared/cors.ts";
import { isAccountTokenBlockedBySessionRevocation } from "../_shared/accountSessions.ts";
import { isSuperAdminTokenBlockedBySessionRevocation } from "../_shared/superAdminSessions.ts";
import { getRequestId } from "../_shared/observability.ts";
import { readJsonBody } from "../_shared/requestBody.ts";
import { requireTrustedEdgeIngress } from "../_shared/trustedIngress.ts";
import { ValidationError } from "../_shared/validation.ts";
import { normalizeClientIp, normalizeUserAgent } from "../_shared/legalAcceptance.ts";
import { prepareLegalRecords } from "./records.ts";

const corsHeaders = {
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-request-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  Vary: "Origin",
};

const parseAuthToken = (req: Request) =>
  req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/iu)?.[1]?.trim() ?? "";

serve(async (req) => {
  const { originAllowed, headers } = resolveCorsHeaders(req, corsHeaders);
  const requestId = getRequestId(req);
  const jsonResponse = (status: number, body: Record<string, unknown>) =>
    new Response(JSON.stringify({ ok: status < 400, ...body }), {
      status,
      headers: {
        ...headers,
        "Content-Type": "application/json",
        "x-request-id": requestId,
      },
    });

  if (req.method === "OPTIONS") {
    return originAllowed
      ? new Response("ok", { headers })
      : new Response("Origin not allowed", { status: 403, headers });
  }
  if (!originAllowed) return jsonResponse(403, { error: "Origin not allowed" });
  if (req.method !== "POST") return jsonResponse(405, { error: "Method not allowed" });

  const ingressError = await requireTrustedEdgeIngress(req, "legal-acceptance", jsonResponse);
  if (ingressError) return ingressError;

  const supabaseUrl = (Deno.env.get("ITX_SUPABASE_URL") ?? Deno.env.get("SUPABASE_URL"))?.trim();
  const publishableKey = getSupabasePublishableKey();
  const serviceKey = getSupabaseSecretKey();
  if (!supabaseUrl || !publishableKey || !serviceKey) {
    return jsonResponse(500, { error: "Server misconfiguration." });
  }

  const accessToken = parseAuthToken(req);
  if (!accessToken) return jsonResponse(401, { error: "Authentication required." });

  const authClient = createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  const { data, error } = await getExternalAuthUser(authClient, accessToken);
  if (error || !data.user?.id) {
    return jsonResponse(401, { error: "Authentication required." });
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody<Record<string, unknown>>(req, 4 * 1024);
  } catch (readError) {
    if (readError instanceof ValidationError) {
      return jsonResponse(readError.status, { error: readError.message });
    }
    return jsonResponse(400, { error: "Invalid request" });
  }
  const action = body?.action;
  if (action !== "status" && action !== "accept") {
    return jsonResponse(400, { error: "Invalid request" });
  }

  try {
    const adminClient = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false },
    });
    const { data: profile, error: profileError } = await adminClient
      .from("profiles")
      .select("id, role, workspace_id, is_active, deleted_at")
      .eq("id", data.user.id)
      .maybeSingle();
    if (profileError) return jsonResponse(503, { error: "Account status unavailable." });
    if (!profile || profile.is_active !== true || profile.deleted_at) {
      return jsonResponse(403, { error: "Account access denied." });
    }

    const revocation = profile.role === "super_admin"
      ? await isSuperAdminTokenBlockedBySessionRevocation(adminClient, {
        profileId: data.user.id,
        authToken: accessToken,
      })
      : await isAccountTokenBlockedBySessionRevocation(adminClient, {
        workspaceId: profile.workspace_id ?? "",
        profileId: data.user.id,
        authToken: accessToken,
      });
    if (revocation.relationMissing) {
      return jsonResponse(503, { error: "Session controls unavailable." });
    }
    if (revocation.blocked) return jsonResponse(401, { error: "Session revoked." });

    // Reject a stale tab if the browser session changed since the prompt opened.
    if (body.expected_profile_id !== profile.id || body.expected_workspace_id !== profile.workspace_id ||
      body.expected_role !== profile.role) {
      return jsonResponse(409, { error: "Session changed. Reload the page." });
    }
    const { data: pending, error: pendingError } = await adminClient.rpc(
      "list_pending_legal_acceptances",
      { p_profile_id: data.user.id },
    );
    if (pendingError || !Array.isArray(pending)) {
      return jsonResponse(503, { error: "Legal document status unavailable." });
    }
    if (action === "status") return jsonResponse(200, { data: { pending } });

    // Only eligible, pending signers can reach the crypto worker.
    if (!pending.length) return jsonResponse(409, { error: "Please refresh your acceptance status." });
    const documents = await prepareLegalRecords(body, profile, pending).catch((error) => {
      if (error instanceof ValidationError) throw error;
      throw new ValidationError("We couldn’t securely save the signature. Try again or contact support if this continues.", 503);
    });

    // IP and user agent are taken from the trusted edge request, never from
    // the client body, so the audit record cannot be forged by the signer.
    const { data: recorded, error: recordError } = await adminClient.rpc(
      "record_legal_acceptance",
      {
        p_profile_id: data.user.id,
        p_workspace_id: profile.workspace_id,
        p_documents: documents,
        p_ip_address: normalizeClientIp(req.headers.get("cf-connecting-ip")),
        p_user_agent: normalizeUserAgent(req.headers.get("user-agent")),
      },
    );
    if (recordError) {
      // 22023 = unknown/retired version or hash mismatch; 42501 = not applicable.
      const code = (recordError as { code?: string }).code;
      if (code === "22023") return jsonResponse(409, { error: "Document version is not current." });
      if (code === "42501") return jsonResponse(409, { error: "Please refresh your acceptance status." });
      return jsonResponse(503, { error: "Unable to record acceptance." });
    }
    return jsonResponse(200, { data: recorded });
  } catch (error) {
    if (error instanceof ValidationError) return jsonResponse(error.status, { error: error.message });
    return jsonResponse(500, { error: "Request failed." });
  }
});
