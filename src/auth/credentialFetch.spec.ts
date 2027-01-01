import { describe, expect, it, vi } from "vitest";
import { protectCredentialedFetch } from "./credentialFetch";

describe("auth plugin transport", () => {
  it("blocks redirects on SDK retries with cookies in either form of fetch", async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(new Response());
    const guarded = protectCredentialedFetch(send);
    const url = "https://edge.example.test/api/auth/sign-in/email";
    await guarded(url, { credentials: "include", method: "POST", body: "fixture", redirect: "follow" });
    await guarded(new Request(url, { credentials: "include", redirect: "follow" }));
    expect(send.mock.calls.map(([, init]) => init?.redirect)).toEqual(["error", "error"]);
    expect(send.mock.calls[0]?.[1]?.body).toBe("fixture");
  });

  it("leaves anonymous no-cors availability probes intact", async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(new Response());
    const init = { mode: "no-cors", credentials: "omit" } as const;
    await protectCredentialedFetch(send)("/status", init);
    expect(send).toHaveBeenCalledWith("/status", init);
  });
});
