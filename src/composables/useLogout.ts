import { useRouter } from "vue-router";

import { showAppToast } from "../store/appToast";

export const useLogout = (onFailure?: (message: string) => void) => {
  const router = useRouter();

  // Returns whether the user confirmed the sign-out prompt, so callers that
  // close their own UI (e.g. a dropdown) only do so when the user actually acted.
  const logout = async (): Promise<boolean> => {
    if (!window.confirm("Are you sure you want to log out?")) return false;
    const { getPostSignOutUrl, signOut } = await import("../services/authService");
    const nextUrl = getPostSignOutUrl();
    const result = await signOut();
    if (!result.ok) {
      const message = "Unable to complete logout. Please try again.";
      if (onFailure) onFailure(message);
      else showAppToast("Sign out failed", message);
      return true;
    }
    if (nextUrl.startsWith("http")) window.location.assign(nextUrl);
    else await router.push(nextUrl);
    return true;
  };

  return { logout };
};
