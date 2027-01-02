// Never forward a JWT or server credential as the public API key.
export function proxyPublishableKey(env: { SUPABASE_PUBLISHABLE_KEY?: string }): string {
  const key = env.SUPABASE_PUBLISHABLE_KEY;
  return typeof key === "string" && /^sb_publishable_[A-Za-z0-9_-]+$/.test(key) ? key : "";
}
