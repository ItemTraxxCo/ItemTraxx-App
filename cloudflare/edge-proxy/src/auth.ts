import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { admin, captcha, jwt, organization, twoFactor } from "better-auth/plugins";
import { passkey } from "@better-auth/passkey";
import { sso } from "@better-auth/sso";
import { dash, sentinel } from "@better-auth/infra";
import { importJWK, SignJWT, type JWK, type JWTPayload } from "jose";
import {
  globalAccess,
  globalRoles,
  organizationAccess,
  organizationRoles,
} from "./auth/permissions.ts";
import { parseCsv } from "./cors.ts";
import { trimTrailingSlash } from "./url.ts";
import {
  createBetterAuthDataClient,
  supabaseBetterAuthAdapter,
} from "./supabaseBetterAuthAdapter.ts";
import {
  parseInternalAuthSessionIds,
  resolveInternalAuthAdminTarget,
} from "./authAdmin.ts";
import {
  getPasswordResetDelivery,
  sendPasswordResetEmail,
} from "./passwordResetDelivery.ts";
import {
  normalizeBetterAuthPasswordResetRequest,
  resolvePasswordResetRedirect,
} from "./passwordResetRedirect.ts";
import { sendAccountEmail } from "./accountEmailDelivery.ts";
import { passkeyUsagePlugin, recordPasskeyUsage } from "./passkeyUsage.ts";
import { ensureWorkspaceAdminMembership } from "./workspaceMembership.ts";
import {
  normalizeBetterAuthCaptchaRequest,
  normalizeBetterAuthPathname,
} from "./authCaptcha.ts";
import { buildAdminLoginAuditRecord } from "./authSessionAudit.ts";
import {
  applySessionUpdateLifetimeCap,
  SESSION_ROLLING_EXPIRES_IN_SECONDS,
  SESSION_UPDATE_AGE_SECONDS,
} from "./sessionLifetime.ts";

export { normalizeBetterAuthCaptchaRequest } from "./authCaptcha.ts";

type BetterAuthEnv = Env & {
  ITX_ENVIRONMENT?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  SUPABASE_URL?: string;
  BETTER_AUTH_URL: string;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_API_KEY?: string;
  BETTER_AUTH_TRUSTED_ORIGINS: string;
  BETTER_AUTH_JWT_ISSUER: string;
  BETTER_AUTH_JWT_AUDIENCE: string;
  BETTER_AUTH_JWT_PRIVATE_JWK: string;
  BETTER_AUTH_JWT_PUBLIC_JWK: string;
  BETTER_AUTH_PASSKEY_RP_ID: string;
  BETTER_AUTH_PASSKEY_ORIGIN: string;
  BETTER_AUTH_TURNSTILE_SECRET_KEY?: string;
  RESEND_API_KEY?: string;
  ITX_RESEND_API_KEY?: string;
  ITX_RESEND_FROM?: string;
  ITX_EMAIL_NOTIFICATIONS?: string;
  ITX_EMAIL_NOREPLY?: string;
  ITX_EMAIL_FROM?: string;
  ITX_INTERNAL_AUTH_SECRET?: string;
};

const parseJwk = (value: string, label: string): JWK => {
  try {
    return JSON.parse(value) as JWK;
  } catch {
    throw new Error(`${label} is not valid JSON`);
  }
};

const signSupabaseJwt = async (
  env: BetterAuthEnv,
  payload: JWTPayload,
  header: { typ?: string; cty?: string } = {},
) => {
  const jwk = parseJwk(env.BETTER_AUTH_JWT_PRIVATE_JWK, "BETTER_AUTH_JWT_PRIVATE_JWK");
  if (!jwk.kid) throw new Error("BETTER_AUTH_JWT_PRIVATE_JWK must include kid");
  const key = await importJWK(jwk, "ES256");
  return new SignJWT(payload)
    .setProtectedHeader({ ...header, alg: "ES256", kid: jwk.kid, typ: header.typ ?? "JWT" })
    .sign(key);
};

let cachedKey = "";
let cachedAuth: any = null;
let cachedDataClient: ReturnType<typeof createBetterAuthDataClient> | null = null;

const getTurnstileConfig = (env: BetterAuthEnv) => {
  const secret = env.BETTER_AUTH_TURNSTILE_SECRET_KEY?.trim();
  if (!secret) return null;

  const allowedHostnames = parseCsv(env.BETTER_AUTH_TRUSTED_ORIGINS).flatMap(
    (origin) => {
      try {
        const url = new URL(origin);
        return url.protocol === "https:" || url.protocol === "http:"
          ? [url.hostname]
          : [];
      } catch {
        return [];
      }
    },
  );
  return allowedHostnames.length ? { secret, allowedHostnames } : null;
};

type BetterAuthSessionLike = {
  user?: { id?: string };
  session?: { id?: string; createdAt?: Date | string };
};

type SsoActor = {
  profileId: string;
  role: string;
  workspaceId: string | null;
  organizationId: string | null;
  workspaceStatus: string | null;
  workspaceArchivedAt: string | null;
};

const getSsoWorkspace = async (
  dataClient: ReturnType<typeof createBetterAuthDataClient>,
  workspaceId: string,
) => {
  const { data, error } = await dataClient.schema("public").from("workspaces")
    .select("better_auth_organization_id,status,archived_at")
    .eq("id", workspaceId)
    .maybeSingle();
  if (error) throw error;
  return data;
};

export const resolveSsoActor = async (
  dataClient: ReturnType<typeof createBetterAuthDataClient>,
  betterAuthUserId: string,
): Promise<SsoActor | null> => {
  const { data, error } = await dataClient.schema("public").from("profiles")
    .select("id,role,workspace_id")
    .eq("better_auth_user_id", betterAuthUserId)
    .eq("is_active", true)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw error;
  if (!data?.id || typeof data.role !== "string") return null;
  const workspace = data.workspace_id ? await getSsoWorkspace(dataClient, data.workspace_id) : null;
  return {
    profileId: data.id,
    role: data.role,
    workspaceId: data.workspace_id ?? null,
    organizationId: workspace?.better_auth_organization_id ?? null,
    workspaceStatus: workspace?.status ?? null,
    workspaceArchivedAt: typeof workspace?.archived_at === "string" ? workspace.archived_at : null,
  };
};

export const isActiveLinkedBetterAuthProfile = async (
  dataClient: ReturnType<typeof createBetterAuthDataClient>,
  betterAuthUserId: string,
) => {
  const { data, error } = await dataClient.schema("public").from("profiles")
    .select("id,is_active,deleted_at")
    .eq("better_auth_user_id", betterAuthUserId)
    .maybeSingle();
  if (error) throw error;
  return data?.is_active === true && data.deleted_at == null;
};

const BETTER_AUTH_ORGANIZATION_INVITATION_MUTATION_PATHS = new Set([
  "/organization/accept-invitation",
  "/organization/reject-invitation",
  "/organization/cancel-invitation",
]);

const BETTER_AUTH_ORGANIZATION_MUTATION_PATHS = new Set([
  "/organization/delete",
  "/organization/remove-member",
  "/organization/update",
  "/organization/update-member-role",
  "/organization/leave",
  "/organization/invite-member",
  "/organization/set-active",
  ...BETTER_AUTH_ORGANIZATION_INVITATION_MUTATION_PATHS,
]);

const BETTER_AUTH_ORGANIZATION_READ_PATHS = new Set([
  "/organization/get-active-member",
  "/organization/get-active-member-role",
  "/organization/get-full-organization",
  "/organization/get-invitation",
  "/organization/get-organization",
  "/organization/has-permission",
  "/organization/list-invitations",
  "/organization/list-members",
]);

export const isBetterAuthOrganizationMutationPath = (path: string) =>
  BETTER_AUTH_ORGANIZATION_MUTATION_PATHS.has(path);

// Better Auth authorizes these routes from member:update/delete and
// creatorRole 'admin' only, so any workspace admin could demote or remove the
// primary admin or exceed max_admins. Those invariants live in
// workspace_admin_set_profile_role (and the invitation RPCs), which is the only
// supported path; the SPA never calls these routes.
const BETTER_AUTH_ORGANIZATION_MEMBER_MANAGEMENT_PATHS = new Set([
  "/organization/update-member-role",
  "/organization/remove-member",
  "/organization/invite-member",
  "/organization/leave",
]);

