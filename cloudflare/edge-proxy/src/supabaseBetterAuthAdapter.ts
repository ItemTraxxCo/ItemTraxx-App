import { createAdapterFactory } from "better-auth/adapters";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { clampSessionRecordExpiresAt } from "./sessionLifetime.ts";

type CleanWhere = {
  field: string;
  value: string | number | boolean | string[] | number[] | Date | null;
  operator: "eq" | "ne" | "lt" | "lte" | "gt" | "gte" | "in" | "not_in" | "contains" | "starts_with" | "ends_with";
  connector: "AND" | "OR";
  mode: "sensitive" | "insensitive";
};

const fail = (operation: string, error: { code?: string; message?: string } | null) => {
  if (!error) return;
  const code = error.code ? ` (${error.code})` : "";
  throw new Error(`Better Auth ${operation} failed${code}: ${error.message ?? "Data API error"}`);
};

const quoteFilterValue = (value: unknown) => {
  if (value === null) return "null";
  if (value instanceof Date) return `"${value.toISOString()}"`;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return `"${String(value).replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
};

const normalizeFilterValue = (value: CleanWhere["value"]) => {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) {
    return (value as unknown[]).map((item) => item instanceof Date ? item.toISOString() : item);
  }
  return value;
};

const escapeLikePattern = (value: string) =>
  value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");

const orExpression = (where: CleanWhere) => {
  const field = `"${where.field.replaceAll('"', '""')}"`;
  const value = where.value;
  switch (where.operator) {
    case "eq": return value === null ? `${field}.is.null` : `${field}.${where.mode === "insensitive" ? "ilike" : "eq"}.${quoteFilterValue(where.mode === "insensitive" ? escapeLikePattern(String(value)) : value)}`;
    case "ne": return value === null ? `${field}.not.is.null` : `${field}.${where.mode === "insensitive" ? "not.ilike" : "neq"}.${quoteFilterValue(where.mode === "insensitive" ? escapeLikePattern(String(value)) : value)}`;
    case "lt": case "lte": case "gt": case "gte": return `${field}.${where.operator}.${quoteFilterValue(value)}`;
    case "in": return `${field}.in.(${(value as unknown[]).map(quoteFilterValue).join(",")})`;
    case "not_in": return `${field}.not.in.(${(value as unknown[]).map(quoteFilterValue).join(",")})`;
    case "contains": return `${field}.${where.mode === "insensitive" ? "ilike" : "like"}.${quoteFilterValue(`%${escapeLikePattern(String(value))}%`)}`;
    case "starts_with": return `${field}.${where.mode === "insensitive" ? "ilike" : "like"}.${quoteFilterValue(`${escapeLikePattern(String(value))}%`)}`;
    case "ends_with": return `${field}.${where.mode === "insensitive" ? "ilike" : "like"}.${quoteFilterValue(`%${escapeLikePattern(String(value))}`)}`;
  }
};

const applyOne = (query: any, where: CleanWhere) => {
  const { field, operator, mode } = where;
  const value = normalizeFilterValue(where.value);
  switch (operator) {
    case "eq": return value === null ? query.is(field, null) : mode === "insensitive" && typeof value === "string" ? query.ilike(field, escapeLikePattern(value)) : query.eq(field, value);
    case "ne": return value === null ? query.not(field, "is", null) : mode === "insensitive" && typeof value === "string" ? query.not(field, "ilike", escapeLikePattern(value)) : query.neq(field, value);
    case "lt": case "lte": case "gt": case "gte": return query[operator](field, value);
    case "in": return query.in(field, value as unknown[]);
    case "not_in": return query.not(field, "in", `(${(value as unknown[]).map(quoteFilterValue).join(",")})`);
    case "contains": return (mode === "insensitive" ? query.ilike(field, `%${escapeLikePattern(String(value))}%`) : query.like(field, `%${escapeLikePattern(String(value))}%`));
    case "starts_with": return (mode === "insensitive" ? query.ilike(field, `${escapeLikePattern(String(value))}%`) : query.like(field, `${escapeLikePattern(String(value))}%`));
    case "ends_with": return (mode === "insensitive" ? query.ilike(field, `%${escapeLikePattern(String(value))}`) : query.like(field, `%${escapeLikePattern(String(value))}`));
  }
};

const applyWhere = (query: any, where: CleanWhere[] | undefined) => {
  if (!where?.length) return query;
  const and = where.filter((condition) => condition.connector !== "OR");
  const or = where.filter((condition) => condition.connector === "OR");
  for (const condition of and) query = applyOne(query, condition);
  if (or.length) query = query.or(or.map(orExpression).join(","));
  return query;
};

