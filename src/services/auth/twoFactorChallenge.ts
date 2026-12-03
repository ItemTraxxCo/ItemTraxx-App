const STORAGE_KEY = "itemtraxx.auth.two-factor-challenge";
const CHALLENGE_MAX_AGE_MS = 10 * 60 * 1000;
let inMemoryChallengeAt: number | null = null;

/**
 * This marker only keeps the verification UI tied to a recent sign-in response.
 * Better Auth still validates the challenge cookie and code on every attempt.
 */
export const markPendingTwoFactorChallenge = (startedAt = Date.now()) => {
  inMemoryChallengeAt = startedAt;
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, String(startedAt));
  } catch {
    // The in-memory marker still covers same-page navigation if storage is blocked.
  }
};

export const hasPendingTwoFactorChallenge = (now = Date.now()) => {
  let startedAt = inMemoryChallengeAt;
  if (typeof window !== "undefined") {
    try {
      const stored = window.sessionStorage.getItem(STORAGE_KEY);
      if (stored !== null) startedAt = Number(stored);
    } catch {
      // Fall back to the in-memory marker when browser storage is unavailable.
    }
  }

  const age = startedAt === null ? Number.NaN : now - startedAt;
  if (!Number.isFinite(startedAt) || age < 0 || age > CHALLENGE_MAX_AGE_MS) {
    clearPendingTwoFactorChallenge();
    return false;
  }
  return true;
};

export const clearPendingTwoFactorChallenge = () => {
  inMemoryChallengeAt = null;
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage may be unavailable in privacy-restricted browser contexts.
  }
};
