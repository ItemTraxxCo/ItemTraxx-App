import { getSupabaseSecretKey } from "../_shared/supabaseKeys.ts";
import { serve } from "../_shared/serve.ts";
import { createClient } from "../_shared/supabaseClient.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.121.0";
import { sendLoggedResendEmail } from "../_shared/emailDeliveryLog.ts";
import {
  applyEmailTheme,
  buildEmailBrandHeaderHtml,
  buildEmailCopyrightHtml,
  withEmailBrandLogoAttachment,
} from "../_shared/emailBranding.ts";
import { resolveEmailAddress, resolveEmailFrom } from "../_shared/emailConfig.ts";
import { formatLoginEmailPlatform, formatLoginEmailTime } from "../_shared/loginEmailFormat.ts";
import { isKillSwitchWriteBlocked } from "../_shared/killSwitch.ts";
import { logError, logInfo, withRequestSpan } from "../_shared/observability.ts";
import { resolveCorsHeaders } from "../_shared/cors.ts";
import { readJsonBody } from "../_shared/requestBody.ts";
import { rpcErrorToError, throwOnRpcError } from "./reportingRefresh.ts";
import { callBetterAuthAdmin } from "../_shared/betterAuthAdmin.ts";
import { ensureWorkspaceKeyRevoked, revokeWorkspaceKey } from "../_shared/sgwLifecycle.ts";
import {
  computeExponentialBackoffMs,
  deliverSingleWebhookTarget,
  dispatchJitSecurityEvent,
  type JitAlertChannelKind,
  type JitWebhookPayload,
} from "../_shared/jitWebhooks.ts";
import { purgeExpiredWorkspaces, type WorkspacePurgeDeps } from "./workspacePurge.ts";
import {
  asRecord,
  optionalInteger,
  ValidationError,
} from "../_shared/validation.ts";

const EMAIL_LOGO_URL = Deno.env.get("ITX_EMAIL_LOGO_URL")?.trim() || null;
const PASSWORD_RESET_URL = "https://itemtraxx.com/forgot-password";
const CONTACT_SUPPORT_URL = "https://itemtraxx.com/contact-support";
const SUPPORT_ATTACHMENT_BUCKET = "support-request-attachments";
const SUPPORT_ATTACHMENT_PATH_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(png|jpg|webp|gif)$/i;

type AsyncJobRow = {
  id: string;
  job_type: string;
  payload: Record<string, unknown> | null;
  attempts: number;
  max_attempts: number;
};

type ContactSalesPayload = {
  lead_id: string;
  plan_label: string;
  plan_key:
    | "workspace_core"
    | "workspace_growth"
    | "workspace_enterprise"
    | "education"
    | "custom"
    | "individual_yearly"
    | "individual_monthly"
    | "other";
  schools_count: number | null;
  name: string;
  organization: string;
  reply_email: string;
  details: string | null;
  sales_email?: string;
  support_email?: string;
  from_email: string;
  intent?: "sales" | "demo";
};

type SupportRequestPayload = {
  name: string;
  reply_email: string;
  subject: string;
  category: "general" | "bug" | "billing" | "access" | "feature" | "privacy" | "security" | "other";
  message: string;
  attachments?: Array<{
    filename: string;
    storage_path?: string;
    content_base64?: string;
    content_type: string;
    size_bytes: number;
  }>;
  support_request_id?: string;
  support_email: string;
  from_email: string;
  email_purpose?: "support" | "privacy" | "security";
};

type LoginNotificationPayload = {
  user_id: string;
  workspace_id: string;
  workspace_name: string;
  to_email: string;
  from_email: string;
  support_email: string;
  login_time_iso: string;
  device_browser: string;
  ip_address: string | null;
};

type WorkspaceSupportPayload = {
  workspace_id: string;
  requester_email: string | null;
  requester_name: string | null;
  subject: string;
  message: string;
  priority: "low" | "normal" | "high" | "urgent";
};

type SuperAdminTwoFactorPayload = {
  to_email: string;
  code: string;
  support_email: string;
  from_email: string;
};

const baseCorsHeaders = {
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-request-id, traceparent, tracestate",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  Vary: "Origin",
};

const parseBearerToken = (value: string) => value.trim().replace(/^Bearer\s+/i, "").trim();

const timingSafeEqual = (left: string, right: string) => {
  const leftBytes = new TextEncoder().encode(left);
  const rightBytes = new TextEncoder().encode(right);
  const maxLength = Math.max(leftBytes.length, rightBytes.length);
  let diff = leftBytes.length ^ rightBytes.length;

  for (let index = 0; index < maxLength; index += 1) {
    diff |= (leftBytes[index] ?? 0) ^ (rightBytes[index] ?? 0);
  }

  return diff === 0;
};

const isAuthorizedWorkerRequest = (authorizationHeader: string, workerSecret: string) => {
  const providedToken = parseBearerToken(authorizationHeader);
  const expectedToken = parseBearerToken(workerSecret);
  return !!providedToken && !!expectedToken && timingSafeEqual(providedToken, expectedToken);
};

const sendTrackedResendEmail = async (
  adminClient: SupabaseClient,
  apiKey: string,
  payload: Record<string, unknown>,
  context: {
    emailType: string;
    recipientEmail: string;
    subject: string;
    requestId: string;
    jobId: string;
    workspaceId?: string | null;
    triggeredByUserId?: string | null;
    metadata?: Record<string, unknown> | null;
  },
) => {
  await sendLoggedResendEmail(adminClient, apiKey, withEmailBrandLogoAttachment(payload), {
    emailType: context.emailType,
    recipientEmail: context.recipientEmail,
    subject: context.subject,
    requestContext: {
      function_name: "job-worker",
      request_id: context.requestId,
    },
    triggeredByUserId: context.triggeredByUserId ?? null,
    jobId: context.jobId,
    workspaceId: context.workspaceId ?? null,
    metadata: context.metadata ?? null,
  });
  await new Promise((resolve) => setTimeout(resolve, 1000));
};