export const isBlockedBetterAuthOrganizationMemberManagement = (
  path: string,
  actorRole: string | undefined,
) =>
  actorRole !== "super_admin" &&
  BETTER_AUTH_ORGANIZATION_MEMBER_MANAGEMENT_PATHS.has(path);

export const isActiveBetterAuthOrganizationActor = (actor: Pick<SsoActor, "role" | "organizationId" | "workspaceStatus" | "workspaceArchivedAt">) =>
  actor.role === "super_admin" ||
  (!!actor.organizationId && actor.workspaceStatus === "active" &&
    actor.workspaceArchivedAt === null);

const resolveBetterAuthOrganizationId = async (
  dataClient: ReturnType<typeof createBetterAuthDataClient>,
  organizationId: unknown,
  organizationSlug: unknown,
) => {
  if (typeof organizationId === "string" && organizationId) return organizationId;
  if (typeof organizationSlug !== "string" || !organizationSlug) return null;
  const { data: organization, error } = await dataClient.schema("better_auth")
    .from("organization")
    .select("id")
    .eq("slug", organizationSlug)
    .maybeSingle();
  if (error) throw error;
  return typeof organization?.id === "string" ? organization.id : null;
};

const isActiveBetterAuthOrganizationTarget = async (
  dataClient: ReturnType<typeof createBetterAuthDataClient>,
  organizationId: unknown,
  actorOrganizationId: string | null | undefined,
  actorRole: string | undefined,
) => {
  if (typeof organizationId !== "string" || !organizationId) return false;
  // ItemTraxx workspace profiles map to one organization; ignore stale
  // cross-workspace Better Auth memberships for non-super-admin actors.
  if (actorRole !== "super_admin" && organizationId !== actorOrganizationId) {
    return false;
  }

  const { data: workspace, error } = await dataClient.schema("public").from("workspaces")
    .select("status,archived_at")
    .eq("better_auth_organization_id", organizationId)
    .maybeSingle();
  if (error) throw error;
  return workspace?.status === "active" && workspace.archived_at === null;
};

export const isActiveBetterAuthOrganizationMutation = async (
  dataClient: ReturnType<typeof createBetterAuthDataClient>,
  path: string,
  body: unknown,
  activeOrganizationId: string | null | undefined,
  actorOrganizationId?: string | null,
  actorRole?: string,
) => {
  if (!isBetterAuthOrganizationMutationPath(path)) return true;

  const requestBody = body !== null && typeof body === "object" && !Array.isArray(body)
    ? body as Record<string, unknown>
    : {};
  if (path === "/organization/set-active" && requestBody.organizationId === null) {
    // Clearing an archived workspace's stale active organization remains safe.
    return true;
  }
  let organizationId: unknown;
  if (BETTER_AUTH_ORGANIZATION_INVITATION_MUTATION_PATHS.has(path)) {
    const invitationId = requestBody.invitationId;
    if (typeof invitationId !== "string" || !invitationId) return false;
    const { data: invitation, error } = await dataClient.schema("better_auth")
      .from("invitation")
      .select("organizationId")
      .eq("id", invitationId)
      .maybeSingle();
    if (error) throw error;
    organizationId = invitation?.organizationId;
  } else if (path === "/organization/leave") {
    organizationId = requestBody.organizationId;
  } else if (path === "/organization/set-active") {
    organizationId = await resolveBetterAuthOrganizationId(
      dataClient,
      requestBody.organizationId || (requestBody.organizationSlug ? null : activeOrganizationId),
      requestBody.organizationSlug,
    );
  } else {
    organizationId = requestBody.organizationId || activeOrganizationId;
  }

  return await isActiveBetterAuthOrganizationTarget(
    dataClient,
    organizationId,
    actorOrganizationId,
    actorRole,
  );
};

export const isActiveBetterAuthOrganizationRead = async (
  dataClient: ReturnType<typeof createBetterAuthDataClient>,
  path: string,
  query: unknown,
  activeOrganizationId: string | null | undefined,
  actorOrganizationId?: string | null,
  actorRole?: string,
  body?: unknown,
) => {
  if (!BETTER_AUTH_ORGANIZATION_READ_PATHS.has(path)) return true;
  const requestData = path === "/organization/has-permission" ? body : query;
  const requestQuery = requestData !== null && typeof requestData === "object" && !Array.isArray(requestData)
    ? requestData as Record<string, unknown>
    : {};
  if (path === "/organization/get-invitation") {
    if (typeof requestQuery.id !== "string" || !requestQuery.id) return false;
    const { data: invitation, error } = await dataClient.schema("better_auth")
      .from("invitation")
      .select("organizationId")
      .eq("id", requestQuery.id)
      .maybeSingle();
    if (error) throw error;
    return await isActiveBetterAuthOrganizationTarget(
      dataClient,
      invitation?.organizationId,
      actorOrganizationId,
      actorRole,
    );
  }
  const organizationId = await resolveBetterAuthOrganizationId(
    dataClient,
    requestQuery.organizationSlug
      ? null
      : requestQuery.organizationId || activeOrganizationId,
    requestQuery.organizationSlug,
  );
  // The endpoint itself returns null or a missing-active-organization error
  // when no organization is selected, so there is no organization data to gate.
  if (!organizationId) return true;
  return await isActiveBetterAuthOrganizationTarget(
    dataClient,
    organizationId,
    actorOrganizationId,
    actorRole,
  );
};

export const filterActiveBetterAuthOrganizationRows = async (
  dataClient: ReturnType<typeof createBetterAuthDataClient>,
  path: string,
  rows: unknown[],
  actorOrganizationId: string | null,
  actorRole: string,
) => {
  const organizationField = path === "/organization/list" ? "id" : "organizationId";
  const organizationIds = [...new Set(rows.flatMap((row) => {
    if (row === null || typeof row !== "object") return [];
    const id = (row as Record<string, unknown>)[organizationField];
    return typeof id === "string" && id ? [id] : [];
  }))];
  if (actorRole !== "super_admin") {
    return rows.filter((row) => row !== null && typeof row === "object" &&
      (row as Record<string, unknown>)[organizationField] === actorOrganizationId);
  }
  if (organizationIds.length === 0) return [];
  const { data: workspaces, error } = await dataClient.schema("public").from("workspaces")
    .select("better_auth_organization_id")
    .in("better_auth_organization_id", organizationIds)
    .eq("status", "active")
    .is("archived_at", null);
  if (error) throw error;
  const activeOrganizationIds = new Set(
    (workspaces ?? []).map((workspace: { better_auth_organization_id?: unknown }) =>
      workspace.better_auth_organization_id
    ),
  );
  return rows.filter((row) => row !== null && typeof row === "object" &&
    activeOrganizationIds.has((row as Record<string, unknown>)[organizationField]));
};

export const isActiveBetterAuthOrganizationMember = async (
  dataClient: ReturnType<typeof createBetterAuthDataClient>,
  betterAuthUserId: string,
  organizationId: string,
) => {
  const { data: profile, error: profileError } = await dataClient.schema(
    "public",
  )
    .from("profiles")
    .select("workspace_id")
    .eq("better_auth_user_id", betterAuthUserId)
    .eq("is_active", true)
    .is("deleted_at", null)
    .maybeSingle();
  if (profileError) throw profileError;
  if (!profile?.workspace_id) return false;

  const { data: workspace, error: workspaceError } = await dataClient.schema(
    "public",
  )
    .from("workspaces")
    .select("better_auth_organization_id,status,archived_at")
    .eq("id", profile.workspace_id)
    .maybeSingle();
  if (workspaceError) throw workspaceError;
  if (
    workspace?.better_auth_organization_id !== organizationId ||
    workspace.status !== "active" ||
    workspace.archived_at
  ) {
    return false;
  }

  const { data: member, error: memberError } = await dataClient.schema(
    "better_auth",
  )
    .from("member")
    .select("id")
    .eq("userId", betterAuthUserId)
    .eq("organizationId", organizationId)
    .maybeSingle();
  if (memberError) throw memberError;
  return !!member?.id;
};