export const resolveBetterAuthDataKey = (env: {
  SUPABASE_SECRET_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}) => {
  // Only a deployment without the new binding may use the rollback credential.
  if (env.SUPABASE_SECRET_KEY !== undefined) {
    const key = env.SUPABASE_SECRET_KEY.trim();
    if (!/^sb_secret_[A-Za-z0-9_-]+$/.test(key)) {
      throw new Error("Invalid Better Auth Data API secret configuration");
    }
    return key;
  }
  const legacy = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!legacy) throw new Error("Better Auth Data API configuration is missing");
  return legacy;
};

export const createBetterAuthDataClient = (url: string, dataKey: string) => {
  const origin = new URL(url).origin;
  return createClient(url, dataKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    db: { schema: "better_auth" },
    global: {
      headers: { "X-Client-Info": "itemtraxx-better-auth-server" },
      fetch: (input, init) => {
        const request = new Request(input, init);
        if (new URL(request.url).origin !== origin) throw new Error("Unexpected Better Auth Data API origin");
        // supabase-js also copies the API key into Authorization on PostgREST requests.
        // Only strip that synthetic bearer. Preserve JWTs and the legacy rollback path.
        if (dataKey.startsWith("sb_secret_") && request.headers.get("authorization") === `Bearer ${dataKey}`) {
          request.headers.delete("authorization");
        }
        // Workers supports manual redirects. Never follow one with server credentials.
        return fetch(request, { redirect: "manual" });
      },
    },
  });
};

export const supabaseBetterAuthAdapter = (client: SupabaseClient<any, any, any, any, any>) =>
  createAdapterFactory({
    config: {
      adapterId: "itemtraxx-supabase-data-api",
      adapterName: "ItemTraxx Supabase Data API",
      supportsNumericIds: false,
      supportsUUIDs: false,
      supportsJSON: false,
      supportsDates: true,
      supportsBooleans: true,
      supportsArrays: false,
      transaction: false,
    },
    adapter: () => ({
      create: async ({ model, data }) => {
        const payload = model === "session"
          ? clampSessionRecordExpiresAt(data as Record<string, unknown>)
          : data;
        const { data: row, error } = await client.schema("better_auth").from(model).insert(payload as any).select().single();
        fail(`create ${model}`, error);
        return (model === "session" && row ? clampSessionRecordExpiresAt(row) : row) as typeof data;
      },
      findOne: async ({ model, where }) => {
        let query = client.schema("better_auth").from(model).select("*").limit(1);
        query = applyWhere(query, where as CleanWhere[]);
        const { data, error } = await query.maybeSingle();
        fail(`findOne ${model}`, error);
        return model === "session" && data ? clampSessionRecordExpiresAt(data) : data;
      },
      findMany: async ({ model, where, limit, offset, sortBy }) => {
        let query = client.schema("better_auth").from(model).select("*");
        query = applyWhere(query, where as CleanWhere[] | undefined);
        if (sortBy) query = query.order(sortBy.field, { ascending: sortBy.direction === "asc" });
        if (typeof offset === "number" && offset > 0) {
          const effectiveLimit = typeof limit === "number" && limit > 0 ? limit : 1000;
          query = query.range(offset, offset + effectiveLimit - 1);
        } else if (typeof limit === "number") {
          query = query.limit(limit);
        }
        const { data, error } = await query;
        fail(`findMany ${model}`, error);
        const rows = data ?? [];
        return model === "session" ? rows.map((row) => clampSessionRecordExpiresAt(row)) : rows;
      },
      update: async ({ model, where, update }) => {
        let query = client.schema("better_auth").from(model).update(update as any).select().limit(1);
        query = applyWhere(query, where as CleanWhere[]);
        const { data, error } = await query.maybeSingle();
        fail(`update ${model}`, error);
        return model === "session" && data ? clampSessionRecordExpiresAt(data) : data;
      },
      updateMany: async ({ model, where, update }) => {
        let query = client.schema("better_auth").from(model).update(update as any).select("id");
        query = applyWhere(query, where as CleanWhere[]);
        const { data, error } = await query;
        fail(`updateMany ${model}`, error);
        return data?.length ?? 0;
      },
      delete: async ({ model, where }) => {
        let query = client.schema("better_auth").from(model).delete();
        query = applyWhere(query, where as CleanWhere[]);
        const { error } = await query;
        fail(`delete ${model}`, error);
      },
      deleteMany: async ({ model, where }) => {
        let query = client.schema("better_auth").from(model).delete().select("id");
        query = applyWhere(query, where as CleanWhere[]);
        const { data, error } = await query;
        fail(`deleteMany ${model}`, error);
        return data?.length ?? 0;
      },
      count: async ({ model, where }) => {
        let query = client.schema("better_auth").from(model).select("id", { count: "exact", head: true });
        query = applyWhere(query, where as CleanWhere[] | undefined);
        const { count, error } = await query;
        fail(`count ${model}`, error);
        return count ?? 0;
      },
    }),
  });
