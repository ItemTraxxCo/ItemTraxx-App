import { authClient } from "../../auth/client";
import { getAuthState, setSecondaryAuth } from "../../store/authState";
import { registerPrivilegedAdminStepUp } from "../privilegedStepUpService";
import { touchSuperAdminSession } from "../superOps/sessions";
import { refreshAuthFromSession } from "./sessionBootstrap";
import { signOut } from "./signOut";
import { sendLoginNotification } from "./workspaceLogin";
import { passwordSignInError } from "./passwordSignInError";

const requireSuperAdmin = async (loginMethod: "password" | "passkey") => {
  await refreshAuthFromSession();
  const current = getAuthState();
  if (current.role !== "super_admin") {
    await signOut({ bestEffort: true });
    throw new Error("Access denied.");
  }
  try {
    await touchSuperAdminSession({ loginMethod, loginLocation: "super_auth" });
  } catch {
    await signOut({ bestEffort: true });
    throw new Error("Unable to establish Super Admin session controls.");
  }
  await registerPrivilegedAdminStepUp();
  setSecondaryAuth(true);
  return current;
};

export const superAdminLogin = async (
  email: string,
  password: string,
  turnstileToken: string,
) => {
  setSecondaryAuth(false);
  const result = await authClient.signIn.email(
    { email: email.trim().toLowerCase(), password },
    {
      headers: { "content-type": "application/x-www-form-urlencoded" },
      // The edge Worker moves this field to Better Auth's captcha header
      // before dispatch, keeping the browser request free of a preflight-only
      // custom header.
      body: { captchaResponse: turnstileToken },
    },
  );
  if (result.error) throw passwordSignInError(result.error, "Invalid credentials.");

  // Better Auth withholds the full session until its TOTP/backup challenge is
  // complete, so the caller routes that state to /login/two-factor.
  await refreshAuthFromSession();
  if (!getAuthState().isAuthenticated) return { email, requiresTwoFactor: true };
  const current = await requireSuperAdmin("password");
  sendLoginNotification(null, { loginLocation: "super_admin_login" });
  return { email: current.email ?? email, requiresTwoFactor: false };
};

export const superAdminPasskeyLogin = async (options: {
  sendLoginNotification?: boolean;
  loginLocation?: "super_auth" | "super_settings";
} = {}) => {
  const result = await authClient.signIn.passkey();
  if (result.error) throw new Error(result.error.message || "Passkey sign in failed.");
  await refreshAuthFromSession();
  const current = getAuthState();
  if (current.role !== "super_admin") {
    await signOut({ bestEffort: true });
    throw new Error("Access denied.");
  }
  try {
    await touchSuperAdminSession({
      loginMethod: "passkey",
      loginLocation: options.loginLocation ?? "super_auth",
    });
  } catch {
    await signOut({ bestEffort: true });
    throw new Error("Unable to establish Super Admin session controls.");
  }
  await registerPrivilegedAdminStepUp();
  setSecondaryAuth(true);
  if (options.sendLoginNotification !== false) {
    sendLoginNotification(null, { loginLocation: "super_admin_login" });
  }
};
