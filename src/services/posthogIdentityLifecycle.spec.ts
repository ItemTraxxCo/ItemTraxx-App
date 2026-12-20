import { beforeEach, describe, expect, it, vi } from "vitest";

const loadLifecycle = async () => {
  vi.resetModules();
  return import("./posthogIdentityLifecycle");
};

describe("posthogIdentityLifecycle hold", () => {
  let lifecycle: Awaited<ReturnType<typeof loadLifecycle>>;
  const listener = vi.fn();

  beforeEach(async () => {
    listener.mockClear();
    lifecycle = await loadLifecycle();
    lifecycle.subscribePostHogIdentity(listener);
    listener.mockClear();
  });

  it("publishes pending and suppresses provisional resets while held", () => {
    lifecycle.holdPostHogIdentity();
    lifecycle.resetPostHogIdentity();

    expect(listener.mock.calls).toEqual([[{ type: "pending" }]]);
  });

  it("an identify during the hold ends it and later releases are no-ops", () => {
    lifecycle.holdPostHogIdentity();
    lifecycle.setPostHogIdentity("user-1", "tenant_admin");
    lifecycle.releasePostHogIdentityHold();

    expect(listener.mock.calls).toEqual([
      [{ type: "pending" }],
      [{ type: "identify", distinctId: "user-1", role: "tenant_admin" }],
    ]);
  });

  it("release with no identity resolves to signed out", () => {
    lifecycle.holdPostHogIdentity();
    lifecycle.resetPostHogIdentity();
    lifecycle.releasePostHogIdentityHold();

    expect(listener.mock.calls).toEqual([[{ type: "pending" }], [{ type: "reset" }]]);
  });

  it("resets publish normally once the hold is released", () => {
    lifecycle.holdPostHogIdentity();
    lifecycle.setPostHogIdentity("user-1");
    lifecycle.resetPostHogIdentity();

    expect(listener).toHaveBeenLastCalledWith({ type: "reset" });
  });

  it("release without a hold publishes nothing", () => {
    lifecycle.releasePostHogIdentityHold();
    expect(listener).not.toHaveBeenCalled();
  });
});