const ensureBetterAuthOrganizationAdminMembership = async (
  dataClient: ReturnType<typeof createBetterAuthDataClient>,
  betterAuthUserId: string,
  organizationId: string,
) => {
  const { data: member, error } = await dataClient.schema("better_auth").from("member")
    .select("id,role")
    .eq("userId", betterAuthUserId)
    .eq("organizationId", organizationId)
    .maybeSingle();
  if (error) throw error;
  if (!member?.id || typeof member.role !== "string") {
    throw new APIError("FORBIDDEN");
  }

  // Better Auth's SSO plugin only treats the built-in `owner` and `admin`
  // membership roles as organization admins. ItemTraxx's `workspace_admin`
  // profile role is authoritative, and has the same organization permissions.
  if (member.role.split(",").some((role: string) => ["owner", "admin"].includes(role.trim()))) return;
  const { error: updateError } = await dataClient.schema("better_auth").from("member")
    .update({ role: "admin" })
    .eq("id", member.id)
    .eq("role", member.role);
  if (updateError) throw updateError;
};

const hasSsoSessionGrant = async (
  dataClient: ReturnType<typeof createBetterAuthDataClient>,
  actor: SsoActor,
  sessionId: string,
) => {
  const { data, error } = await dataClient.schema("public")
    .from("privileged_session_stepups")
    .select("id")
    .eq("user_id", actor.profileId)
    .eq("role_scope", actor.role)
    .eq("binding_key", `session:${sessionId}`)
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return !!data?.id;
};

const SUPER_ADMIN_ACTION_CONFIRMATION_SOURCE = "super_admin_settings_password";
const SUPER_ADMIN_ACTION_CONFIRMATION_WINDOW_MS = 5 * 60 * 1000;
const AUTH_TIMESTAMP_CLOCK_SKEW_MS = 30 * 1000;
const PASSKEY_FRESH_SESSION_WINDOW_MS = 5 * 60 * 1000;
const PASSKEY_ENROLLMENT_PATHS = new Set([
  "/passkey/generate-register-options",
  "/passkey/verify-registration",
]);

export const isBetterAuthPasskeyEnrollmentPath = (path: string) =>
  PASSKEY_ENROLLMENT_PATHS.has(path);

// Better Auth's global admin plugin exposes impersonation, password-set,
// role-set and user-removal routes that authorize from the Better Auth user
// role alone. ItemTraxx performs every one of those operations through the
// super-admin edge functions, which require a live registered session, a fresh
// step-up and an audit record. The SPA never calls the plugin routes, so they
// are closed to every caller rather than left as an unaudited second path.
export const isBlockedBetterAuthAdminPath = (path: string) =>
  path === "/admin" || path.startsWith("/admin/");

export const isFreshActionConfirmationTimestamp = (
  updatedAt: unknown,
  nowMs: number = Date.now(),
) => {
  if (typeof updatedAt !== "string") return false;
  const updatedAtMs = Date.parse(updatedAt);
  if (!Number.isFinite(updatedAtMs)) return false;
  const ageMs = nowMs - updatedAtMs;
  return ageMs >= -AUTH_TIMESTAMP_CLOCK_SKEW_MS &&
    ageMs <= SUPER_ADMIN_ACTION_CONFIRMATION_WINDOW_MS;
};

export const isFreshPasskeySessionTimestamp = (
  createdAt: unknown,
  nowMs: number = Date.now(),
) => {
  const createdAtMs = createdAt instanceof Date
    ? createdAt.getTime()
    : typeof createdAt === "string"
    ? Date.parse(createdAt)
    : Number.NaN;
  if (!Number.isFinite(createdAtMs)) return false;
  const ageMs = nowMs - createdAtMs;
  return ageMs >= -AUTH_TIMESTAMP_CLOCK_SKEW_MS &&
    ageMs <= PASSKEY_FRESH_SESSION_WINDOW_MS;
};

export const hasRecentSuperAdminPasswordConfirmation = async (
  dataClient: ReturnType<typeof createBetterAuthDataClient>,
  profileId: string,
  sessionId: string,
  nowMs: number = Date.now(),
) => {
  const { data, error } = await dataClient.schema("public")
    .from("privileged_session_stepups")
    .select("updated_at,issued_by")
    .eq("user_id", profileId)
    .eq("role_scope", "super_admin")
    .eq("binding_key", `session:${sessionId}`)
    .eq("issued_by", SUPER_ADMIN_ACTION_CONFIRMATION_SOURCE)
    .maybeSingle();
  if (error) throw error;
  return data?.issued_by === SUPER_ADMIN_ACTION_CONFIRMATION_SOURCE &&
    isFreshActionConfirmationTimestamp(data?.updated_at, nowMs);
};

const hasRevokedSsoSession = async (
  dataClient: ReturnType<typeof createBetterAuthDataClient>,
  actor: SsoActor,
  sessionId: string,
) => {
  const table = actor.role === "super_admin" ? "super_admin_sessions" : "account_sessions";
  let query = dataClient.schema("public").from(table).select("id")
    .eq("profile_id", actor.profileId)
    .eq("auth_session_id", sessionId);
  if (actor.role !== "super_admin" && actor.workspaceId) {
    query = query.eq("workspace_id", actor.workspaceId);
  }
  const { data, error } = await query.not("revoked_at", "is", null).limit(1).maybeSingle();
  if (error) throw error;
  return !!data?.id;
};

const isSsoSessionAuthorized = async (
  dataClient: ReturnType<typeof createBetterAuthDataClient>,
  session: BetterAuthSessionLike,
) => {
  const betterAuthUserId = session.user?.id?.trim();
  const sessionId = session.session?.id?.trim();
  if (!betterAuthUserId || !sessionId) return false;
  const actor = await resolveSsoActor(dataClient, betterAuthUserId);
  if (!actor || !["workspace_admin", "super_admin"].includes(actor.role)) return false;
  if (
    actor.role === "workspace_admin" &&
    (actor.workspaceStatus !== "active" || actor.workspaceArchivedAt !== null)
  ) return false;
  if (await hasRevokedSsoSession(dataClient, actor, sessionId)) return false;
  return await hasSsoSessionGrant(dataClient, actor, sessionId);
};

