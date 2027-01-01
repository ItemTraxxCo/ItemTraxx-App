// Workers exposes redirect responses in manual mode. Reject them here so a
// proxy cannot relay Location to the browser. Preserve 304 cache responses.
export function withoutRedirects(transport: typeof fetch): typeof fetch {
  return async (input, init) => {
    const response = await transport(input, { ...init, redirect: "manual" });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      throw new Error("Unexpected upstream redirect");
    }
    return response;
  };
}

// Some Better Auth plugins (including Turnstile) call fetch directly. Install
// once, before those plugins load. Never change global state per request.
export const credentialFetch = withoutRedirects(globalThis.fetch.bind(globalThis));
