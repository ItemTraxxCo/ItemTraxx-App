import { createClient as createSupabaseClient } from "npm:@supabase/supabase-js@2.121.0";

// Apply this at the SDK transport boundary so PostgREST, Auth, Storage and
// Functions requests all reject redirects before any headers or body are resent.
export const createClient: typeof createSupabaseClient = (url, key, options) =>
  createSupabaseClient(url, key, {
    ...options,
    global: {
      ...options?.global,
      fetch: (input, init) => fetch(input, { ...init, redirect: "error" }),
    },
  });
