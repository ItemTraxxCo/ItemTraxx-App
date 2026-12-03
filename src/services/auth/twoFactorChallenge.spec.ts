import { afterEach, describe, expect, it } from "vitest";
import {
  clearPendingTwoFactorChallenge,
  hasPendingTwoFactorChallenge,
  markPendingTwoFactorChallenge,
} from "./twoFactorChallenge";

const STORAGE_KEY = "itemtraxx.auth.two-factor-challenge";

afterEach(() => {
  clearPendingTwoFactorChallenge();
});

describe("pending two-factor challenge UI state", () => {
  it("records a recent challenge and clears it when requested", () => {
    markPendingTwoFactorChallenge(1000);

    expect(hasPendingTwoFactorChallenge(1001)).toBe(true);
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBe("1000");

    clearPendingTwoFactorChallenge();
    expect(hasPendingTwoFactorChallenge(1001)).toBe(false);
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("expires a stale challenge marker", () => {
    markPendingTwoFactorChallenge(1000);

    expect(hasPendingTwoFactorChallenge(10 * 60 * 1000 + 1001)).toBe(false);
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});
