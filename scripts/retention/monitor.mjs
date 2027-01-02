import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Only aggregate health crosses the API. No rows, exception messages or SQL
// diagnostics are printed, even if a provider returns a verbose failure.
export const query = readFileSync(new URL("./monitor.sql", import.meta.url), "utf8");

async function telemetryAge(env, request) {
  const id = env.POSTHOG_RETENTION_PROJECT_ID;
  const token = env.POSTHOG_RETENTION_READ_TOKEN;
  if (!/^[0-9]+$/.test(id ?? "") || !token) throw Error();
  const response = await request("https://us.posthog.com/api/projects/"+id+"/endpoints/itemtraxx_retention_age/run", {
    method:"POST",redirect:"error",signal:AbortSignal.timeout(30000),
    headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},
    body:JSON.stringify({refresh:"force"}),
  });
  if (!response.ok) throw Error();
  const data = await response.json();
  if (data?.error || data?.columns?.join(",") !== "overdue,checked_at" ||
      data?.results?.length !== 1 || data.results[0]?.length !== 2) throw Error();
  const [count, checked] = data.results[0];
  if (!Number.isSafeInteger(checked) || Math.abs(Date.now()/1000 - checked) > 180) throw Error();
  if (!Number.isSafeInteger(count) || count < 0) throw Error();
  return count ? ["PostHog events overdue "+count] : [];
}

export async function check(env, request = fetch) {
  const ref = env.SUPABASE_PROJECT_REF;
  const token = env.SUPABASE_ACCESS_TOKEN;
  const bridge = new URL(env.RETENTION_BRIDGE_ORIGIN);
  if (!/^[a-z0-9]{20}$/.test(ref ?? "") || !token || !env.RETENTION_HEALTH_TOKEN ||
      bridge.protocol !== "https:" || bridge.username || bridge.password || bridge.href !== bridge.origin + "/") {
    throw Error("Invalid monitoring configuration");
  }
  const [db, archive, telemetry] = await Promise.allSettled([
    request(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
      method:"POST", redirect:"error", signal:AbortSignal.timeout(30000),
      headers:{Authorization:"Bearer "+token, "Content-Type":"application/json"},
      body:JSON.stringify({query,read_only:true}),
    }).then(async r => {
      if (!r.ok) throw Error();
      const [row] = await r.json();
      const issues = [];
      for (const name of ["reports","mail","jobs"]) {
        if (!Number.isSafeInteger(row[name]) || row[name] < 0) throw Error();
        if (row[name]) issues.push(name + " overdue " + row[name]);
      }
      if (row.sources_present !== true) issues.push("missing database source");
      if (row.exporter_recent !== true) issues.push("recovery exporter missing");
      if (row.scheduled !== true || row.recent !== true) issues.push("cleanup missing");
      if (row.partial_failure !== false || row.cron_failure !== false) issues.push("cleanup failed");
      return issues;
    }),
    request(new URL("/retention-health",bridge), {
      redirect:"error",signal:AbortSignal.timeout(15000),headers:{Authorization:"Bearer "+env.RETENTION_HEALTH_TOKEN},
    }).then(async r => {
      const row = await r.json();
      if (typeof row.recoveryExpired !== "boolean" || !Array.isArray(row.missing) || typeof row.expired !== "boolean") throw Error();
      const issues = row.missing.filter(s => s !== "vercel").map(s => ["supabase","itemtraxx-edge-proxy","itemtraxx-sgw"].includes(s)
        ? "missing "+s : "missing source");
      if (row.recoveryExpired) issues.push("expired recovery copy");
      if (row.expired) issues.push("expired archive partition");
      if (!issues.length && (!r.ok || row.ok !== true)) throw Error();
      return issues;
    }),
    telemetryAge(env,request),
  ]);
  return [...(db.status==="fulfilled" ? db.value : ["database check unavailable"]),
    ...(archive.status==="fulfilled" ? archive.value : ["archive check unavailable"]),
    ...(telemetry.status==="fulfilled" ? telemetry.value : ["PostHog check unavailable"])];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  check(process.env).then(issues=>{
    if (issues.length) {console.error(issues.join(", "));process.exitCode=1;}
    else console.log("Error retention and delivery checks passed");
  }).catch(()=>{console.error("Retention monitor configuration failed");process.exitCode=1;});
}
