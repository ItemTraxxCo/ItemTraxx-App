// Only the binding name is changing. Never accept a JWT or a server credential.
export function proxyPublishableKey(env: {
  SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_ANON_KEY?: string;
}): string {
  const key = env.SUPABASE_PUBLISHABLE_KEY ?? env.SUPABASE_ANON_KEY;
  return typeof key === "string" && /^sb_publishable_[A-Za-z0-9_-]+$/.test(key) ? key : "";
}
