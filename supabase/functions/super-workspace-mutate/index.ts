import { getSupabasePublishableKey, getSupabaseSecretKey } from "../_shared/supabaseKeys.ts";
import { serve } from "../_shared/serve.ts";
import { getExternalAuthUser } from "../_shared/externalAuth.ts";
import { createClient } from "../_shared/supabaseClient.ts";
import { isKillSwitchWriteBlocked } from "../_shared/killSwitch.ts";
import { resolveCorsHeaders } from "../_shared/cors.ts";
import { requireTrustedEdgeIngress } from "../_shared/trustedIngress.ts";
import { readJsonBody } from "../_shared/requestBody.ts";
import { hasFreshPrivilegedStepUp } from "../_shared/privilegedStepUp.ts";
import { isSuperAdminTokenBlockedBySessionRevocation } from "../_shared/superAdminSessions.ts";
import { callBetterAuthAdmin } from "../_shared/betterAuthAdmin.ts";
import { provisionAndActivateWorkspace, provisionWorkspaceKey } from "../_shared/sgwLifecycle.ts";
import {
  optionalText,
  requireEmail,
  requireText,
  requireUuid,
  SLUG_PATTERN,
  ValidationError,
} from "../_shared/validation.ts";
const corsBase = {
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-request-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  Vary: "Origin",
};
const randomPassword = () => `${crypto.randomUUID()}-Aa1!`;
const ACCOUNT_CATEGORIES = new Set(["workspace", "education", "custom", "individual"]);
const PLAN_CODES = new Set([
  "workspace_core",
  "workspace_growth",
  "workspace_enterprise",
  "education",
  "custom",
  "individual_yearly",
  "individual_monthly",
]);
const BILLING_STATUSES = new Set(["draft", "active", "past_due", "canceled"]);
const defaultFeatureFlags = () => ({
  enable_notifications: true,
  enable_bulk_item_import: true,
  enable_bulk_borrower_tools: true,
  enable_status_tracking: true,
  enable_barcode_generator: true,
});
const normalizeFeatureFlags = (value: unknown) => {
  const input = value && typeof value === "object"
    ? value as Record<string, unknown>
    : {};
  return Object.fromEntries(
    Object.keys(defaultFeatureFlags()).map((key) => [key, input[key] !== false]),
  );
};
const optionalPositiveLimit = (value: unknown, label: string) => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1_000_000) {
    throw new ValidationError(`${label} must be a positive whole number.`);
  }
  return parsed;
};
const policyValues = (p: Record<string, unknown>) => {
  const category = ACCOUNT_CATEGORIES.has(String(p.account_category))
    ? String(p.account_category)
    : "workspace";
  const plan = optionalText(p.plan_code, { maxLen: 40 }) || null;
  if (plan && !PLAN_CODES.has(plan)) throw new ValidationError("Invalid workspace plan.");
  const planMatchesCategory = !plan ||
    (category === "individual" && ["individual_yearly", "individual_monthly"].includes(plan)) ||
    (category === "workspace" && ["workspace_core", "workspace_growth", "workspace_enterprise"].includes(plan)) ||
    (category === "education" && plan === "education") ||
    (category === "custom" && plan === "custom");
  if (!planMatchesCategory) throw new ValidationError("Invalid plan for workspace account category.");
  const checkoutHours = Number(p.checkout_due_hours ?? 72);
  if (!Number.isInteger(checkoutHours) || checkoutHours < 1 || checkoutHours > 720) {
    throw new ValidationError("Checkout due limit must be between 1 and 720 hours.");
  }
  const billingStatus = optionalText(p.billing_status, { maxLen: 20 }) || null;
  if (billingStatus && !BILLING_STATUSES.has(billingStatus)) {
    throw new ValidationError("Invalid billing status.");
  }
  return {
    account_category: category,
    plan_code: plan,
    max_items: optionalPositiveLimit(p.max_items, "Item limit"),
    max_borrowers: optionalPositiveLimit(p.max_borrowers, "Borrower limit"),
    checkout_due_hours: checkoutHours,
    feature_flags: normalizeFeatureFlags(p.feature_flags),
    contact_name: optionalText(p.contact_name, { maxLen: 120 }) || null,
    support_email: optionalText(p.support_email, { maxLen: 254 }) || null,
    billing_email: optionalText(p.billing_email, { maxLen: 254 }) || null,
    billing_status: billingStatus,
    renewal_date: optionalText(p.renewal_date, { maxLen: 10 }) || null,
    invoice_reference: optionalText(p.invoice_reference, { maxLen: 120 }) || null,
  };
};
export const SUPER_WORKSPACE_ACTIONS = [
  "list_workspaces",
  "create_workspace",
  "update_workspace",
  "set_workspace_status",
  "send_primary_admin_reset",
  "set_primary_admin",
  "list_individual_accounts",
  "create_individual_account",
  "update_individual_account",
  "set_individual_account_status",
  "send_individual_account_reset",
] as const;
serve(async (req) => {
  const { originAllowed, headers } = resolveCorsHeaders(req, corsBase);
  const json = (status: number, body: Record<string, unknown>) =>
    new Response(JSON.stringify({ ok: status < 400, ...body }), {
      status,
      headers: { ...headers, "Content-Type": "application/json" },
    });
  if (req.method === "OPTIONS") {
    return originAllowed
      ? new Response("ok", { headers })
      : new Response("Origin not allowed", { status: 403, headers });
  }
  if (!originAllowed) return json(403, { error: "Origin not allowed" });
  const ingress = await requireTrustedEdgeIngress(
    req,
    "super-workspace-mutate",
    json,
  );
  if (ingress) return ingress;
  if (isKillSwitchWriteBlocked(req)) {
    return json(503, { error: "Unfortunately ItemTraxx is currently unavailable." });
  }
  try {
    const authHeader = req.headers.get("authorization");
    if (!authHeader) return json(401, { error: "Unauthorized" });
    const token = authHeader.replace(/^Bearer\s+/i, "").trim(),
      url = Deno.env.get("ITX_SUPABASE_URL") ?? Deno.env.get("SUPABASE_URL"),
      publishable = getSupabasePublishableKey(),
      service = getSupabaseSecretKey();
    if (!url || !publishable || !service) {
      return json(500, { error: "Server misconfiguration" });
    }
    const userClient = createClient(url, publishable, {
        global: { headers: { Authorization: authHeader } },
        auth: { persistSession: false },
      }),
      admin = createClient(url, service, { auth: { persistSession: false } });
    const { data: { user } } = await getExternalAuthUser(userClient, req.headers.get("Authorization") ?? "");
    if (!user) return json(401, { error: "Unauthorized" });
    const { data: profile } = await admin.from("profiles").select(
      "role,is_active,deleted_at",
    ).eq("id", user.id).maybeSingle();
    if (profile?.role !== "super_admin" || profile.is_active === false || profile.deleted_at) {
      return json(403, { error: "Access denied" });
    }
    const revoked = await isSuperAdminTokenBlockedBySessionRevocation(admin, {
      profileId: user.id,
      authToken: token,
    });
    if (revoked.blocked || revoked.relationMissing) {
      return json(revoked.relationMissing ? 503 : 401, {
        error: "Session unavailable",
      });
    }
    if (
      !await hasFreshPrivilegedStepUp(admin, {
        userId: user.id,
        roleScope: "super_admin",
        authToken: token,
      })
    ) return json(403, { error: "Super admin verification required." });
    const body = await readJsonBody(req),
      action = requireText(body.action, { maxLen: 64 }),
      p = (body.payload && typeof body.payload === "object"
        ? body.payload
        : {}) as Record<string, unknown>;
    const paperDpa = p.signed_paper_dpa;
    if (paperDpa !== undefined && (
      typeof paperDpa !== "boolean" || !["create_workspace", "update_workspace"].includes(action)
    )) {
      return json(400, { error: "Invalid signed paper DPA setting." });
    }
    const saveWorkspaceSettings = (
      id: string, name: string | null, slug: string | null, policy: ReturnType<typeof policyValues> | null,
    ) => admin.rpc("super_save_workspace_settings", {
      p_workspace_id: id,
      p_actor_id: user.id,
      p_name: name,
      p_slug: slug,
      p_policy: policy,
      p_signed_paper_dpa: paperDpa ?? null,
    });
    const startAudit = async (
      actionType: string,
      workspaceId: string | null,
      metadata: Record<string, unknown> = {},
    ) => {
      const { data, error } = await admin.rpc("super_start_workspace_audit", {
        p_actor_id: user.id,
        p_action: actionType,
        p_workspace_id: workspaceId,
        p_metadata: metadata,
      });
      if (error || typeof data !== "string" || !data) {
        throw new Error("Unable to write Super Admin audit log.");
      }
      return data;
    };
    const completeAudit = async (
      auditId: string,
      workspaceId: string | null,
      metadata: Record<string, unknown> = {},
    ) => {
      const { error } = await admin.from("super_admin_audit_logs").update({
        target_id: workspaceId,
        metadata: { ...metadata, actor_profile_id: user.id, audit_stage: "completed" },
      }).eq("id", auditId);
      if (error) {
        // The durable started record remains as evidence of the attempted
        // mutation. Do not report the already-applied mutation as failed.
        console.error("super-workspace-mutate audit completion failed", error);
      }
    };
    const load = async (id?: string) => {
      let q = admin.from("workspaces").select(
        "id,name,slug,status,primary_admin_profile_id,archived_at,purge_after,purge_state,created_at,signed_paper_dpa,workspace_policies(account_category,plan_code,max_items,max_borrowers,checkout_due_hours,feature_flags,contact_name,support_email,billing_email,billing_status,renewal_date,invoice_reference)",
      ).order("created_at", { ascending: false });
      if (id) {
        q = q.eq("id", id);
      }
      const { data, error } = await q;
      if (error) {
        throw error;
      }
      const rows = data ?? [];
      const primaryIds = rows.map((r: any) =>
        r.primary_admin_profile_id
      )
        .filter(Boolean);
      const fallbackWorkspaceIds = rows
        .filter((r: any) => !r.primary_admin_profile_id)
        .map((r: any) => r.id)
        .filter(Boolean);
      const { data: profiles } = primaryIds.length
        ? await admin.from("profiles").select("id,auth_email").in(
          "id",
          primaryIds,
        )
        : { data: [] };
      const { data: fallbackProfiles } = fallbackWorkspaceIds.length
        ? await admin.from("profiles").select("id,workspace_id,auth_email")
          .eq("role", "individual_account")
          .eq("is_active", true)
          .is("deleted_at", null)
          .in("workspace_id", fallbackWorkspaceIds)
        : { data: [] };
      const emails = new Map(
        (profiles ?? []).map((x: any) => [x.id, x.auth_email]),
      );
      const fallbackByWorkspace = new Map(
        (fallbackProfiles ?? []).map((x: any) => [x.workspace_id, x]),
      );
      return rows.map((r: any) => ({
        ...r,
        primary_admin_profile_id: r.primary_admin_profile_id ?? fallbackByWorkspace.get(r.id)?.id ?? null,
        primary_admin_email: emails.get(r.primary_admin_profile_id) ?? fallbackByWorkspace.get(r.id)?.auth_email ?? null,
        ...(Array.isArray(r.workspace_policies)
          ? r.workspace_policies[0]
          : r.workspace_policies),
      }));
    };
    const individualAccountView = (row: any) => {
      if (!row) return row;
      const { slug: _internalSlug, signed_paper_dpa: _paperDpa, ...account } = row;
      return account;
    };
    const loadIndividualAccount = async (id: string) => {
      const row = (await load(id))[0];
      return row?.account_category === "individual" ? row : null;
    };
    const encryptionReady = async (id: string) => {
      const { data, error } = await admin.from("sgw_workspace_key_lifecycle")
        .select("state").eq("workspace_id", id).maybeSingle();
      if (error || data?.state !== "active") return false;
      const mode = await admin.rpc("borrower_workspace_encryption_enabled", { p_workspace_id: id });
      return !mode.error && mode.data === true;
    };
    const initializeBorrowerEncryption = async (id: string) => {
      const { data, error } = await admin.rpc("initialize_empty_workspace_borrower_encryption", { p_workspace_id: id });
      if (error || data !== true) throw new Error("Workspace encryption initialization failed");
    };
    const individualLifecycleValues = (status: string) => {
      const now = new Date().toISOString();
      return status === "archived"
        ? {
          status: "suspended",
          archived_at: now,
          purge_after: new Date(Date.now() + 30 * 86400000).toISOString(),
          purge_state: "grace",
        }
        : {
          status: status === "active" ? "active" : "suspended",
          archived_at: null,
          purge_after: null,
          purge_state: "none",
        };
    };
    if (action === "list_workspaces") {
      const search = optionalText(p.search, { maxLen: 120 }).toLowerCase(),
        status = optionalText(p.status, { maxLen: 20 });
      let rows = await load();
      if (search) {
        rows = rows.filter((r: any) =>
          r.name.toLowerCase().includes(search) || r.slug.includes(search)
        );
      }
      if (status && status !== "all") {
        rows = rows.filter((r: any) =>
          status === "archived"
            ? !!r.archived_at
            : r.status === status && !r.archived_at
        );
      }
      return json(200, { data: rows });
    }
    if (action === "list_individual_accounts") {
      const search = optionalText(p.search, { maxLen: 120 }).toLowerCase(),
        status = optionalText(p.status, { maxLen: 20 });
      let rows = (await load()).filter((r: any) => r.account_category === "individual");
      if (search) {
        rows = rows.filter((r: any) =>
          r.name.toLowerCase().includes(search) ||
          (r.primary_admin_email ?? "").toLowerCase().includes(search)
        );
      }
      if (status && status !== "all") {
        rows = rows.filter((r: any) =>
          status === "archived"
            ? !!r.archived_at
            : r.status === status && !r.archived_at
        );
      }
      return json(200, { data: rows.map(individualAccountView) });
    }
    if (action === "create_individual_account") {
      const name = requireText(p.name, { maxLen: 120 }),
        email = requireEmail(p.auth_email),
        policy = policyValues({ ...p, account_category: "individual", plan_code: p.plan_code ?? "individual_yearly" });
      const { data: existingProfile, error: existingError } = await admin
        .from("profiles")
        .select("workspace_id")
        .eq("role", "individual_account")
        .eq("auth_email", email)
        .eq("is_active", true)
        .is("deleted_at", null)
        .maybeSingle();
      if (existingError) return json(400, { error: "Unable to verify individual account." });
      if (existingProfile?.workspace_id) {
        const existing = await loadIndividualAccount(existingProfile.workspace_id);
        if (existing) {
          if (Deno.env.get("ITX_SGW_PROVISION_NEW_WORKSPACES") === "true" && (existing.status !== "active" || !await encryptionReady(existing.id))) {
            return json(503, { error: "Account encryption setup requires administrator reconciliation." });
          }
          return json(200, { data: individualAccountView(existing) });
        }
      }
      const auditId = await startAudit("create_individual_account", null, {
        name,
        account_category: "individual",
      });
      const provisionKeys = Deno.env.get("ITX_SGW_PROVISION_NEW_WORKSPACES") === "true";
      const lifecycleSecret = Deno.env.get("ITX_SGW_LIFECYCLE_SECRET") ?? "";
      if (provisionKeys && lifecycleSecret.length < 32) return json(503, { error: "Workspace encryption is not configured." });
      // The database and Better Auth organization table require a unique slug.
      // This value is internal only and is never returned to the admin UI.
      const internalSlug = `individual-${crypto.randomUUID()}`;
      const { data: w, error } = await admin.from("workspaces").insert({
        name,
        slug: internalSlug,
        status: provisionKeys ? "suspended" : "active",
      }).select("id").single();
      if (error || !w) return json(400, { error: "Unable to create individual account." });
      const { error: policyError } = await admin.from("workspace_policies").upsert({
        workspace_id: w.id,
        ...policy,
        updated_by: user.id,
        updated_at: new Date().toISOString(),
      });
      if (policyError) {
        await admin.from("workspaces").delete().eq("id", w.id);
        return json(400, { error: "Unable to create individual account settings." });
      }
      let organization: { organization: { id: string } };
      try {
        organization = await callBetterAuthAdmin({ action: "create_organization", workspaceId: w.id, name, slug: internalSlug });
      } catch {
        await admin.from("workspaces").delete().eq("id", w.id);
        return json(400, { error: "Unable to create individual account identity." });
      }
      const profileId = crypto.randomUUID();
      const { error: profileError } = await admin.from("profiles").insert({
        id: profileId,
        workspace_id: w.id,
        role: "individual_account",
        auth_email: email,
        is_active: true,
      });
      if (profileError) {
        await callBetterAuthAdmin({ action: "delete_organization", organizationId: organization.organization.id }).catch(() => undefined);
        await admin.from("workspaces").delete().eq("id", w.id);
        return json(400, { error: "Unable to create individual account." });
      }
      let created: { user: { betterAuthUserId: string } };
      try {
        created = await callBetterAuthAdmin({
          action: "create_user",
          profileId,
          email,
          password: typeof p.password === "string" && p.password ? p.password : randomPassword(),
          role: "user",
          profileRole: "individual_account",
          workspaceId: w.id,
        });
      } catch {
        await admin.from("profiles").delete().eq("id", profileId);
        await callBetterAuthAdmin({ action: "delete_organization", organizationId: organization.organization.id }).catch(() => undefined);
        await admin.from("workspaces").delete().eq("id", w.id);
        return json(400, { error: "Unable to create individual account login." });
      }
      const { data: linkedProfile, error: linkedError } = await admin.from("profiles").select("id")
        .eq("id", profileId).maybeSingle();
      if (linkedError || !linkedProfile) {
        await admin.from("profiles").delete().eq("id", profileId);
        await callBetterAuthAdmin({ action: "delete_user", profileId, betterAuthUserId: created.user.betterAuthUserId }).catch(() => undefined);
        await callBetterAuthAdmin({ action: "delete_organization", organizationId: organization.organization.id }).catch(() => undefined);
        await admin.from("workspaces").delete().eq("id", w.id);
        return json(400, { error: "Unable to create individual account." });
      }
      const { error: primaryAdminError } = await admin.from("workspaces")
        .update({ primary_admin_profile_id: profileId })
        .eq("id", w.id);
      if (primaryAdminError) {
        await admin.from("profiles").delete().eq("id", profileId);
        await callBetterAuthAdmin({ action: "delete_user", profileId, betterAuthUserId: created.user.betterAuthUserId }).catch(() => undefined);
        await callBetterAuthAdmin({ action: "delete_organization", organizationId: organization.organization.id }).catch(() => undefined);
        await admin.from("workspaces").delete().eq("id", w.id);
        return json(400, { error: "Unable to assign individual account sign-in." });
      }
      if (provisionKeys) {
        try {
          await provisionAndActivateWorkspace(() => provisionWorkspaceKey(w.id, lifecycleSecret), () => initializeBorrowerEncryption(w.id), async () => {
            const { data, error } = await admin.from("workspaces").update({ status: "active" }).eq("id", w.id).eq("status", "suspended").is("archived_at", null).select("id").maybeSingle();
            if (error || !data) throw new Error("Workspace activation failed");
          });
        } catch { return json(503, { error: "Account creation requires administrator reconciliation before use." }); }
      }
      await completeAudit(auditId, w.id, { name, account_category: "individual" });
      return json(200, { data: individualAccountView((await load(w.id))[0]) });
    }
    if (action === "update_individual_account") {
      const id = requireUuid(p.id),
        current = await loadIndividualAccount(id);
      if (!current) return json(404, { error: "Individual account not found." });
      const name = requireText(p.name, { maxLen: 120 }),
        email = requireEmail(p.auth_email),
        policy = policyValues({
          ...p,
          account_category: "individual",
          plan_code: p.plan_code ?? current.plan_code ?? "individual_yearly",
          max_items: p.max_items ?? current.max_items,
          max_borrowers: p.max_borrowers ?? current.max_borrowers,
          checkout_due_hours: p.checkout_due_hours ?? current.checkout_due_hours ?? 72,
          feature_flags: p.feature_flags ?? current.feature_flags,
          contact_name: p.contact_name ?? current.contact_name,
          support_email: p.support_email ?? current.support_email,
          billing_email: p.billing_email ?? current.billing_email,
          billing_status: p.billing_status ?? current.billing_status,
          renewal_date: p.renewal_date ?? current.renewal_date,
          invoice_reference: p.invoice_reference ?? current.invoice_reference,
        });
      const profileQuery = admin.from("profiles")
        .select("id,auth_email")
        .eq("role", "individual_account")
        .eq("workspace_id", id)
        .eq("is_active", true)
        .is("deleted_at", null);
      const { data: primaryProfile, error: primaryProfileError } = current.primary_admin_profile_id
        ? await profileQuery.eq("id", current.primary_admin_profile_id).maybeSingle()
        : await profileQuery.maybeSingle();
      if (primaryProfileError || !primaryProfile) {
        return json(400, { error: "Unable to locate individual account sign-in." });
      }
      const { data: duplicateProfiles, error: duplicateError } = await admin
        .from("profiles")
        .select("id")
        .eq("auth_email", email)
        .neq("id", primaryProfile.id)
        .eq("is_active", true)
        .is("deleted_at", null)
        .limit(1);
      if (duplicateError) return json(400, { error: "Unable to verify individual account sign-in." });
      if (duplicateProfiles?.length) {
        return json(409, { error: "That sign-in email is already in use." });
      }
      const auditId = await startAudit("update_individual_account", id, {
        name,
        auth_email: email,
      });
      const previousEmail = primaryProfile.auth_email?.trim().toLowerCase() ?? "";
      const emailChanged = email !== previousEmail;
      if (emailChanged) {
        try {
          await callBetterAuthAdmin({ action: "update_email", profileId: primaryProfile.id, email });
        } catch {
          return json(400, { error: "Unable to update individual account sign-in email." });
        }
        const { error: profileEmailError } = await admin.from("profiles")
          .update({ auth_email: email })
          .eq("id", primaryProfile.id);
        if (profileEmailError) {
          if (previousEmail) {
            await callBetterAuthAdmin({ action: "update_email", profileId: primaryProfile.id, email: previousEmail }).catch(() => undefined);
          }
          return json(400, { error: "Unable to update individual account sign-in email." });
        }
      }
      const { error } = await admin.from("workspaces").update({ name }).eq("id", id);
      if (error) {
        if (emailChanged) {
          await admin.from("profiles").update({ auth_email: previousEmail }).eq("id", primaryProfile.id);
          if (previousEmail) {
            await callBetterAuthAdmin({ action: "update_email", profileId: primaryProfile.id, email: previousEmail }).catch(() => undefined);
          }
        }
        return json(400, { error: "Unable to update individual account." });
      }
      const { error: policyError } = await admin.from("workspace_policies").upsert({
        workspace_id: id,
        ...policy,
        updated_by: user.id,
        updated_at: new Date().toISOString(),
      });
      if (policyError) {
        if (emailChanged) {
          await admin.from("profiles").update({ auth_email: previousEmail }).eq("id", primaryProfile.id);
          if (previousEmail) {
            await callBetterAuthAdmin({ action: "update_email", profileId: primaryProfile.id, email: previousEmail }).catch(() => undefined);
          }
        }
        return json(400, { error: "Unable to update individual account settings." });
      }
      await completeAudit(auditId, id, { name, auth_email: email });
      return json(200, { data: individualAccountView((await load(id))[0]) });
    }
    if (action === "set_individual_account_status") {
      const id = requireUuid(p.id),
        status = requireText(p.status, { maxLen: 20 });
      if (!(status === "active" || status === "suspended" || status === "archived")) {
        throw new ValidationError("Invalid individual account status.");
      }
      if (status === "active" && Deno.env.get("ITX_SGW_PROVISION_NEW_WORKSPACES") === "true" && !await encryptionReady(id)) {
        return json(503, { error: "Account encryption setup requires administrator reconciliation." });
      }
      if (!(await loadIndividualAccount(id))) return json(404, { error: "Individual account not found." });
      const auditId = await startAudit("set_individual_account_status", id, { status });
      const { error } = await admin.from("workspaces").update(individualLifecycleValues(status)).eq("id", id);
      if (error) return json(400, { error: "Unable to update individual account status." });
      await completeAudit(auditId, id, { status });
      return json(200, { data: individualAccountView((await load(id))[0]) });
    }
    if (action === "send_individual_account_reset") {
      const id = requireUuid(p.id),
        row = await loadIndividualAccount(id);
      if (!row?.primary_admin_email) return json(404, { error: "Individual account not found." });
      const redirect = (Deno.env.get("ITX_PASSWORD_RESET_REDIRECT_URL") ?? "").trim();
      if (!redirect) return json(500, { error: "Password reset redirect is not configured." });
      const { data: primary } = await admin.from("profiles").select("id")
        .eq("workspace_id", id).eq("role", "individual_account")
        .eq("auth_email", row.primary_admin_email).eq("is_active", true)
        .is("deleted_at", null).maybeSingle();
      if (!primary?.id) return json(404, { error: "Individual account not found." });
      const auditId = await startAudit("send_individual_account_reset", id);
      try {
        await callBetterAuthAdmin({ action: "request_password_reset", profileId: primary.id, redirectTo: redirect });
      } catch {
        return json(400, { error: "Unable to send individual account reset." });
      }
      await completeAudit(auditId, id);
      return json(200, { data: { success: true, auth_email: row.primary_admin_email } });
    }
    if (action === "create_workspace") {
      const name = requireText(p.name, { maxLen: 120 }),
        slug = requireText(p.slug, {
          maxLen: 63,
          pattern: SLUG_PATTERN,
          transform: "lowercase",
        }),
        email = requireEmail(p.auth_email),
        policy = policyValues(p);
      if (policy.account_category === "individual") {
        return json(400, { error: "Use the individual account manager for individual accounts." });
      }
      const metadata = { name, slug, account_category: policy.account_category, signed_paper_dpa: paperDpa ?? false };
      const auditId = await startAudit("create_workspace", null, metadata);
      const provisionKeys = Deno.env.get("ITX_SGW_PROVISION_NEW_WORKSPACES") === "true";
      const lifecycleSecret = Deno.env.get("ITX_SGW_LIFECYCLE_SECRET") ?? "";
      if (provisionKeys && lifecycleSecret.length < 32) return json(503, { error: "Workspace encryption is not configured." });
      const { data: w, error } = await admin.from("workspaces").insert({
        name,
        slug,
        status: provisionKeys ? "suspended" : "active",
      }).select("id").single();
      if (error || !w) {
        return json(400, { error: "Unable to create workspace." });
      }
      const { error: policyError } = await saveWorkspaceSettings(w.id, name, slug, policy);
      if (policyError) {
        await admin.from("workspaces").delete().eq("id", w.id);
        return json(400, { error: "Unable to create workspace settings." });
      }
      let organization: { organization: { id: string } };
      try { organization = await callBetterAuthAdmin({action:"create_organization",workspaceId:w.id,name,slug}); }
      catch { await admin.from("workspaces").delete().eq("id", w.id); return json(400,{error:"Unable to create workspace identity."}); }
      const profileId = crypto.randomUUID();
      const { error: profileError } = await admin.from("profiles").insert({
        id: profileId,
        workspace_id: w.id,
        role: "workspace_admin",
        auth_email: email,
        is_active: true,
      });
      if (profileError) {
        await callBetterAuthAdmin({action:"delete_organization",organizationId:organization.organization.id}).catch(()=>undefined);
        await admin.from("workspaces").delete().eq("id", w.id);
        return json(400, { error: "Unable to create workspace." });
      }
      let created: { user: { betterAuthUserId: string } };
      try { created = await callBetterAuthAdmin({action:"create_user",profileId,email,password:typeof p.password === "string"&&p.password?p.password:randomPassword(),role:"user",profileRole:"workspace_admin",workspaceId:w.id}); }
      catch {
        await admin.from("profiles").delete().eq("id", profileId);
        await callBetterAuthAdmin({action:"delete_organization",organizationId:organization.organization.id}).catch(()=>undefined);
        await admin.from("workspaces").delete().eq("id", w.id);
        return json(400, { error: "Unable to create primary admin." });
      }
      const { data: linkedProfile, error: pe } = await admin.from("profiles").select("id")
        .eq("id", profileId).maybeSingle();
      if (pe || !linkedProfile) {
        await admin.from("profiles").delete().eq("id", profileId);
        await callBetterAuthAdmin({action:"delete_user",profileId,betterAuthUserId:created.user.betterAuthUserId}).catch(()=>undefined);
        await admin.from("workspaces").delete().eq("id", w.id);
        return json(400, { error: "Unable to create workspace." });
      }
      const { error: primaryAdminError } = await admin.from("workspaces").update({
        primary_admin_profile_id: profileId,
      }).eq("id", w.id);
      if (primaryAdminError) {
        await admin.from("profiles").delete().eq("id", profileId);
        await callBetterAuthAdmin({action:"delete_user",profileId,betterAuthUserId:created.user.betterAuthUserId}).catch(()=>undefined);
        await callBetterAuthAdmin({action:"delete_organization",organizationId:organization.organization.id}).catch(()=>undefined);
        await admin.from("workspaces").delete().eq("id", w.id);
        return json(400, { error: "Unable to assign primary Workspace Admin." });
      }
      if (provisionKeys) {
        try {
          await provisionAndActivateWorkspace(() => provisionWorkspaceKey(w.id, lifecycleSecret), () => initializeBorrowerEncryption(w.id), async () => {
            const { data, error } = await admin.from("workspaces").update({ status: "active" }).eq("id", w.id).eq("status", "suspended").is("archived_at", null).select("id").maybeSingle();
            if (error || !data) throw new Error("Workspace activation failed");
          });
        } catch { return json(503, { error: "Workspace creation requires administrator reconciliation before use." }); }
      }
      await completeAudit(auditId, w.id, metadata);
      return json(200, { data: (await load(w.id))[0] });
    }
    if (action === "update_workspace") {
      const id = requireUuid(p.id);
      // A coverage-only edit must never resubmit stale billing, identity or
      // policy fields. Any other payload still requires full validation.
      const coverageOnly = typeof paperDpa === "boolean" && Object.keys(p).length === 2;
      const name = coverageOnly ? null : requireText(p.name, { maxLen: 120 });
      const slug = coverageOnly ? null : requireText(p.slug, {
        maxLen: 63,
        pattern: SLUG_PATTERN,
        transform: "lowercase",
      });
      const policy = coverageOnly ? null : policyValues(p);
      const current = (await load(id))[0];
      if (!current) return json(404, { error: "Workspace not found." });
      if (current.account_category === "individual" || policy?.account_category === "individual") {
        return json(400, { error: "Use the individual account manager for individual accounts." });
      }
      const metadata = {
        ...(policy ? { name, slug, account_category: policy.account_category } : {}),
        ...(paperDpa === undefined ? {} : { signed_paper_dpa: paperDpa }),
      };
      const auditId = await startAudit("update_workspace", id, metadata);
      const { error } = await saveWorkspaceSettings(id, name, slug, policy);
      if (error) return json(400, { error: "Unable to update workspace settings." });
      await completeAudit(auditId, id, metadata);
      return json(200, { data: (await load(id))[0] });
    }
    if (action === "set_workspace_status") {
      const id = requireUuid(p.id),
        status = requireText(p.status, { maxLen: 20 }),
        now = new Date().toISOString();
      if (status === "active" && Deno.env.get("ITX_SGW_PROVISION_NEW_WORKSPACES") === "true" && !await encryptionReady(id)) {
        return json(503, { error: "Workspace encryption setup requires administrator reconciliation." });
      }
      const values = status === "archived"
        ? {
          status: "suspended",
          archived_at: now,
          purge_after: new Date(Date.now() + 30 * 86400000).toISOString(),
          purge_state: "grace",
        }
        : {
          status: status === "active" ? "active" : "suspended",
          archived_at: null,
          purge_after: null,
          purge_state: "none",
        };
      const auditId = await startAudit("set_workspace_status", id, { status });
      const { error } = await admin.from("workspaces").update(values).eq(
        "id",
        id,
      );
      if (error) {
        return json(400, { error: "Unable to update workspace status." });
      }
      await completeAudit(auditId, id, { status });
      return json(200, { data: (await load(id))[0] });
    }
    if (action === "set_primary_admin") {
      const workspaceId = requireUuid(p.workspace_id),
        profileId = requireUuid(p.profile_id);
      const { data: target } = await admin.from("profiles").select("id").eq(
        "id",
        profileId,
      ).eq("workspace_id", workspaceId).eq("role", "workspace_admin").eq(
        "is_active",
        true,
      ).is("deleted_at", null).maybeSingle();
      if (!target) return json(400, { error: "Invalid Workspace Admin." });
      const auditId = await startAudit("set_primary_admin", workspaceId, { profile_id: profileId });
      const { error } = await admin.from("workspaces").update({
        primary_admin_profile_id: profileId,
      }).eq("id", workspaceId);
      if (error) return json(400, { error: "Unable to reassign Primary Workspace Admin." });
      await completeAudit(auditId, workspaceId, { profile_id: profileId });
      return json(200, { data: (await load(workspaceId))[0] });
    }
    if (action === "send_primary_admin_reset") {
      const workspaceId = requireUuid(p.workspace_id),
        row = (await load(workspaceId))[0];
      if (!row?.primary_admin_email) {
        return json(404, { error: "Primary admin not found." });
      }
      const redirect = (Deno.env.get("ITX_PASSWORD_RESET_REDIRECT_URL") ?? "")
        .trim();
      if (!redirect) {
        return json(500, {
          error: "Password reset redirect is not configured.",
        });
      }
      const { data: primary } = await admin.from("profiles").select("id").eq("workspace_id",workspaceId).eq("auth_email",row.primary_admin_email).maybeSingle();
      if (!primary?.id) return json(404,{error:"Primary admin not found."});
      const auditId = await startAudit("send_primary_admin_reset", workspaceId);
      try { await callBetterAuthAdmin({action:"request_password_reset",profileId:primary.id,redirectTo:redirect}); } catch { return json(400,{error:"Unable to send password reset."}); }
      await completeAudit(auditId, workspaceId);
      return json(200, {
        data: { success: true, auth_email: row.primary_admin_email },
      });
    }
    return json(400, { error: "Invalid action" });
  } catch (error) {
    if (error instanceof ValidationError) {
      return json(error.status, { error: error.message });
    }
    console.error("super-workspace-mutate failed", error);
    return json(500, { error: "Request failed" });
  }
});