export const getBetterAuth = (rawEnv: Env) => {
  const env = rawEnv as BetterAuthEnv;
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const supabaseUrl = env.SUPABASE_URL?.trim();
  if (!serviceRoleKey || !supabaseUrl) throw new Error("Better Auth Data API configuration is missing");
  const turnstile = getTurnstileConfig(env);
  const signingKeyId = parseJwk(
    env.BETTER_AUTH_JWT_PRIVATE_JWK,
    "BETTER_AUTH_JWT_PRIVATE_JWK",
  ).kid;
  if (!signingKeyId) throw new Error("BETTER_AUTH_JWT_PRIVATE_JWK must include kid");
  const cacheKey = `${supabaseUrl}|${serviceRoleKey.slice(-8)}|${env.BETTER_AUTH_URL}|${env.BETTER_AUTH_JWT_ISSUER}|${env.BETTER_AUTH_JWT_PRIVATE_JWK}|${JSON.stringify(turnstile)}`;
  if (cachedAuth && cachedKey === cacheKey) return cachedAuth;

  const dataClient = createBetterAuthDataClient(supabaseUrl, serviceRoleKey);
  cachedDataClient = dataClient;
  const configuredUrl = new URL(env.BETTER_AUTH_URL);
  // Secure cookies follow the configured protocol, not the hostname, so
  // preview deploys and custom subdomains keep the flag. Anything non-HTTPS
  // outside localhost is a misconfiguration and worth a loud error.
  const useSecureCookies = configuredUrl.protocol === "https:";
  if (
    !useSecureCookies &&
    configuredUrl.hostname !== "localhost" &&
    configuredUrl.hostname !== "127.0.0.1" &&
    configuredUrl.hostname !== "[::1]"
  ) {
    console.error(
      `BETTER_AUTH_URL (${env.BETTER_AUTH_URL}) is not HTTPS; Better Auth session cookies will be set without the Secure flag.`,
    );
  }
  const passkeyOrigins = parseCsv(env.BETTER_AUTH_PASSKEY_ORIGIN);
  cachedAuth = betterAuth({
    appName: "ItemTraxx",
    database: supabaseBetterAuthAdapter(dataClient),
    baseURL: env.BETTER_AUTH_URL,
    basePath: "/api/auth",
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: parseCsv(env.BETTER_AUTH_TRUSTED_ORIGINS),
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 12,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }, request) =>
        sendPasswordResetEmail({ env, user, url, request }),
    },
    session: {
      expiresIn: SESSION_ROLLING_EXPIRES_IN_SECONDS,
      updateAge: SESSION_UPDATE_AGE_SECONDS,
      freshAge: 0, // An active session should not trigger periodic re-authentication.
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => applySessionUpdateLifetimeCap(session, session.createdAt),
          after: async (session) => {
            try {
              const { data: profile, error: profileError } = await dataClient
                .schema("public")
                .from("profiles")
                .select("id,better_auth_user_id,workspace_id,role,is_active,deleted_at")
                .eq("better_auth_user_id", session.userId)
                .maybeSingle();
              if (profileError) throw profileError;
              if (!profile) return;

              const auditRecord = buildAdminLoginAuditRecord(profile, session);
              if (!auditRecord) return;

              const { error: auditError } = await dataClient
                .schema("public")
                .from("admin_audit_logs")
                .insert(auditRecord);
              if (auditError) throw auditError;
            } catch (error) {
              console.error("Better Auth admin login audit write failed", {
                user_id: session.userId,
                session_id: session.id,
                error,
              });
            }
          },
        },
        update: {
          before: async (sessionUpdate, context) =>
            applySessionUpdateLifetimeCap(
              sessionUpdate,
              context?.context?.session?.session?.createdAt,
            ),
        },
      },
    },
    advanced: {
      useSecureCookies,
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      // Authentication requests always target the configured Better Auth
      // origin; a host-only cookie avoids exposing the bearer session to
      // unrelated sibling subdomains.
      crossSubDomainCookies: { enabled: false },
      database: { generateId: () => crypto.randomUUID() },
    },
    onAPIError: {
      errorURL: "https://itemtraxx.com/login",
    },
    hooks: {
      before: createAuthMiddleware(async (context) => {
          if (isBlockedBetterAuthAdminPath(context.path)) {
            throw new APIError("FORBIDDEN", {
              message: "User administration is managed from the ItemTraxx console.",
            });
          }
          if (isBetterAuthPasskeyEnrollmentPath(context.path)) {
            const session = await getSessionFromCtx(context);
            if (!session?.user?.id || !session.session?.id) {
              throw new APIError("UNAUTHORIZED");
            }
            if (!await isActiveLinkedBetterAuthProfile(dataClient, session.user.id)) {
              throw new APIError("FORBIDDEN");
            }
            const actor = await resolveSsoActor(dataClient, session.user.id);
            if (!actor || await hasRevokedSsoSession(dataClient, actor, session.session.id)) {
              throw new APIError("FORBIDDEN");
            }
            if (actor?.role === "super_admin") {
              if (!await hasRecentSuperAdminPasswordConfirmation(
                dataClient,
                actor.profileId,
                session.session.id,
              )) {
                throw new APIError("FORBIDDEN", {
                  message: "Confirm your current password before registering a passkey.",
                });
              }
            } else if (!isFreshPasskeySessionTimestamp(session.session.createdAt)) {
              throw new APIError("FORBIDDEN", {
                message: "Sign in again before registering a passkey.",
              });
            }
          }
          // Better Auth's organization plugin authorizes from Better Auth
          // memberships. Keep those routes bound to the current ItemTraxx
          // account lifecycle state as well. (Admin plugin routes are closed
          // above.)
          if (context.path.startsWith("/organization/")) {
            const session = await getSessionFromCtx(context);
            if (!session?.user?.id) throw new APIError("UNAUTHORIZED");
            if (!await isActiveLinkedBetterAuthProfile(dataClient, session.user.id)) {
              throw new APIError("FORBIDDEN");
            }
            const actor = await resolveSsoActor(dataClient, session.user.id);
            if (!actor || !session.session?.id ||
              await hasRevokedSsoSession(dataClient, actor, session.session.id)) {
              throw new APIError("FORBIDDEN");
            }
            if (context.path.startsWith("/organization/")) {
              if (isBlockedBetterAuthOrganizationMemberManagement(context.path, actor.role)) {
                throw new APIError("FORBIDDEN", {
                  message: "Workspace members are managed from the ItemTraxx admin console.",
                });
              }
              const clearingActiveOrganization = context.path === "/organization/set-active" &&
                context.body?.organizationId === null;
              if (
                !clearingActiveOrganization &&
                !isActiveBetterAuthOrganizationActor(actor)
              ) {
                throw new APIError("FORBIDDEN", {
                  message: "Organization operations are unavailable for this workspace.",
                });
              }
              if (
                !await isActiveBetterAuthOrganizationMutation(
                  dataClient,
                  context.path,
                  context.body,
                  session.session.activeOrganizationId,
                  actor.organizationId,
                  actor.role,
                ) ||
                !await isActiveBetterAuthOrganizationRead(
                  dataClient,
                  context.path,
                  context.query,
                  session.session.activeOrganizationId,
                  actor.organizationId,
                  actor.role,
                  context.body,
                )
              ) {
                throw new APIError("FORBIDDEN", {
                  message: "Organization operations are unavailable for this workspace.",
                });
              }
            }
          }
          if (context.path === "/organization/update") {
            const session = await getSessionFromCtx(context);
            if (!session) throw new APIError("UNAUTHORIZED");
            const organizationId = typeof context.body?.organizationId === "string"
              ? context.body.organizationId
              : null;
            if (!organizationId) {
              throw new APIError("BAD_REQUEST", {
                message: "An organization ID is required to update organization settings.",
              });
            }
            const { data: member, error: memberError } = await dataClient.schema("better_auth")
              .from("member")
              .select("role")
              .eq("userId", session.user.id)
              .eq("organizationId", organizationId)
              .maybeSingle();
            if (memberError) throw memberError;
            if (!member || !["workspace_admin", "admin"].includes(member.role)) {
              throw new APIError("FORBIDDEN");
            }
            const { data: workspace, error } = await dataClient.schema("public")
              .from("workspaces")
              .select("status,archived_at")
              .eq("better_auth_organization_id", organizationId)
              .maybeSingle();
            if (error) throw error;
            if (!workspace || workspace.status !== "active" || workspace.archived_at) {
              throw new APIError("FORBIDDEN", {
                message: "Organization settings are unavailable for this workspace.",
              });
            }
            return;
          }
          if (!["/sso/providers", "/sso/get-provider", "/sso/register", "/sso/update-provider", "/sso/delete-provider", "/sso/verify-domain", "/sso/request-domain-verification"].includes(context.path)) return;
          const session = await getSessionFromCtx(context);
          if (!session) throw new APIError("UNAUTHORIZED");
          const authorized = await isSsoSessionAuthorized(dataClient, session as BetterAuthSessionLike);
          if (!authorized) {
            throw new APIError("FORBIDDEN");
          }
          const actor = await resolveSsoActor(dataClient, session.user.id);
          // Platform oversight uses the redacted ItemTraxx endpoint exclusively.
          if (!actor || !canConfigureSso(actor)) throw new APIError("FORBIDDEN");
          if (context.path === "/sso/providers" || context.path === "/sso/get-provider") return;
          let targetOrganizationId = typeof context.body?.organizationId === "string"
            ? context.body.organizationId
            : null;
          if (!targetOrganizationId && typeof context.body?.providerId === "string") {
            const { data: provider, error } = await dataClient.schema("better_auth").from("ssoProvider")
              .select("organizationId").eq("providerId", context.body.providerId).maybeSingle();
            if (error) throw error;
            targetOrganizationId = provider?.organizationId ?? null;
          }
          if (!targetOrganizationId) throw new APIError("BAD_REQUEST", { message: "An ItemTraxx workspace organization is required" });
          if (targetOrganizationId !== actor.organizationId) {
            throw new APIError("FORBIDDEN");
          }
          if (context.path === "/sso/register") {
            await ensureBetterAuthOrganizationAdminMembership(dataClient, session.user.id, targetOrganizationId);
            context.body.organizationId = targetOrganizationId;
          }
        }),
      after: createAuthMiddleware(async (context) => {
        if (
          !["/organization/list", "/organization/list-user-invitations"].includes(context.path) ||
          !Array.isArray(context.context.returned)
        ) return;
        const session = await getSessionFromCtx(context);
        if (!session?.user?.id) throw new APIError("UNAUTHORIZED");
        const actor = await resolveSsoActor(dataClient, session.user.id);
        if (!actor || !isActiveBetterAuthOrganizationActor(actor)) {
          throw new APIError("FORBIDDEN");
        }
        const filteredRows = await filterActiveBetterAuthOrganizationRows(
          dataClient,
          context.path,
          context.context.returned,
          actor.organizationId,
          actor.role,
        );
        return context.json(filteredRows);
      }),
    },
    plugins: [
      organization({
        ac: organizationAccess,
        roles: organizationRoles,
        allowUserToCreateOrganization: false,
        creatorRole: "admin",
        organizationHooks: {
          beforeUpdateOrganization: async ({ organization }) => {
            // Slugs determine workspace hostnames and stay managed outside
            // organization settings for every organization member.
            if ("slug" in organization) {
              throw new APIError("FORBIDDEN", {
                message: "Organization slugs are managed separately.",
              });
            }
          },
        },
      }),
      admin({
        ac: globalAccess,
        roles: globalRoles,
        defaultRole: "user",
        adminRoles: ["super_admin"],
        allowImpersonatingAdmins: false,
      }),
      passkey({
        rpID: env.BETTER_AUTH_PASSKEY_RP_ID,
        rpName: "ItemTraxx",
        origin: passkeyOrigins.length === 1 ? passkeyOrigins[0] : passkeyOrigins,
        authentication: {
          afterVerification: async ({ ctx, clientData }) => {
            await recordPasskeyUsage({
              adapter: ctx.context.adapter,
              logger: ctx.context.logger,
              credentialId: clientData.id,
            });
          },
        },
      }),
      passkeyUsagePlugin,
      twoFactor({ issuer: "ItemTraxx", skipVerificationOnEnable: false }),
      sentinel({ apiKey: env.BETTER_AUTH_API_KEY }),
      sso({
        domainVerification: { enabled: true },
        organizationProvisioning: {
          disabled: false,
          defaultRole: "member",
          getRole: async ({ user, provider }) => {
            if (!provider.organizationId) throw new Error("SSO provider is not linked to an ItemTraxx workspace");
            const { data: existing, error } = await dataClient.schema("public").from("profiles")
              .select("workspace_id")
              .eq("better_auth_user_id", user.id).maybeSingle();
            if (error) throw error;
            const existingWorkspace = existing?.workspace_id
              ? await getSsoWorkspace(dataClient, existing.workspace_id)
              : null;
            if (existing && existingWorkspace?.better_auth_organization_id !== provider.organizationId) {
              throw new Error("SSO identity is already assigned to another ItemTraxx workspace");
            }
            return "member";
          },
        },
        provisionUser: async ({ user, provider }) => {
          if (!provider.organizationId) throw new Error("SSO provider is not linked to an ItemTraxx workspace");
          const { data: workspace, error: workspaceError } = await dataClient.schema("public").from("workspaces")
            .select("id").eq("better_auth_organization_id", provider.organizationId).eq("status", "active").is("archived_at", null).maybeSingle();
          if (workspaceError) throw workspaceError;
          if (!workspace?.id) throw new Error("SSO workspace is unavailable");
          const { data: existing, error: existingError } = await dataClient.schema("public").from("profiles")
            .select("workspace_id,role,is_active,deleted_at").eq("better_auth_user_id", user.id).maybeSingle();
          if (existingError) throw existingError;
          if (
            existing &&
            (existing.workspace_id !== workspace.id || existing.role !== "tenant_account")
          ) {
            throw new Error("SSO identity is already assigned to a different ItemTraxx security boundary");
          }
          if (existing && (existing.is_active === false || existing.deleted_at != null)) {
            throw new Error("SSO account is inactive");
          }
          if (existing) {
            const { error } = await dataClient.schema("public").from("profiles").update({ auth_email: user.email })
              .eq("better_auth_user_id", user.id).eq("workspace_id", workspace.id).eq("role", "tenant_account").is("deleted_at", null);
            if (error) throw error;
          } else {
            const { error } = await dataClient.schema("public").from("profiles").insert({
              id: crypto.randomUUID(), better_auth_user_id: user.id, workspace_id: workspace.id,
              auth_email: user.email, role: "tenant_account", is_active: true,
            });
            if (error) throw error;
          }
        },
        saml: {
          enableInResponseToValidation: true,
          // Cloudflare's SaaS App Launcher and some other enterprise portals
          // send IdP-initiated responses without InResponseTo. Accept those
          // while continuing to validate correlation whenever it is present.
          allowIdpInitiated: true,
          // Existing SAML providers may not have a provider-level callback yet.
          // Return their successful/error redirects to the frontend, not the
          // Better Auth Worker origin.
          idpInitiatedCallbackUrl: "https://itemtraxx.com/",
          clockSkew: 60_000,
          requireTimestamps: true,
          algorithms: { onDeprecated: "reject" },
        },
      }),
      jwt({
        jwks: {
          remoteUrl: `${env.BETTER_AUTH_URL}/api/auth/.well-known/jwks.json`,
          keyPairConfig: { alg: "ES256" },
        },
        jwt: {
          issuer: env.BETTER_AUTH_JWT_ISSUER,
          audience: env.BETTER_AUTH_JWT_AUDIENCE,
          expirationTime: "5m",
          definePayload: ({ user, session }) => ({
            role: "authenticated",
            email: user.email,
            session_id: session.id,
            aal: "aal1",
            amr: [{ method: "session", timestamp: Math.floor(new Date(session.createdAt).getTime() / 1000) }],
          }),
          getSubject: async ({ user }) => {
            const { data: result, error } = await dataClient.schema("public").from("profiles")
              .select("id").eq("better_auth_user_id", user.id).eq("is_active", true).is("deleted_at", null).maybeSingle();
            if (error) throw error;
            const profileId = result?.id;
            if (!profileId) throw new Error("Better Auth user is not linked to an active ItemTraxx profile");
            return profileId;
          },
          sign: (payload, header) => signSupabaseJwt(env, payload, header),
        },
      }),
      ...(turnstile ? [captcha({
        provider: "cloudflare-turnstile",
        secretKey: turnstile.secret,
        endpoints: ["/sign-in/email", "/request-password-reset"],
        expectedAction: "auth",
        allowedHostnames: turnstile.allowedHostnames,
      })] : []),
      ...(env.BETTER_AUTH_API_KEY ? [dash({ apiKey: env.BETTER_AUTH_API_KEY })] : []),
    ],
  });
  cachedKey = cacheKey;
  return cachedAuth;
};