const sendSlackWebhook = async (webhookUrl: string, text: string) => {
  const response = await fetch(webhookUrl, {
    redirect: "error",
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Slack notification failed: ${response.status} ${body}`);
  }
};

const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const buildLoginNotificationHtml = (payload: LoginNotificationPayload, loginTimeLabel: string) => {
  const tenantName = escapeHtml(payload.workspace_name);
  const deviceBrowser = escapeHtml(formatLoginEmailPlatform(payload.device_browser));
  const loginTime = escapeHtml(loginTimeLabel);

  return `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f6f5f2;font-family:Arial,Helvetica,sans-serif;color:#171717;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f6f5f2;padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #d8d6d1;border-radius:0;overflow:hidden;">
            <tr>
              <td style="padding:24px 28px 14px 28px;background:#ffffff;border-bottom:1px solid #e7e5df;color:#171717;">
                ${buildEmailBrandHeaderHtml({ logoUrl: EMAIL_LOGO_URL, brandName: "ItemTraxx" })}
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <h2 style="margin:0 0 12px 0;font-size:22px;line-height:1.3;color:#171717;">New Login Detected</h2>
                <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#343330;">
                  We noticed a new sign-in to your ItemTraxx account.
                </p>
                <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#343330;">
                  <strong>Tenant:</strong> ${tenantName}<br />
                  <strong>Login time:</strong> ${loginTime}<br />
                  <strong>Device/Browser:</strong> ${deviceBrowser}<br />
                </p>
                <p style="margin:0;font-size:14px;line-height:1.6;color:#68645f;">
                  If this wasn't you,
                  <a href="${PASSWORD_RESET_URL}" style="color:#171717;text-decoration:underline;text-underline-offset:2px;">reset your password</a>
                  and review your account security right away.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 24px;border-top:1px solid #e7e5df;background:#fbfaf8;">
                <p style="margin:0;font-size:12px;line-height:1.6;color:#68645f;">
                  <a href="${CONTACT_SUPPORT_URL}" style="color:#171717;text-decoration:underline;text-underline-offset:2px;">Contact support</a>
                </p>
                <p style="margin:6px 0 0 0;font-size:12px;line-height:1.6;color:#8b8680;">
                  ${buildEmailCopyrightHtml()}
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
};

const buildSuperAdminTwoFactorHtml = (payload: SuperAdminTwoFactorPayload) => {
  const code = escapeHtml(payload.code);

  return `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f6f5f2;font-family:Arial,Helvetica,sans-serif;color:#171717;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f6f5f2;padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #d8d6d1;border-radius:0;overflow:hidden;">
            <tr>
              <td style="padding:24px 28px 14px 28px;background:#ffffff;border-bottom:1px solid #e7e5df;color:#171717;">
                ${buildEmailBrandHeaderHtml({ logoUrl: EMAIL_LOGO_URL, brandName: "ItemTraxx" })}
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <h2 style="margin:0 0 12px 0;font-size:22px;line-height:1.3;color:#171717;">Your Verification Code</h2>
                <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#343330;">
                  Use the following 6-digit verification code to finish signing in to ItemTraxx super admin.
                </p>
                <div style="margin:0 0 18px 0;padding:16px 18px;border-radius:0;background:#fbfaf8;border:1px solid #d8d6d1;font-size:28px;line-height:1.2;font-weight:700;letter-spacing:0.22em;color:#171717;text-align:center;">
                  ${code}
                </div>
                <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#68645f;">
                  This code expires in 10 minutes and can only be used once.
                </p>
                <p style="margin:0;font-size:14px;line-height:1.6;color:#68645f;">
                  If this wasn't you,
                  <a href="${PASSWORD_RESET_URL}" style="color:#171717;text-decoration:underline;text-underline-offset:2px;">reset your password</a>
                  and review your account security right away.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 24px;border-top:1px solid #e7e5df;background:#fbfaf8;">
                <p style="margin:0;font-size:12px;line-height:1.6;color:#68645f;">
                  <a href="${CONTACT_SUPPORT_URL}" style="color:#171717;text-decoration:underline;text-underline-offset:2px;">Contact support</a>
                </p>
                <p style="margin:6px 0 0 0;font-size:12px;line-height:1.6;color:#8b8680;">
                  ${buildEmailCopyrightHtml()}
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
};

const buildContactSalesInternalHtml = (payload: ContactSalesPayload) => {
  const planLabel = escapeHtml(payload.plan_label);
  const name = escapeHtml(payload.name);
  const organization = escapeHtml(payload.organization);
  const replyEmail = escapeHtml(payload.reply_email);
  const details = escapeHtml(payload.details ?? "(none provided)").replaceAll("\n", "<br />");
  const schoolsLine =
    payload.plan_key === "workspace_enterprise" && payload.schools_count
      ? `<p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#343330;"><strong>Number of tenant accounts:</strong> ${payload.schools_count}</p>`
      : "";

  return `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f6f5f2;font-family:Arial,Helvetica,sans-serif;color:#171717;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f6f5f2;padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #d8d6d1;border-radius:0;overflow:hidden;">
            <tr>
              <td style="padding:24px 28px 14px 28px;background:#ffffff;border-bottom:1px solid #e7e5df;color:#171717;">
                ${buildEmailBrandHeaderHtml({ logoUrl: EMAIL_LOGO_URL, brandName: "ItemTraxx" })}
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <h2 style="margin:0 0 12px 0;font-size:22px;line-height:1.3;color:#171717;">${payload.intent === "demo" ? "New Demo Request" : "New Sales Inquiry"}</h2>
                <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#343330;">
                  ${payload.intent === "demo" ? "A new demo request was submitted through the ItemTraxx site." : "A new sales inquiry was submitted through the ItemTraxx pricing/contact flow."}
                </p>
                <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#343330;">
                  <strong>Plan:</strong> ${planLabel}<br />
                  <strong>Name:</strong> ${name}<br />
                  <strong>Organization:</strong> ${organization}<br />
                  <strong>Reply email:</strong> ${replyEmail}<br />
                  <strong>Lead ID:</strong> ${escapeHtml(payload.lead_id)}
                </p>
                ${schoolsLine}
                <p style="margin:0 0 10px 0;font-size:15px;line-height:1.6;color:#343330;"><strong>Details</strong></p>
                <div style="padding:14px 16px;background:#fbfaf8;border:1px solid #d8d6d1;border-radius:0;font-size:14px;line-height:1.7;color:#343330;">${details}</div>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 24px;border-top:1px solid #e7e5df;background:#fbfaf8;">
                <p style="margin:0;font-size:12px;line-height:1.6;color:#68645f;">
                  Reply contact:
                  <a href="mailto:${replyEmail}" style="color:#171717;text-decoration:underline;text-underline-offset:2px;">${replyEmail}</a>
                </p>
                <p style="margin:6px 0 0 0;font-size:12px;line-height:1.6;color:#8b8680;">
                  <a href="${CONTACT_SUPPORT_URL}" style="color:#171717;text-decoration:underline;text-underline-offset:2px;">Contact support</a>
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
};

const buildContactSalesConfirmationHtml = (payload: ContactSalesPayload) => {
  const planLabel = escapeHtml(payload.plan_label);
  const name = escapeHtml(payload.name);
  const organization = escapeHtml(payload.organization);
  const schoolsLine =
    payload.plan_key === "workspace_enterprise" && payload.schools_count
      ? `<p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#343330;"><strong>Number of tenant accounts:</strong> ${payload.schools_count}</p>`
      : "";

  return `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f6f5f2;font-family:Arial,Helvetica,sans-serif;color:#171717;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f6f5f2;padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #d8d6d1;border-radius:0;overflow:hidden;">
            <tr>
              <td style="padding:24px 28px 14px 28px;background:#ffffff;border-bottom:1px solid #e7e5df;color:#171717;">
                ${buildEmailBrandHeaderHtml({ logoUrl: EMAIL_LOGO_URL, brandName: "ItemTraxx" })}
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <h2 style="margin:0 0 12px 0;font-size:22px;line-height:1.3;color:#171717;">${payload.intent === "demo" ? "We Received Your Demo Request" : "We Received Your Sales Inquiry"}</h2>
                <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#343330;">
                  Hi ${name},
                </p>
                <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#343330;">
                  Thanks for contacting the ItemTraxx team. ${payload.intent === "demo" ? "We received your demo request and will follow up to schedule next steps within 2 business days." : "We received your request and will follow up with a quote within 2 business days."}
                </p>
                <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#343330;">
                  <strong>Plan:</strong> ${planLabel}<br />
                  <strong>Organization:</strong> ${organization}
                </p>
                ${schoolsLine}
              </td>
            </tr>
            <tr>
              <td style="padding:16px 24px;border-top:1px solid #e7e5df;background:#fbfaf8;">
                <p style="margin:0;font-size:12px;line-height:1.6;color:#68645f;">
                  <a href="${CONTACT_SUPPORT_URL}" style="color:#171717;text-decoration:underline;text-underline-offset:2px;">Contact support</a>
                </p>
                <p style="margin:6px 0 0 0;font-size:12px;line-height:1.6;color:#8b8680;">
                  If you do not hear from us within 2 business days, check spam or contact support directly.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
};

const processContactSalesEmail = async (
  adminClient: SupabaseClient,
  resendApiKey: string,
  payload: ContactSalesPayload,
  jobId: string,
  requestId: string,
  slackWebhookUrl?: string,
) => {
  const salesEmail = payload.sales_email ?? payload.support_email ?? resolveEmailAddress("sales");
  const organizationLine = payload.organization
    ? `\nOrganization: ${payload.organization}`
    : "\nOrganization: (not provided)";
  const schoolsLine =
    payload.plan_key === "workspace_enterprise" && payload.schools_count
      ? `\nNumber of tenant accounts: ${payload.schools_count}`
      : "";

  const internalSubject = `${payload.intent === "demo" ? "Demo Request" : "Contact Sales Request"} - ${payload.organization || payload.name}`;
  await sendTrackedResendEmail(adminClient, resendApiKey, {
    from: payload.from_email,
    to: [salesEmail],
    subject: internalSubject,
    reply_to: payload.reply_email,
    html: applyEmailTheme(buildContactSalesInternalHtml(payload)),
    text:
      `A new ${payload.intent === "demo" ? "demo" : "sales"} request was submitted.\n\nPlan: ${payload.plan_label}\nName: ${payload.name}${organizationLine}\nReply email: ${payload.reply_email}${schoolsLine}\n\nDetails:\n${payload.details ?? "(none provided)"}\n\nLead ID: ${payload.lead_id}`,
  }, {
    emailType: "contact_sales_internal",
    recipientEmail: salesEmail,
    subject: internalSubject,
    requestId,
    jobId,
    metadata: {
      lead_id: payload.lead_id,
      intent: payload.intent ?? "sales",
      plan_key: payload.plan_key,
      plan_label: payload.plan_label,
      direction: "internal",
    },
  });

  if (slackWebhookUrl) {
    const slackText =
      `New ${payload.intent === "demo" ? "demo request" : "sales inquiry"} submitted\n` +
      `Lead ID: ${payload.lead_id}\n` +
      `Intent: ${payload.intent}\n` +
      `Plan: ${payload.plan_label}\n` +
      `Job ID: ${jobId}\n` +
      `Request ID: ${requestId}`;
    try {
      await sendSlackWebhook(slackWebhookUrl, slackText);
    } catch (error) {
      logError("contact sales slack notify failed", requestId, error);
    }
  }

  const confirmationSubject = payload.intent === "demo" ? "We received your ItemTraxx demo request." : "We received your ItemTraxx sales request.";
  await sendTrackedResendEmail(adminClient, resendApiKey, {
    from: payload.from_email,
    to: [payload.reply_email],
    subject: confirmationSubject,
    html: applyEmailTheme(buildContactSalesConfirmationHtml(payload)),
    text:
      `Hi ${payload.name},\n\n${payload.intent === "demo" ? "Thanks for requesting an ItemTraxx demo. We've received your request and will follow up to schedule next steps within 2 business days." : "Thanks for contacting the ItemTraxx Sales Team. We've received your request and will follow up with a quote for your selected plan within 2 business days."}\n\nRequest summary:\nPlan: ${payload.plan_label}${schoolsLine}${organizationLine}\n\nHave a great day,\n\n- ItemTraxx ${payload.intent === "demo" ? "Team" : "Sales"}\n${salesEmail}\n\nIf you don't hear from us within 2 business days, please check your spam folder or contact us at ${salesEmail}`,
  }, {
    emailType: "contact_sales_confirmation",
    recipientEmail: payload.reply_email,
    subject: confirmationSubject,
    requestId,
    jobId,
    metadata: {
      lead_id: payload.lead_id,
      intent: payload.intent ?? "sales",
      plan_key: payload.plan_key,
      plan_label: payload.plan_label,
      direction: "confirmation",
    },
  });
};

