type ReadEnv = (name: string) => string | undefined;

const readEnv: ReadEnv = (name) => Deno.env.get(name);

// A configured override is authoritative, even when invalid. Never silently
// switch identities or pick an arbitrary named key from a platform key map.
function resolveKey(
  getEnv: ReadEnv,
  override: string,
  keyMap: string,
  format: RegExp,
): string | undefined {
  let candidate: unknown = getEnv(override);
  if (candidate === undefined) {
    const raw = getEnv(keyMap);
    if (!raw) return undefined;
    try {
      candidate = JSON.parse(raw)?.default;
    } catch {
      return undefined;
    }
  }
  if (typeof candidate !== "string") return undefined;
  const key = candidate.trim();
  return format.test(key) ? key : undefined;
}

export function getSupabaseSecretKey(getEnv = readEnv) {
  return resolveKey(
    getEnv,
    "ITX_SECRET_KEY",
    "SUPABASE_SECRET_KEYS",
    /^sb_secret_[A-Za-z0-9_-]+$/,
  );
}

export function getSupabasePublishableKey(getEnv = readEnv) {
  return resolveKey(
    getEnv,
    "ITX_PUBLISHABLE_KEY",
    "SUPABASE_PUBLISHABLE_KEYS",
    /^sb_publishable_[A-Za-z0-9_-]+$/,
  );
}