const parseStoredJson = (value: string | null) => {
  if (!value) return null;
  try { return JSON.parse(value) as Record<string, unknown>; } catch { return null; }
};

export const sanitizeSsoProvider = (row: {
  providerId: string;
  issuer: string;
  domain: string;
  domainVerified: boolean;
  organizationId: string | null;
  oidcConfig: string | null;
  samlConfig: string | null;
}) => {
  const samlConfig = parseStoredJson(row.samlConfig);
  return {
    providerId: row.providerId,
    issuer: row.issuer,
    domain: row.domain,
    domainVerified: row.domainVerified,
    organizationId: row.organizationId,
    // The UI only needs protocol presence. Never send client secrets, signing
    // keys, certificates, or other provider configuration to the browser.
    oidcConfig: parseStoredJson(row.oidcConfig) ? {} : null,
    // The workspace settings page uses this non-secret URL to determine
    // whether a legacy SAML provider needs its callback initialized.
    samlConfig: samlConfig ? (
      typeof samlConfig.idpInitiatedCallbackUrl === "string"
        ? { idpInitiatedCallbackUrl: samlConfig.idpInitiatedCallbackUrl }
        : {}
    ) : null,
  };
};

export const canConfigureSso = (actor: Pick<SsoActor, "role" | "organizationId">) =>
  actor.role === "workspace_admin" && !!actor.organizationId;

type OversightProvider = {
  organizationId: string | null;
  domainVerified: boolean;
  protocol: "SAML 2.0" | "OpenID Connect";
};

export const summarizeSso = (
  workspaces: { id: string; name: string; better_auth_organization_id: string | null }[],
  providers: OversightProvider[],
) => {
  const groups = new Map<string, { protocol: string; verified: boolean }[]>();
  for (const row of providers) {
    if (!row.organizationId) continue;
    const connections = groups.get(row.organizationId) ?? [];
    connections.push({
      protocol: row.protocol,
      verified: row.domainVerified === true,
    });
    groups.set(row.organizationId, connections);
  }
  return workspaces.flatMap(row => {
    const connections = groups.get(row.better_auth_organization_id ?? "");
    return connections ? [{ id: row.id, name: row.name, connections }] : [];
  });
};