const processLoginNotificationEmail = async (
  adminClient: SupabaseClient,
  resendApiKey: string,
  payload: LoginNotificationPayload,
  jobId: string,
  requestId: string,
) => {
  const loginTimeLabel = formatLoginEmailTime(payload.login_time_iso);

  const subject = `New ItemTraxx Login - ${payload.workspace_name}`;
  await sendTrackedResendEmail(adminClient, resendApiKey, {
    from: payload.from_email,
    to: [payload.to_email],
    subject,
    html: applyEmailTheme(buildLoginNotificationHtml(payload, loginTimeLabel)),
    text:
      `We noticed a new sign-in to your ItemTraxx account.\n\n` +
      `Tenant: ${payload.workspace_name}\n` +
      `Login time: ${loginTimeLabel}\n` +
      `Device/Browser: ${formatLoginEmailPlatform(payload.device_browser)}\n\n` +
      `If this wasn't you, reset your password at ${PASSWORD_RESET_URL} and review your account security right away.`,
  }, {
    emailType: "login_notification",
    recipientEmail: payload.to_email,
    subject,
    requestId,
    jobId,
    triggeredByUserId: payload.user_id,
    workspaceId: payload.workspace_id,
    metadata: {
      workspace_name: payload.workspace_name,
    },
  });
};

