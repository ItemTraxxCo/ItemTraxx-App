// Sentinel's challenge retry uses window.fetch directly, outside the Better
// Auth custom transport. Protect cookie-bearing retries without changing
// navigation, public asset loading or credential-free no-cors probes.
export const protectCredentialedFetch = (transport: typeof fetch): typeof fetch =>
  (input, init) => {
    const credentials = init?.credentials ?? (input instanceof Request ? input.credentials : undefined);
    return credentials === "include"
      ? transport(input, { ...init, redirect: "error" })
      : transport(input, init);
  };
