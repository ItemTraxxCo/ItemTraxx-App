import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildEmailCopyrightHtml } from "../supabase/functions/_shared/emailBranding.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const outDir = path.join(repoRoot, "tmp", "email-previews");

const passwordResetUrl = "https://itemtraxx.com/forgot-password";
const contactSupportUrl = "https://itemtraxx.com/contact-support";
const emailLogoUrl = "https://assets.itemtraxx.com/brand/logo-light.png";

const escapeHtml = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const brandHeader = () =>
  `<img
                  src="${emailLogoUrl}"
                  alt="ItemTraxx"
                  width="150"
                  height="50"
                  style="display:block;width:150px;height:50px;max-width:150px;border:0;outline:none;text-decoration:none;"
                />`;

const paragraph = (content) =>
  `<p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#343330;">${content}</p>`;

const mutedParagraph = (content) =>
  `<p style="margin:0;font-size:14px;line-height:1.6;color:#68645f;">${content}</p>`;

const details = (rows) =>
  `<p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#343330;">${rows
    .map(([label, value]) => `<strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}`)
    .join("<br />")}</p>`;

const divider = () =>
  `<div style="height:1px;line-height:1px;background:#d8d6d1;margin:0 0 22px 0;">&nbsp;</div>`;

const callout = (content, large = false) =>
  `<div style="margin:0 0 18px 0;padding:16px 18px;border-radius:0;background:#fbfaf8;border:1px solid #d8d6d1;font-size:${
    large ? "28px" : "14px"
  };line-height:${large ? "1.2" : "1.7"};font-weight:${
    large ? "700" : "400"
  };letter-spacing:${large ? "0.22em" : "0"};color:#171717;text-align:${
    large ? "center" : "left"
  };">${content}</div>`;

const footer = () => {
  return `<tr>
              <td style="padding:16px 24px;border-top:1px solid #e7e5df;background:#fbfaf8;">
                <p style="margin:0;font-size:12px;line-height:1.6;color:#68645f;">
                  <a href="${contactSupportUrl}" style="color:#171717;text-decoration:underline;text-underline-offset:2px;">Contact support</a>
                </p>
                <p style="margin:6px 0 0 0;font-size:12px;line-height:1.6;color:#8b8680;">
                  ${buildEmailCopyrightHtml()}
                </p>
              </td>
            </tr>`;
};

const applyEmailTheme = (html) =>
  html
    .replaceAll("background:#f6f5f2", "background:#eef2f7")
    .replaceAll(
      "max-width:560px;background:#ffffff;border:1px solid #d8d6d1;border-radius:0;overflow:hidden;",
      "max-width:640px;background:#ffffff;border:0;border-radius:12px;overflow:hidden;"
    )
    .replaceAll(
      "padding:24px 28px 14px 28px;background:#ffffff;border-bottom:1px solid #e7e5df;color:#171717;",
      "padding:14px 28px;background:#ffffff;border-bottom:0;color:#0f172a;"
    )
    .replaceAll("padding:28px;", "padding:44px 40px 40px;background:#f6f8fb;")
    .replaceAll("font-size:22px;line-height:1.3;color:#171717;", "font-size:28px;line-height:1.25;color:#0f172a;")
    .replaceAll("color:#343330", "color:#334155")
    .replaceAll("color:#68645f", "color:#64748b")
    .replaceAll("color:#8b8680", "color:#94a3b8")
    .replaceAll("color:#171717", "color:#0f172a")
    .replaceAll("border-radius:0;background:#fbfaf8;border:1px solid #d8d6d1", "border-radius:8px;background:#ffffff;border:1px solid #dbe3ec")
    .replaceAll("background:#d8d6d1", "background:#dbe3ec")
    .replaceAll(
      "padding:16px 24px;border-top:1px solid #e7e5df;background:#fbfaf8;",
      "padding:24px 28px;text-align:center;border-top:0;background:#ffffff;"
    );