const processSuperAdminTwoFactorEmail = async (
  adminClient: SupabaseClient,
  resendApiKey: string,
  payload: SuperAdminTwoFactorPayload,
  jobId: string,
  requestId: string,
) => {
  const subject = "Your ItemTraxx verification code";
  await sendTrackedResendEmail(adminClient, resendApiKey, {
    from: payload.from_email,
    to: [payload.to_email],
    subject,
    html: applyEmailTheme(buildSuperAdminTwoFactorHtml(payload)),
    text:
      `Your ItemTraxx verification code is: ${payload.code}\n\n` +
      `This code expires in 10 minutes and can only be used once.\n\n` +
      `If this wasn't you, reset your password at ${PASSWORD_RESET_URL} and review your account security right away.`,
  }, {
    emailType: "super_admin_2fa",
    recipientEmail: payload.to_email,
    subject,
    requestId,
    jobId,
    metadata: {
      purpose: "super_admin_login",
    },
  });
};

const buildWorkspaceSupportHtml = (payload: WorkspaceSupportPayload) => {
  const requesterEmail = escapeHtml(payload.requester_email ?? "Unavailable");
  const requesterName = escapeHtml(payload.requester_name ?? "Workspace Admin");
  const subject = escapeHtml(payload.subject);
  const message = escapeHtml(payload.message).replaceAll("\n", "<br />");
  const workspaceId = escapeHtml(payload.workspace_id);
  const priority = escapeHtml(payload.priority);

  return `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f6f5f2;font-family:Arial,Helvetica,sans-serif;color:#171717;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f6f5f2;padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #d8d6d1;border-radius:0;overflow:hidden;">
            <tr>
              <td style="padding:24px 28px 14px 28px;background:#ffffff;border-bottom:1px solid #e7e5df;color:#171717;">
                ${buildEmailBrandHeaderHtml({ logoUrl: EMAIL_LOGO_URL, brandName: "ItemTraxx" })}
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <h2 style="margin:0 0 12px 0;font-size:22px;line-height:1.3;color:#171717;">Workspace Support Request</h2>
                <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#343330;">
                  A Workspace Admin submitted a support request through the workspace.
                </p>
                <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#343330;">
                  <strong>Workspace ID:</strong> ${workspaceId}<br />
                  <strong>Requester:</strong> ${requesterName}<br />
                  <strong>Requester Email:</strong> ${requesterEmail}<br />
                  <strong>Priority:</strong> ${priority}<br />
                  <strong>Subject:</strong> ${subject}
                </p>
                <p style="margin:0 0 10px 0;font-size:15px;line-height:1.6;color:#343330;"><strong>Message</strong></p>
                <div style="padding:14px 16px;background:#fbfaf8;border:1px solid #d8d6d1;border-radius:0;font-size:14px;line-height:1.7;color:#343330;">${message}</div>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 24px;border-top:1px solid #e7e5df;background:#fbfaf8;">
                <p style="margin:0;font-size:12px;line-height:1.6;color:#68645f;">
                  Reply contact:
                  <a href="mailto:${requesterEmail}" style="color:#171717;text-decoration:underline;text-underline-offset:2px;">${requesterEmail}</a>
                </p>
                <p style="margin:6px 0 0 0;font-size:12px;line-height:1.6;color:#8b8680;">
                  <a href="${CONTACT_SUPPORT_URL}" style="color:#171717;text-decoration:underline;text-underline-offset:2px;">Contact support</a>
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
};

const buildSupportRequestInternalHtml = (
  payload: SupportRequestPayload,
  deliveredAttachmentCount: number,
) => {
  const teamLabel = payload.email_purpose === "security"
    ? "Security"
    : payload.email_purpose === "privacy"
    ? "Privacy"
    : "Support";
  const contactUrl = payload.email_purpose === "security"
    ? "https://itemtraxx.com/report-security-issue"
    : payload.email_purpose === "privacy"
    ? "https://itemtraxx.com/privacy-request"
    : CONTACT_SUPPORT_URL;
  const name = escapeHtml(payload.name);
  const replyEmail = escapeHtml(payload.reply_email);
  const subject = escapeHtml(payload.subject);
  const category = escapeHtml(payload.category);
  const message = escapeHtml(payload.message).replaceAll("\n", "<br />");
  const attachmentSummary = deliveredAttachmentCount
    ? `<p style="margin:14px 0 0 0;font-size:14px;line-height:1.6;color:#68645f;"><strong>Attachments:</strong> ${deliveredAttachmentCount} image${deliveredAttachmentCount === 1 ? "" : "s"} included.</p>`
    : "";

  return `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f6f5f2;font-family:Arial,Helvetica,sans-serif;color:#171717;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f6f5f2;padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #d8d6d1;border-radius:0;overflow:hidden;">
            <tr>
              <td style="padding:24px 28px 14px 28px;background:#ffffff;border-bottom:1px solid #e7e5df;color:#171717;">
                ${buildEmailBrandHeaderHtml({ logoUrl: EMAIL_LOGO_URL, brandName: "ItemTraxx" })}
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <h2 style="margin:0 0 12px 0;font-size:22px;line-height:1.3;color:#171717;">New ${teamLabel} Request</h2>
                <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#343330;">
                  A new ${teamLabel.toLowerCase()} request was submitted through ItemTraxx.
                </p>
                <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#343330;">
                  <strong>Name:</strong> ${name}<br />
                  <strong>Reply email:</strong> ${replyEmail}<br />
                  <strong>Category:</strong> ${category}<br />
                  <strong>Subject:</strong> ${subject}
                </p>
                <p style="margin:0 0 10px 0;font-size:15px;line-height:1.6;color:#343330;"><strong>Message</strong></p>
                <div style="padding:14px 16px;background:#fbfaf8;border:1px solid #d8d6d1;border-radius:0;font-size:14px;line-height:1.7;color:#343330;">${message}</div>
                ${attachmentSummary}
              </td>
            </tr>
            <tr>
              <td style="padding:16px 24px;border-top:1px solid #e7e5df;background:#fbfaf8;">
                <p style="margin:0;font-size:12px;line-height:1.6;color:#68645f;">
                  Reply contact:
                  <a href="mailto:${replyEmail}" style="color:#171717;text-decoration:underline;text-underline-offset:2px;">${replyEmail}</a>
                </p>
                <p style="margin:6px 0 0 0;font-size:12px;line-height:1.6;color:#8b8680;">
                  <a href="${contactUrl}" style="color:#171717;text-decoration:underline;text-underline-offset:2px;">Contact ${teamLabel.toLowerCase()}</a>
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
};