export const handleSsoManagementRequest = async (request: Request, rawEnv: Env) => {
  const auth = getBetterAuth(rawEnv);
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session?.user || !cachedDataClient) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const actor = await resolveSsoActor(cachedDataClient, session.user.id);
  const authorized = actor && await isSsoSessionAuthorized(cachedDataClient, session as BetterAuthSessionLike);
  if (!actor || !authorized) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }
  if (actor.role === "super_admin" && request.method === "GET") {
    const client = cachedDataClient;
    const providers: OversightProvider[] = [];
    const workspaces: { id: string; name: string; better_auth_organization_id: string | null }[] = [];
    // Page both lists to avoid silently truncating the directory at the API row limit.
    const size = 250;
    // Filter on config presence so credentials never leave the database for oversight.
    for (const protocol of ["SAML 2.0", "OpenID Connect"] as const) {
      for (let start = 0;; start += size) {
        const { data, error } = await client.schema("better_auth").from("ssoProvider")
          .select("organizationId,domainVerified").not("organizationId", "is", null)
          .or(protocol === "SAML 2.0" ? "samlConfig.not.is.null" : "and(samlConfig.is.null,oidcConfig.not.is.null)")
          .order("providerId").range(start, start + size - 1);
        if (error) throw error;
        for (const row of data ?? []) providers.push({ ...row, protocol });
        if (!data || data.length < size) break;
      }
    }
    while (providers.length) {
      const { data, error } = await client.schema("public").from("workspaces")
        .select("id,name,better_auth_organization_id").is("archived_at", null)
        .not("better_auth_organization_id", "is", null).order("name").order("id")
        .range(workspaces.length, workspaces.length + size - 1);
      if (error) throw error;
      workspaces.push(...(data ?? []));
      if (!data || data.length < size) break;
    }
    return Response.json({ oversight: summarizeSso(workspaces, providers) }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  }
  const url = new URL(request.url);
  const requestedOrganizationId = url.searchParams.get("organizationId");
  if (!canConfigureSso(actor) || (requestedOrganizationId && requestedOrganizationId !== actor.organizationId)) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }
  if (request.method === "GET") {
    const { data, error } = await cachedDataClient.schema("better_auth").from("ssoProvider")
      .select("providerId,issuer,domain,domainVerified,organizationId,oidcConfig,samlConfig")
      .eq("organizationId", actor.organizationId).order("domain").order("providerId");
    if (error) throw error;
    return Response.json({ organizationId: actor.organizationId, workspaces: [], providers: (data ?? []).map(sanitizeSsoProvider) });
  }
  if (request.method === "DELETE") {
    const providerId = url.searchParams.get("providerId");
    if (!providerId) return Response.json({ error: "providerId is required" }, { status: 400 });
    const { data: target, error } = await cachedDataClient.schema("better_auth").from("ssoProvider")
      .select("organizationId").eq("providerId", providerId).maybeSingle();
    if (error) throw error;
    if (!target) return Response.json({ error: "Not found" }, { status: 404 });
    if (target.organizationId !== actor.organizationId) {
      return Response.json({ error: "Forbidden" }, { status: 403 });
    }
    const { error: deleteError } = await cachedDataClient.schema("better_auth").from("ssoProvider").delete().eq("providerId", providerId).eq("organizationId", actor.organizationId);
    if (deleteError) throw deleteError;
    return Response.json({ success: true });
  }
  return Response.json({ error: "Method not allowed" }, { status: 405 });
};

const constantTimeSecretMatches = async (provided: string, expected: string) => {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(expected), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const [left, right] = await Promise.all([
    crypto.subtle.sign("HMAC", key, encoder.encode(provided)),
    crypto.subtle.sign("HMAC", key, encoder.encode(expected)),
  ]);
  const a = new Uint8Array(left), b = new Uint8Array(right);
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let index = 0; index < a.length; index += 1) {
    mismatch |= a[index]! ^ b[index]!;
  }
  return mismatch === 0;
};

const resolveAccountFlowURL = (
  env: BetterAuthEnv,
  requested: unknown,
  path: "/accept-invitation" | "/account/email-change",
  step?: "approve" | "verify",
) => {
  if (typeof requested !== "string") throw new Error("Invalid account email URL");
  const url = new URL(requested);
  if (
    !parseCsv(env.BETTER_AUTH_TRUSTED_ORIGINS).includes(url.origin) ||
    url.pathname !== path || url.search
  ) {
    throw new Error("Invalid account email URL");
  }
  const fragment = new URLSearchParams(url.hash.startsWith("#")
    ? url.hash.slice(1)
    : url.hash);
  const expectedKeys = step ? ["step", "token"] : ["token"];
  const actualKeys = Array.from(fragment.keys()).sort();
  if (
    actualKeys.length !== expectedKeys.length ||
    actualKeys.some((key, index) => key !== [...expectedKeys].sort()[index]) ||
    !/^[0-9a-f]{64}$/.test(fragment.get("token") ?? "") ||
    (step && fragment.get("step") !== step)
  ) {
    throw new Error("Invalid account email URL");
  }
  return url.toString();
};

const ORGANIZATION_LOGO_PREFIX = "organization-logos";
const ORGANIZATION_LOGO_MAX_BYTES = 2 * 1024 * 1024;
const ORGANIZATION_LOGO_TYPES = {
  "image/png": { extension: "png" },
  "image/jpeg": { extension: "jpg" },
  "image/webp": { extension: "webp" },
} as const;

export const organizationLogoObjectPath = (organizationId: string) =>
  `${ORGANIZATION_LOGO_PREFIX}/${organizationId}/logo-current`;

const readRequestBodyWithLimit = async (request: Request, maxBytes: number) => {
  const reader = request.body?.getReader();
  if (!reader) return { body: new Uint8Array(), tooLarge: false };

  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return { body: null, tooLarge: true };
    }
    chunks.push(value);
  }

  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { body, tooLarge: false };
};

const hasSupportedImageSignature = (contentType: keyof typeof ORGANIZATION_LOGO_TYPES, bytes: Uint8Array) => {
  if (contentType === "image/png") {
    return bytes.length >= 8 &&
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  }
  if (contentType === "image/jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  return bytes.length >= 12 &&
    String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP";
};

export const handleOrganizationLogoUpload = async (
  request: Request,
  rawEnv: Env,
  organizationId: string,
) => {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(organizationId)) {
    return Response.json({ error: "Invalid organization" }, { status: 400 });
  }

  const env = rawEnv as BetterAuthEnv;
  if (!env.ORGANIZATION_LOGOS) {
    return Response.json({ error: "Logo storage is unavailable" }, { status: 503 });
  }

  const auth = getBetterAuth(env);
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session?.user || !session.session?.id || !cachedDataClient) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!await isActiveLinkedBetterAuthProfile(cachedDataClient, session.user.id)) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }
  const actor = await resolveSsoActor(cachedDataClient, session.user.id);
  if (!actor || await hasRevokedSsoSession(cachedDataClient, actor, session.session.id)) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  const { data: member, error: memberError } = await cachedDataClient
    .schema("better_auth")
    .from("member")
    .select("role")
    .eq("userId", session.user.id)
    .eq("organizationId", organizationId)
    .maybeSingle();
  if (memberError) throw memberError;
  if (!member || !["workspace_admin", "admin"].includes(member.role)) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  const { data: workspace, error: workspaceError } = await cachedDataClient
    .schema("public")
    .from("workspaces")
    .select("id,status,archived_at")
    .eq("better_auth_organization_id", organizationId)
    .maybeSingle();
  if (workspaceError) throw workspaceError;
  if (!workspace || workspace.status !== "active" || workspace.archived_at) {
    return Response.json({ error: "Workspace is unavailable" }, { status: 403 });
  }

  const contentType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (!contentType || !Object.prototype.hasOwnProperty.call(ORGANIZATION_LOGO_TYPES, contentType)) {
    return Response.json({ error: "Choose a PNG, JPEG, or WebP image." }, { status: 415 });
  }
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > ORGANIZATION_LOGO_MAX_BYTES) {
    return Response.json({ error: "Logo images must be 2 MB or smaller." }, { status: 413 });
  }
  const { body, tooLarge } = await readRequestBodyWithLimit(request, ORGANIZATION_LOGO_MAX_BYTES);
  if (tooLarge) {
    return Response.json({ error: "Logo images must be 2 MB or smaller." }, { status: 413 });
  }
  if (!body?.length || !hasSupportedImageSignature(contentType as keyof typeof ORGANIZATION_LOGO_TYPES, body)) {
    return Response.json({ error: "The selected file is not a supported image." }, { status: 400 });
  }

  // One current object per organization prevents each replacement upload from
  // leaving another uniquely named R2 object behind.
  const fileName = "logo-current";
  const objectPath = organizationLogoObjectPath(organizationId);
  try {
    await env.ORGANIZATION_LOGOS.put(objectPath, body, {
      httpMetadata: {
        contentType,
        contentDisposition: "inline",
        cacheControl: "private, max-age=300",
      },
      customMetadata: { organizationId },
    });
  } catch (error) {
    console.error("Organization logo upload failed", error);
    return Response.json({ error: "Unable to save the organization logo." }, { status: 502 });
  }

  const logoUrl = `${trimTrailingSlash(env.BETTER_AUTH_URL)}/api/organization/${organizationId}/logo/${fileName}?v=${crypto.randomUUID()}`;
  return Response.json({ logoUrl }, { headers: { "Cache-Control": "no-store" } });
};