const shell = ({ title, body }) => `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>${escapeHtml(title)}</title>
  </head>
  <body style="margin:0;padding:0;background:#f6f5f2;font-family:Arial,Helvetica,sans-serif;color:#171717;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f6f5f2;padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #d8d6d1;border-radius:0;overflow:hidden;">
            <tr>
              <td style="padding:24px 28px 14px 28px;background:#ffffff;border-bottom:1px solid #e7e5df;color:#171717;">
                ${brandHeader()}
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <h2 style="margin:0 0 12px 0;font-size:22px;line-height:1.3;color:#171717;">${escapeHtml(title)}</h2>
                ${body}
              </td>
            </tr>
            ${footer()}
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

const previews = [
  {
    file: "login-notification.html",
    label: "Login notification",
    html: shell({
      title: "New login to ItemTraxx",
      body:
        paragraph("We noticed a new sign-in to your ItemTraxx account.") +
        divider() +
        details([
          ["Sign-in type", "Workspace admin sign in"],
          ["Tenant", "Demo School Equipment Room"],
          ["Platform", "Chrome on Mac"],
          ["Location", "San Jose, California"],
          ["Time", `May 2, ${new Date().getUTCFullYear()}, 4:45 PM PDT`],
        ]) +
        divider() +
        mutedParagraph(
          `If this wasn't you, <a href="${passwordResetUrl}" style="color:#171717;text-decoration:underline;text-underline-offset:2px;">reset your password</a> and review your account security right away.`
        ),
    }),
  },
  {
    file: "super-admin-verification.html",
    label: "Super admin verification",
    html: shell({
      title: "Your Verification Code",
      body:
        paragraph("Use the following 6-digit verification code to finish signing in to ItemTraxx super admin.") +
        callout("482913", true) +
        mutedParagraph("This code expires in 10 minutes and can only be used once.") +
        mutedParagraph(
          `If this wasn't you, <a href="${passwordResetUrl}" style="color:#171717;text-decoration:underline;text-underline-offset:2px;">reset your password</a> and review your account security right away.`
        ),
    }),
  },
  {
    file: "sales-inquiry-internal.html",
    label: "Sales inquiry internal",
    html: shell({
      title: "New Sales Inquiry",
      body:
        paragraph("A new sales inquiry was submitted through the ItemTraxx pricing/contact flow.") +
        details([
          ["Plan", "ItemTraxx Organization Scale Plan"],
          ["Name", "Jordan Smith"],
          ["Organization", "Demo High School"],
          ["Reply email", "jordan@example.com"],
          ["Lead ID", "lead_012345"],
        ]) +
        paragraph("<strong>Details</strong>") +
        callout("We need checkout and return tracking for three equipment rooms and a small IT loaner pool."),
    }),
  },
  {
    file: "sales-confirmation.html",
    label: "Sales confirmation",
    html: shell({
      title: "We Received Your Sales Inquiry",
      body:
        paragraph("Hi Jordan,") +
        paragraph("Thanks for contacting the ItemTraxx team. We received your request and will follow up with a quote within 2 business days.") +
        details([
          ["Plan", "ItemTraxx Organization Scale Plan"],
          ["Organization", "Demo High School"],
        ]),
    }),
  },
  {
    file: "support-request-internal.html",
    label: "Support request internal",
    html: shell({
      title: "New Support Request",
      body:
        paragraph("A new support request was submitted through the ItemTraxx support form.") +
        details([
          ["Name", "Alex Rivera"],
          ["Reply email", "alex@example.com"],
          ["Category", "Account access"],
          ["Subject", "Unable to access Workspace admin"],
        ]) +
        paragraph("<strong>Message</strong>") +
        callout("The admin login worked yesterday, but today it returns an access denied message."),
    }),
  },
  {
    file: "support-confirmation.html",
    label: "Support confirmation",
    html: shell({
      title: "We Received Your Support Request",
      body:
        paragraph("Hi Alex,") +
        paragraph("We received your support request and will respond as soon as possible.") +
        details([
          ["Category", "Account access"],
          ["Subject", "Unable to access Workspace admin"],
        ]),
    }),
  },
  {
    file: "workspace-support.html",
    label: "District support request",
    html: shell({
      title: "District Support Request",
      body:
        paragraph("A district admin submitted a support request through the district workspace.") +
        details([
          ["District ID", "dist_012345"],
          ["Requester", "Morgan Lee"],
          ["Requester Email", "morgan@example.com"],
          ["Priority", "High"],
          ["Subject", "Checkout queue is blocked"],
        ]) +
        paragraph("<strong>Message</strong>") +
        callout("Operators are unable to complete checkout at the main desk."),
    }),
  },
];

const indexHtml = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>ItemTraxx Email Previews</title>
    <style>
      :root { color-scheme: light; font-family: Arial, Helvetica, sans-serif; background: #f6f5f2; color: #171717; }
      body { margin: 0; padding: 32px; }
      main { max-width: 920px; margin: 0 auto; }
      h1 { margin: 0 0 10px; font-size: 28px; }
      p { margin: 0 0 24px; color: #68645f; line-height: 1.6; }
      ul { list-style: none; padding: 0; margin: 0; display: grid; gap: 10px; }
      a { display: block; padding: 16px 18px; background: #fff; border: 1px solid #d8d6d1; color: #171717; text-decoration: none; }
      a:hover { border-color: #171717; }
      code { background: #fff; border: 1px solid #d8d6d1; padding: 2px 5px; }
    </style>
  </head>
  <body>
    <main>
      <h1>ItemTraxx Email Previews</h1>
      <p>These are local browser previews for layout review only. Real email clients can render HTML differently. Generated in <code>tmp/email-previews</code>.</p>
      <ul>
        ${previews.map((preview) => `<li><a href="./${preview.file}">${escapeHtml(preview.label)}</a></li>`).join("\n        ")}
      </ul>
    </main>
  </body>
</html>`;

await mkdir(outDir, { recursive: true });
const resolvePreviewOutputPath = (fileName) => {
  const normalizedFileName = path.basename(String(fileName ?? ""));
  if (!/^[a-z0-9][a-z0-9-]*\.html$/i.test(normalizedFileName)) {
    throw new Error(`Invalid preview filename: ${fileName}`);
  }

  const resolvedOutDir = path.resolve(outDir);
  const resolvedPath = path.resolve(resolvedOutDir, normalizedFileName);
  if (!resolvedPath.startsWith(`${resolvedOutDir}${path.sep}`)) {
    throw new Error(`Refused to write outside preview directory: ${fileName}`);
  }

  return resolvedPath;
};

await Promise.all(
  previews.map((preview) => writeFile(resolvePreviewOutputPath(preview.file), applyEmailTheme(preview.html)))
);
await writeFile(path.join(outDir, "index.html"), indexHtml);

console.log(`Wrote ${previews.length} email previews to ${outDir}`);
console.log(`Open ${path.join(outDir, "index.html")}`);