const buildSupportRequestConfirmationHtml = (payload: SupportRequestPayload) => {
  const teamLabel = payload.email_purpose === "security"
    ? "Security"
    : payload.email_purpose === "privacy"
    ? "Privacy"
    : "Support";
  const contactUrl = payload.email_purpose === "security"
    ? "https://itemtraxx.com/report-security-issue"
    : payload.email_purpose === "privacy"
    ? "https://itemtraxx.com/privacy-request"
    : CONTACT_SUPPORT_URL;
  const name = escapeHtml(payload.name);
  const subject = escapeHtml(payload.subject);
  const category = escapeHtml(payload.category);
  const attachmentSummary = payload.attachments?.length
    ? `<p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#343330;">We also received ${payload.attachments.length} image attachment${payload.attachments.length === 1 ? "" : "s"} with your request.</p>`
    : "";

  return `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f6f5f2;font-family:Arial,Helvetica,sans-serif;color:#171717;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f6f5f2;padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #d8d6d1;border-radius:0;overflow:hidden;">
            <tr>
              <td style="padding:24px 28px 14px 28px;background:#ffffff;border-bottom:1px solid #e7e5df;color:#171717;">
                ${buildEmailBrandHeaderHtml({ logoUrl: EMAIL_LOGO_URL, brandName: "ItemTraxx" })}
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <h2 style="margin:0 0 12px 0;font-size:22px;line-height:1.3;color:#171717;">We Received Your ${teamLabel} Request</h2>
                <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#343330;">Hi ${name},</p>
                <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#343330;">
                  We received your ${teamLabel.toLowerCase()} request and will respond as soon as possible.
                </p>
                <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#343330;">
                  <strong>Category:</strong> ${category}<br />
                  <strong>Subject:</strong> ${subject}
                </p>
                ${attachmentSummary}
              </td>
            </tr>
            <tr>
              <td style="padding:16px 24px;border-top:1px solid #e7e5df;background:#fbfaf8;">
                <p style="margin:0;font-size:12px;line-height:1.6;color:#68645f;">
                  <a href="${contactUrl}" style="color:#171717;text-decoration:underline;text-underline-offset:2px;">Contact ${teamLabel.toLowerCase()}</a>
                </p>
                <p style="margin:6px 0 0 0;font-size:12px;line-height:1.6;color:#8b8680;">
                  ${buildEmailCopyrightHtml()}
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
};

const processSupportRequestEmail = async (
  adminClient: SupabaseClient,
  resendApiKey: string,
  payload: SupportRequestPayload,
  jobId: string,
  requestId: string,
  slackWebhookUrl?: string,
) => {
  const teamLabel = payload.email_purpose === "security"
    ? "Security"
    : payload.email_purpose === "privacy"
    ? "Privacy"
    : "Support";
  const normalizeAttachmentValue = (value: unknown, maxLength = 4096) => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > maxLength) return null;
    return trimmed;
  };

  const attachments: Array<{
    filename: string;
    content: string;
    content_type: string;
  }> = [];
  for (const attachment of (payload.attachments ?? []).slice(0, 2)) {
    if (!attachment) {
      logError("job-worker support attachment path rejected", requestId, new Error("Missing attachment storage path"), {
        job_id: jobId,
        filename: null,
      });
      continue;
    }

    const inlineContent = normalizeAttachmentValue(attachment.content_base64, 12_000_000);
    if (inlineContent) {
      attachments.push({
        filename: attachment.filename,
        content: inlineContent,
        content_type: attachment.content_type,
      });
      continue;
    }

    const storagePath = normalizeAttachmentValue(attachment.storage_path, 256);
    if (!storagePath) {
      logError("job-worker support attachment path rejected", requestId, new Error("Missing attachment storage path"), {
        job_id: jobId,
        filename: attachment.filename,
      });
      continue;
    }
    if (!SUPPORT_ATTACHMENT_PATH_PATTERN.test(storagePath)) {
      logError("job-worker support attachment path rejected", requestId, new Error("Invalid attachment storage path"), {
        job_id: jobId,
        storage_path: attachment.storage_path ?? null,
        filename: attachment.filename,
      });
      continue;
    }
    if (payload.support_request_id && !storagePath.startsWith(`${payload.support_request_id}/`)) {
      logError("job-worker support attachment path mismatched request", requestId, new Error("Attachment storage path does not match support request"), {
        job_id: jobId,
        support_request_id: payload.support_request_id,
        storage_path: attachment.storage_path ?? null,
        filename: attachment.filename,
      });
      continue;
    }

    const downloadResult = await adminClient.storage
      .from(SUPPORT_ATTACHMENT_BUCKET)
      .download(storagePath);

    if (downloadResult.error || !downloadResult.data) {
      logError("job-worker support attachment download failed", requestId, downloadResult.error, {
        job_id: jobId,
        storage_path: storagePath,
        filename: attachment.filename,
      });
      throw downloadResult.error ?? new Error("Support attachment download returned no data");
    }

    try {
      const bytes = new Uint8Array(await downloadResult.data.arrayBuffer());
      let binary = "";
      for (const byte of bytes) {
        binary += String.fromCharCode(byte);
      }

      attachments.push({
        filename: attachment.filename,
        content: btoa(binary),
        content_type: attachment.content_type,
      });
    } catch (error) {
      logError("job-worker support attachment encode failed", requestId, error, {
        job_id: jobId,
        storage_path: storagePath,
        filename: attachment.filename,
      });
      throw error;
    }
  }
  const internalSubject = `${teamLabel} Request - ${payload.subject}`;
  await sendTrackedResendEmail(adminClient, resendApiKey, {
    from: payload.from_email,
    to: [payload.support_email],
    reply_to: payload.reply_email,
    subject: internalSubject,
    html: applyEmailTheme(buildSupportRequestInternalHtml(payload, attachments.length)),
    attachments,
    text:
      `A new ${teamLabel.toLowerCase()} request was submitted.

` +
      `Name: ${payload.name}
` +
      `Reply email: ${payload.reply_email}
` +
      `Category: ${payload.category}
` +
      `Subject: ${payload.subject}

` +
      `${payload.message}` +
      (attachments.length ? `\n\nAttachments: ${attachments.length} image file(s) included.` : ""),
  }, {
    emailType: `${payload.email_purpose ?? "support"}_internal`,
    recipientEmail: payload.support_email,
    subject: internalSubject,
    requestId,
    jobId,
    metadata: {
      category: payload.category,
      direction: "internal",
      email_purpose: payload.email_purpose ?? "support",
      attachment_count: attachments.length,
    },
  });

  if (slackWebhookUrl) {
    const slackText =
      `New ${teamLabel.toLowerCase()} inquiry submitted\n` +
      `Category: ${payload.category}\n` +
      `Attachments: ${attachments.length}\n` +
      `Job ID: ${jobId}\n` +
      `Request ID: ${requestId}`;
    try {
      await sendSlackWebhook(slackWebhookUrl, slackText);
    } catch (error) {
      logError("support inquiry slack notify failed", requestId, error);
    }
  }

  const confirmationSubject = `We received your ItemTraxx ${teamLabel.toLowerCase()} request.`;
  await sendTrackedResendEmail(adminClient, resendApiKey, {
    from: payload.from_email,
    to: [payload.reply_email],
    subject: confirmationSubject,
    html: applyEmailTheme(buildSupportRequestConfirmationHtml(payload)),
    text:
      `Hi ${payload.name},

We received your ${teamLabel.toLowerCase()} request and will respond as soon as possible.

Category: ${payload.category}
Subject: ${payload.subject}

- ItemTraxx ${teamLabel}
${payload.support_email}`,
  }, {
    emailType: `${payload.email_purpose ?? "support"}_confirmation`,
    recipientEmail: payload.reply_email,
    subject: confirmationSubject,
    requestId,
    jobId,
    metadata: {
      category: payload.category,
      direction: "confirmation",
      email_purpose: payload.email_purpose ?? "support",
      attachment_count: attachments.length,
    },
  });
};

const processWorkspaceSupportEmail = async (
  adminClient: SupabaseClient,
  resendApiKey: string,
  payload: WorkspaceSupportPayload,
  supportEmail: string,
  fromEmail: string,
  jobId: string,
  requestId: string,
) => {
  const requesterEmail = payload.requester_email ?? "Unavailable";
  const requesterName = payload.requester_name ?? "Workspace Admin";
  const subject = `Workspace Support Request - ${payload.subject}`;
  await sendTrackedResendEmail(adminClient, resendApiKey, {
    from: fromEmail,
    to: [supportEmail],
    reply_to: payload.requester_email ? payload.requester_email : undefined,
    subject,
    html: applyEmailTheme(buildWorkspaceSupportHtml(payload)),
    text:
      `A workspace support request was submitted.\n\n` +
      `Workspace ID: ${payload.workspace_id}\n` +
      `Requester: ${requesterName}\n` +
      `Requester Email: ${requesterEmail}\n` +
      `Priority: ${payload.priority}\n` +
      `Subject: ${payload.subject}\n\n` +
      `${payload.message}`,
  }, {
    emailType: "workspace_support_internal",
    recipientEmail: supportEmail,
    subject,
    requestId,
    jobId,
    workspaceId: payload.workspace_id,
    metadata: {
      priority: payload.priority,
      requester_email: payload.requester_email,
      requester_name: payload.requester_name,
    },
  });
};

serve((req) => withRequestSpan(req, "POST /functions/job-worker", async (span, requestId) => {
  const { hasOrigin, originAllowed, headers } = resolveCorsHeaders(req, baseCorsHeaders);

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
    if (!originAllowed) {
      return new Response("Origin not allowed", { status: 403, headers });
    }
    return new Response("ok", { headers });
  }

  if (hasOrigin && !originAllowed) {
    return jsonResponse(403, { error: "Origin not allowed" });
  }

  if (isKillSwitchWriteBlocked(req)) {
    return jsonResponse(503, { error: "Unfortunately ItemTraxx is currently unavailable." });
  }

  if (req.method !== "POST") {
    return jsonResponse(405, { error: "Method not allowed" });
  }

  try {
    const supabaseUrl = Deno.env.get("ITX_SUPABASE_URL") ?? Deno.env.get("SUPABASE_URL");
    const serviceKey = getSupabaseSecretKey();
    const workerSecret = Deno.env.get("ITX_JOB_WORKER_SECRET");
    const resendApiKey = Deno.env.get("ITX_RESEND_API_KEY");
    const salesSlackWebhookUrl =
      Deno.env.get("ITX_SALES_SLACK_WEBHOOK_URL")?.trim() ||
      Deno.env.get("ITX_SLACK_WEBHOOK_URL")?.trim() ||
      "";
    const supportSlackWebhookUrl =
      Deno.env.get("ITX_SUPPORT_SLACK_WEBHOOK_URL")?.trim() ||
      Deno.env.get("ITX_SLACK_WEBHOOK_URL")?.trim() ||
      "";
    const supportEmail = resolveEmailAddress("support", "ITX_SUPPORT_EMAIL");
    const fromEmail = resolveEmailFrom("support");
    const workerAuth = req.headers.get("authorization") ?? "";

    if (!supabaseUrl || !serviceKey || !workerSecret || !resendApiKey) {
      return jsonResponse(500, { error: "Server misconfiguration." });
    }
    if (!isAuthorizedWorkerRequest(workerAuth, workerSecret)) {
      return jsonResponse(401, { error: "Unauthorized" });
    }

    const body = asRecord(await readJsonBody(req, 128 * 1024));
    const limit = optionalInteger(body.limit, 1, 50, 20);
    const workerId = crypto.randomUUID();

    const adminClient = createClient(supabaseUrl, serviceKey, {
      global: { headers: { traceparent: span.traceparent() } },
      auth: { persistSession: false },
    });

    const { data: claimed, error: claimError } = await adminClient.rpc("claim_async_jobs", {
      p_worker_id: workerId,
      p_limit: limit,
    });

    if (claimError) {
      return jsonResponse(500, { error: "Unable to claim jobs." });
    }

    const jobs = (claimed ?? []) as AsyncJobRow[];
    let completed = 0;
    let failed = 0;
    let reportingRefreshed = false;

    for (const job of jobs) {
      try {
        if (job.job_type === "contact_sales_email") {
          await processContactSalesEmail(
            adminClient,
            resendApiKey,
            job.payload as ContactSalesPayload,
            job.id,
            requestId,
            salesSlackWebhookUrl || undefined,
          );
        } else if (job.job_type === "login_notification_email") {
          await processLoginNotificationEmail(
            adminClient,
            resendApiKey,
            job.payload as LoginNotificationPayload,
            job.id,
            requestId,
          );
        } else if (job.job_type === "super_admin_2fa_email") {
          await processSuperAdminTwoFactorEmail(
            adminClient,
            resendApiKey,
            job.payload as SuperAdminTwoFactorPayload,
            job.id,
            requestId,
          );
        } else if (job.job_type === "workspace_support_email") {
          await processWorkspaceSupportEmail(
            adminClient,
            resendApiKey,
            job.payload as WorkspaceSupportPayload,
            supportEmail,
            fromEmail,
            job.id,
            requestId,
          );
        } else if (job.job_type === "contact_support_email") {
          await processSupportRequestEmail(
            adminClient,
            resendApiKey,
            job.payload as SupportRequestPayload,
            job.id,
            requestId,
            supportSlackWebhookUrl || undefined,
          );
        } else if (job.job_type === "refresh_reporting_views") {
          const { error: refreshError } = await adminClient.rpc(
            "refresh_super_reporting_views",
          );
          throwOnRpcError("refresh_super_reporting_views", refreshError);
        } else if (job.job_type === "jit_audit_webhook") {
          const webhookJob = asRecord(job.payload) as {
            kind?: JitAlertChannelKind;
            url?: string;
            payload?: JitWebhookPayload;
            event_signature?: string;
          };
          if (!webhookJob.kind || !webhookJob.payload) {
            throw new Error("Invalid JIT webhook job payload");
          }
          const delivery = await deliverSingleWebhookTarget({
            kind: webhookJob.kind,
            url: webhookJob.url,
            payload: webhookJob.payload,
            rawBody: JSON.stringify(webhookJob.payload),
            eventSignature: webhookJob.event_signature ?? "",
            adminClient,
          });
          if (!delivery.ok) {
            throw new Error(delivery.error ?? "JIT audit webhook delivery failed");
          }
        }

        const { error: completeError } = await adminClient
          .from("async_jobs")
          .update({
            status: "completed",
            completed_at: new Date().toISOString(),
            last_error: null,
          })
          .eq("id", job.id);

        if (completeError) {
          throw completeError;
        }
        completed += 1;
      } catch (error) {
        const hitMaxAttempts = job.attempts >= job.max_attempts;
        const retryDelayMs = job.job_type === "jit_audit_webhook"
          ? computeExponentialBackoffMs(job.attempts)
          : Math.min(5 * 60_000, job.attempts * 30_000);
        const { error: failError } = await adminClient
          .from("async_jobs")
          .update({
            status: hitMaxAttempts ? "failed" : "queued",
            run_after: hitMaxAttempts
              ? new Date().toISOString()
              : new Date(Date.now() + retryDelayMs).toISOString(),
            completed_at: hitMaxAttempts ? new Date().toISOString() : null,
            last_error: error instanceof Error ? error.message.slice(0, 1000) : "Unknown error",
          })
          .eq("id", job.id);

        if (failError) {
          logError("job-worker failed to persist job error", requestId, failError, {
            job_id: job.id,
          });
        }
        failed += 1;
      }
    }

    // Workspace deletion executor: purges archived workspaces whose grace
    // period elapsed. Runs on every worker pass unless explicitly disabled.
    let workspacesPurged = 0;
    if (body.run_workspace_purge !== false) {
      const unwrap = <T>(result: { data: T | null; error: { message: string } | null }) => {
        if (result.error) throw new Error(result.error.message);
        return result.data as T;
      };
      const purgeDeps: WorkspacePurgeDeps = {
        claim: async (claimLimit) =>
          unwrap(await adminClient.rpc("claim_workspaces_due_for_purge", { p_limit: claimLimit })) ?? [],
        ensureKeyRevoked: async (workspaceId) => {
          const { data, error } = await adminClient.from("sgw_workspace_key_lifecycle")
            .select("state").eq("workspace_id", workspaceId).maybeSingle();
          if (error) throw new Error("Workspace key revocation requires reconciliation");
          await ensureWorkspaceKeyRevoked(data?.state ?? null, () =>
            revokeWorkspaceKey(workspaceId, Deno.env.get("ITX_SGW_LIFECYCLE_SECRET") ?? ""));
        },
        listProfiles: async (workspaceId) =>
          unwrap(
            await adminClient.from("profiles").select("id").eq("workspace_id", workspaceId),
          ) ?? [],
        deleteBetterAuthUser: async (profileId, workspaceId) => {
          const { error } = await adminClient.rpc("purge_workspace_better_auth_user", {
            p_workspace_id: workspaceId,
            p_profile_id: profileId,
          });
          if (error) throw new Error(error.message);
        },
        deleteBetterAuthOrganization: async (organizationId) => {
          await callBetterAuthAdmin({ action: "delete_organization", organizationId });
        },
        listSupportAttachmentPaths: async (workspaceId) => {
          const attachments = unwrap(
            await adminClient.rpc("list_workspace_support_attachment_paths", {
              p_workspace_id: workspaceId,
            }),
          ) as Array<{ storage_path: string }> | null;
          return (attachments ?? []).map((attachment) => attachment.storage_path);
        },
        removeSupportAttachments: async (paths) => {
          for (let index = 0; index < paths.length; index += 100) {
            const { error } = await adminClient.storage.from(SUPPORT_ATTACHMENT_BUCKET).remove(
              paths.slice(index, index + 100),
            );
            if (error) throw new Error(error.message);
          }
        },
        purgeData: async (workspaceId, externalCleanup) => {
          return unwrap(
            await adminClient.rpc("purge_workspace_data", {
              p_workspace_id: workspaceId,
              p_external_cleanup: externalCleanup,
            }),
          ) as { purged_at?: string } | null;
        },
        release: async (workspaceId) => {
          await adminClient.rpc("release_workspace_purge_claim", { p_workspace_id: workspaceId });
        },
        log: (message, details) => {
          if (message.endsWith("failed")) logError(`job-worker ${message}`, requestId, details.error ?? message, details);
          else logInfo(`job-worker ${message}`, requestId, details, span.context);
        },
      };
      try {
        const purgeResult = await purgeExpiredWorkspaces(purgeDeps);
        workspacesPurged = purgeResult.purged;
        failed += purgeResult.failed;
      } catch (error) {
        failed += 1;
        logError("job-worker workspace purge claim failed", requestId, "workspace_purge_claim_failed", {
          purge_attempted_at: new Date().toISOString(),
          error_code: error instanceof Error && error.name === "AbortError" ? "abort" : "rpc_error",
        });
      }
    }

    if (body.run_reporting_refresh === true) {
      const { error: refreshError } = await adminClient.rpc("refresh_super_reporting_views");
      if (refreshError) {
        failed += 1;
        const normalizedError = rpcErrorToError(
          "refresh_super_reporting_views",
          refreshError,
        );
        logError(
          "job-worker reporting refresh failed",
          requestId,
          normalizedError ?? refreshError,
        );
      } else {
        reportingRefreshed = true;
      }
    }

    let jitTicketsExpired = 0;
    if (body.run_jit_expiry_sweep !== false) {
      const { data: expiredTickets, error: expireError } = await adminClient.rpc(
        "expire_stale_jit_tickets",
        { p_limit: 100 },
      );
      if (expireError) {
        logError("job-worker jit expiry sweep failed", requestId, expireError);
      } else if (Array.isArray(expiredTickets) && expiredTickets.length > 0) {
        jitTicketsExpired = expiredTickets.length;
        for (
          const ticket of expiredTickets as Array<{
            id: string;
            admin_user_id: string;
            workspace_id: string;
            scope: "read_only" | "break_glass";
            reason: string;
            external_ticket_id: string | null;
            expires_at: string;
            client_ip_hash: string | null;
            user_agent: string | null;
          }>
        ) {
          await dispatchJitSecurityEvent({
            payload: {
              event_id: crypto.randomUUID(),
              event_type: "jit.ticket.expired",
              timestamp_utc: ticket.expires_at ?? new Date().toISOString(),
              actor: { id: ticket.admin_user_id, email: null },
              target_workspace_id: ticket.workspace_id,
              ticket_id: ticket.id,
              scope: ticket.scope,
              action: "expire_jit_ticket",
              reason: ticket.reason,
              client: {
                ip_hash: ticket.client_ip_hash,
                user_agent: ticket.user_agent,
                request_id: requestId,
              },
              metadata: {
                external_ticket_id: ticket.external_ticket_id,
              },
            },
            adminClient,
            isBreakGlass: false,
          });
        }
      }
    }

    logInfo("job-worker completed", requestId, {
      claimed: jobs.length,
      completed,
      failed,
      reporting_refreshed: reportingRefreshed,
      workspaces_purged: workspacesPurged,
      jit_tickets_expired: jitTicketsExpired,
    }, span.context);
    return jsonResponse(200, {
      data: {
        claimed: jobs.length,
        completed,
        failed,
        reporting_refreshed: reportingRefreshed,
        workspaces_purged: workspacesPurged,
        jit_tickets_expired: jitTicketsExpired,
      },
    });
  } catch (error) {
    if (error instanceof ValidationError) {
      return jsonResponse(error.status, { error: error.message });
    }
    logError("job-worker error", requestId, error, {}, span.context);
    return jsonResponse(500, { error: "Request failed." });
  }
}));