export const handleOrganizationLogoRead = async (
  request: Request,
  rawEnv: Env,
  organizationId: string,
  fileName: string,
) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      organizationId,
    ) ||
    !(fileName === "logo-current" ||
      /^logo-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$/i
        .test(fileName))
  ) {
    return Response.json({ error: "Invalid organization logo" }, {
      status: 400,
    });
  }
  const bucket = rawEnv.ORGANIZATION_LOGOS;
  if (!bucket) {
    return Response.json({ error: "Logo storage is unavailable" }, {
      status: 503,
    });
  }

  const env = rawEnv as BetterAuthEnv;
  const auth = getBetterAuth(env);
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session?.user?.id || !session.session?.id || !cachedDataClient) {
    return Response.json({ error: "Unauthorized" }, {
      status: 401,
      headers: { "Cache-Control": "no-store" },
    });
  }
  const actor = await resolveSsoActor(cachedDataClient, session.user.id);
  if (
    !actor ||
    await hasRevokedSsoSession(cachedDataClient, actor, session.session.id) ||
    !await isActiveBetterAuthOrganizationMember(
      cachedDataClient,
      session.user.id,
      organizationId,
    )
  ) {
    return Response.json({ error: "Forbidden" }, {
      status: 403,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const object = await bucket.get(
    fileName === "logo-current"
      ? organizationLogoObjectPath(organizationId)
      : `${ORGANIZATION_LOGO_PREFIX}/${organizationId}/${fileName}`,
  );
  if (!object) return new Response(null, { status: 404 });

  const headers = new Headers({
    "Content-Type": object.httpMetadata?.contentType ??
      "application/octet-stream",
    "Content-Disposition": "inline",
    "Cache-Control": "no-store",
    "Cross-Origin-Resource-Policy": "same-site",
    "X-Content-Type-Options": "nosniff",
  });
  if (object.httpEtag) headers.set("ETag", object.httpEtag);
  return new Response(request.method === "HEAD" ? null : object.body, {
    status: 200,
    headers,
  });
};

export const handleInternalAuthAdminRequest = async (request: Request, rawEnv: Env) => {
  const env = rawEnv as BetterAuthEnv;
  if (!env.ITX_INTERNAL_AUTH_SECRET) return Response.json({ error: "Unavailable" }, { status: 503 });
  const provided = request.headers.get("x-itx-internal-auth") ?? "";
  if (!provided || !await constantTimeSecretMatches(provided, env.ITX_INTERNAL_AUTH_SECRET)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  getBetterAuth(env);
  if (!cachedDataClient) return Response.json({ error: "Unavailable" }, { status: 503 });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const action = typeof body?.action === "string" ? body.action : "";
  const profileId = typeof body?.profileId === "string" ? body.profileId : "";
  try {
    if (action === "send_workspace_account_invitation") {
      const to = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
      const organizationName = typeof body?.organizationName === "string"
        ? body.organizationName.trim()
        : "";
      if (
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) ||
        !organizationName
      ) {
        return Response.json({ error: "Invalid request" }, { status: 400 });
      }
      await sendAccountEmail(env, {
        kind: "workspace-account-invitation",
        recipientName: typeof body?.recipientName==="string"?body.recipientName.trim().slice(0,100):undefined,
        to,
        url: resolveAccountFlowURL(env, body?.url, "/accept-invitation"),
        organizationName,
      });
      return Response.json({ success: true });
    }
    if (action === "send_email_change_approval") {
      const to = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
      const newEmail = typeof body?.newEmail === "string" ? body.newEmail.trim().toLowerCase() : "";
      if (
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)
      ) return Response.json({ error: "Invalid request" }, { status: 400 });
      await sendAccountEmail(env, {
        kind: "email-change-approval",
        to,
        newEmail,
        url: resolveAccountFlowURL(env, body?.url, "/account/email-change", "approve"),
      });
      return Response.json({ success: true });
    }
    if (action === "send_email_change_verification") {
      const to = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
        return Response.json({ error: "Invalid request" }, { status: 400 });
      }
      await sendAccountEmail(env, {
        kind: "email-change-verification",
        to,
        url: resolveAccountFlowURL(env, body?.url, "/account/email-change", "verify"),
      });
      return Response.json({ success: true });
    }
    if (action === "accept_workspace_account_invitation") {
      const tokenHash = typeof body?.tokenHash === "string" ? body.tokenHash : "";
      const password = typeof body?.password === "string" ? body.password : "";
      if (!/^[0-9a-f]{64}$/.test(tokenHash) || password.length < 12) {
        return Response.json({ error: "Invalid request" }, { status: 400 });
      }
      const profileId = crypto.randomUUID();
      const userId = crypto.randomUUID();
      const accountId = crypto.randomUUID();
      const memberId = crypto.randomUUID();
      const passwordHash = await hashPassword(password);
      const { error } = await cachedDataClient.schema("public").rpc(
        "accept_workspace_account_invitation",
        {
          p_token_hash: tokenHash,
          p_profile_id: profileId,
          p_user_id: userId,
          p_account_id: accountId,
          p_member_id: memberId,
          p_password_hash: passwordHash,
        },
      );
      if (error) throw error;
      return Response.json({ success: true });
    }
    if (action === "create_organization") {
      const workspaceId = typeof body?.workspaceId === "string" ? body.workspaceId : "";
      const name = typeof body?.name === "string" ? body.name.trim() : "";
      const slug = typeof body?.slug === "string" ? body.slug.trim().toLowerCase() : "";
      if (!workspaceId || !name || !slug) return Response.json({ error: "Invalid request" }, { status: 400 });
      const organizationId = workspaceId;
      const { error } = await cachedDataClient.schema("public").rpc("better_auth_create_organization", {
        p_workspace_id: workspaceId, p_name: name, p_slug: slug,
      });
      if (error) throw error;
      return Response.json({ organization: { id: organizationId } });
    }
    if (action === "delete_organization") {
      const organizationId = typeof body?.organizationId === "string" ? body.organizationId : "";
      if (!organizationId) return Response.json({ error: "Invalid request" }, { status: 400 });
      // Remove the workspace logo first so workspace deletion leaves no
      // customer-supplied files behind. R2 deletes are idempotent.
      if (rawEnv.ORGANIZATION_LOGOS) {
        await rawEnv.ORGANIZATION_LOGOS.delete(organizationLogoObjectPath(organizationId));
      }
      const { error } = await cachedDataClient.schema("better_auth").from("organization").delete().eq("id", organizationId);
      if (error) throw error;
      return Response.json({ success: true });
    }
    if (action === "create_user") {
      const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
      const password = typeof body?.password === "string" ? body.password : "";
      const name = typeof body?.name === "string" && body.name.trim() ? body.name.trim() : email;
      const role = body?.role === "super_admin" ? "super_admin" : "user";
      const workspaceId = typeof body?.workspaceId === "string" ? body.workspaceId : null;
      if (!profileId || !email || password.length < 12) return Response.json({ error: "Invalid request" }, { status: 400 });
      const userId = crypto.randomUUID(), accountId = crypto.randomUUID();
      const memberId = workspaceId ? crypto.randomUUID() : null;
      const passwordHash = await hashPassword(password);
      const memberRole = body?.profileRole === "workspace_admin"
        ? "workspace_admin"
        : body?.profileRole === "individual_account"
        ? "individual_account"
        : "tenant_account";
      const { error } = await cachedDataClient.schema("public").rpc("better_auth_create_user", {
        p_profile_id: profileId, p_user_id: userId, p_account_id: accountId,
        p_email: email, p_name: name, p_global_role: role, p_password_hash: passwordHash,
        p_workspace_id: workspaceId, p_member_id: memberId,
        p_member_role: workspaceId ? memberRole : null,
      });
      if (error) throw error;
      if (workspaceId && memberRole === "workspace_admin") {
        const dataClient = cachedDataClient;
        await ensureWorkspaceAdminMembership(async () => {
          const { data, error } = await dataClient.schema("better_auth").from("member")
            .select("id,role").eq("id", memberId).eq("userId", userId).maybeSingle();
          if (error) throw error;
          return data;
        }, async (id) => {
          const { data, error } = await dataClient.schema("better_auth").from("member")
            .update({ role: "admin" }).eq("id", id).eq("role", "workspace_admin").select("id").maybeSingle();
          if (error) throw error;
          return Boolean(data?.id);
        });
      }
      return Response.json({ user: { id: profileId, betterAuthUserId: userId, email } });
    }
    const explicitBetterAuthUserId = typeof body?.betterAuthUserId === "string" ? body.betterAuthUserId : "";
    const target = await resolveInternalAuthAdminTarget({
      dataClient: cachedDataClient,
      action,
      profileId,
      explicitBetterAuthUserId,
    });
    if (!target) return Response.json({ error: "User not found" }, { status: 404 });
    if (action === "update_email") {
      const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
      if (!email) return Response.json({ error: "Invalid email" }, { status: 400 });
      const { error } = await cachedDataClient.schema("better_auth").from("user")
        .update({ email, updatedAt: new Date().toISOString() }).eq("id", target.user_id);
      if (error) throw error;
      return Response.json({ success: true });
    }
    if (action === "delete_user") {
      const { error } = await cachedDataClient.schema("better_auth").from("user").delete().eq("id", target.user_id);
      if (error) throw error;
      return Response.json({ success: true });
    }
    if (action === "revoke_sessions") {
      const { error } = await cachedDataClient.schema("better_auth").from("session").delete().eq("userId", target.user_id);
      if (error) throw error;
      return Response.json({ success: true });
    }
    if (action === "revoke_sessions_by_id") {
      const sessionIds = parseInternalAuthSessionIds(body?.sessionIds);
      if (!sessionIds) return Response.json({ error: "Invalid request" }, { status: 400 });
      const { data: deleted, error } = await cachedDataClient.schema("better_auth").from("session")
        .delete().eq("userId", target.user_id).in("id", sessionIds).select("id");
      if (error) throw error;
      return Response.json({ revoked: deleted?.length ?? 0 });
    }
    if (action === "verify_password") {
      // This is an in-session proof check only. Never call Better Auth sign-in
      // APIs here: they would create another active device session.
      const password = typeof body?.password === "string" ? body.password : "";
      const { data: account, error } = await cachedDataClient.schema("better_auth").from("account")
        .select("password").eq("userId", target.user_id).eq("providerId", "credential").maybeSingle();
      if (error) throw error;
      return Response.json({ verified: Boolean(account?.password && await verifyPassword({ hash: account.password, password })) });
    }
    if (action === "list_passkeys") {
      let { data: passkeys, error } = await cachedDataClient.schema("better_auth").from("passkey")
        .select("id,name,createdAt,lastUsedAt").eq("userId", target.user_id).order("createdAt", { ascending: false });
      // Keep the inventory endpoint compatible during a rolling deployment in
      // which the Worker is updated before the nullable metadata column. The
      // authentication hook is already best-effort, so older rows can safely
      // be listed as unrecorded until the migration is applied.
      if (error?.code === "42703" && /lastUsedAt/i.test(error.message ?? "")) {
        const fallback = await cachedDataClient.schema("better_auth").from("passkey")
          .select("id,name,createdAt").eq("userId", target.user_id).order("createdAt", { ascending: false });
        passkeys = fallback.data?.map((row) => ({ ...row, lastUsedAt: null })) ?? null;
        error = fallback.error;
      }
      if (error) throw error;
      return Response.json({ passkeys: (passkeys ?? []).map((row) => ({
        id: row.id,
        name: row.name,
        created_at: row.createdAt,
        last_used_at: row.lastUsedAt ?? null,
      })) });
    }
    if (action === "delete_passkey") {
      const passkeyId = typeof body?.passkeyId === "string" ? body.passkeyId : "";
      const { data: deleted, error } = await cachedDataClient.schema("better_auth").from("passkey")
        .delete().eq("id", passkeyId).eq("userId", target.user_id).select("id");
      if (error) throw error;
      return Response.json({ success: (deleted?.length ?? 0) === 1 });
    }
    if (action === "request_password_reset") {
      // Better Auth's direct API call accepts a Request so the reset callback
      // can record delivery against this invocation. This request carries no
      // user-controlled body; the validated payload below remains authoritative.
      const authRequest = new Request(request.url, {
        method: "POST",
        headers: request.headers,
      });
      await getBetterAuth(env).api.requestPasswordReset({
        body: {
          email: target.email,
          redirectTo: resolvePasswordResetRedirect(env, body?.redirectTo),
        },
        request: authRequest,
      });
      const delivery = getPasswordResetDelivery(authRequest);
      if (delivery?.status !== "sent") {
        throw new Error(
          delivery?.message ?? "Password reset email delivery did not complete",
        );
      }
      return Response.json({ success: true });
    }
    return Response.json({ error: "Invalid action" }, { status: 400 });
  } catch (cause) {
    console.error("Internal Better Auth administration failed", cause instanceof Error ? cause.message : "unknown error");
    return Response.json({ error: "Request failed" }, { status: 500 });
  }
};

export const handleBetterAuthRequest = async (request: Request, rawEnv: Env) => {
  const env = rawEnv as BetterAuthEnv;
  const url = new URL(request.url);
  const authPath = normalizeBetterAuthPathname(url.pathname);
  if (
    request.method === "POST" &&
    (authPath === "/api/auth/sign-in/email" ||
      authPath === "/api/auth/request-password-reset") &&
    env.ITX_ENVIRONMENT?.trim().toLowerCase() === "production" &&
    !getTurnstileConfig(env)
  ) {
    const isReset = authPath === "/api/auth/request-password-reset";
    return Response.json(
      {
        message: isReset
          ? "Password reset verification is unavailable"
          : "Password sign-in verification is unavailable",
      },
      { status: 503 },
    );
  }
  if (url.pathname === "/api/auth/.well-known/jwks.json") {
    const publicJwk = parseJwk(env.BETTER_AUTH_JWT_PUBLIC_JWK, "BETTER_AUTH_JWT_PUBLIC_JWK");
    return Response.json({ keys: [{ ...publicJwk, use: "sig", alg: "ES256" }] });
  }
  // Keep Better Auth's generic reset response for public requests so an email
  // delivery failure cannot be used to enumerate registered accounts. The
  // internal administration bridge above checks the delivery outcome and
  // returns an actionable failure to trusted callers instead.
  const normalizedResetRequest = await normalizeBetterAuthPasswordResetRequest(
    request,
    env,
  );
  if (normalizedResetRequest instanceof Response) return normalizedResetRequest;
  const normalizedCaptchaRequest = await normalizeBetterAuthCaptchaRequest(
    normalizedResetRequest,
  );
  if (normalizedCaptchaRequest instanceof Response) return normalizedCaptchaRequest;
  return getBetterAuth(env).handler(normalizedCaptchaRequest);
};

export const getSupabaseAccessToken = async (request: Request, env: Env) => {
  const result = await getBetterAuth(env).api.getToken({ headers: request.headers });
  return result?.token ?? null;
};
