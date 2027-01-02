import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Only aggregate health crosses the API. No rows, exception messages or SQL
// diagnostics are printed, even if a provider returns a verbose failure.
export const query = readFileSync(new URL("./monitor.sql", import.meta.url), "utf8");

// Mirror posthog-monitor.hogql to reject a stale or misconfigured endpoint.
// The first cleanup under this override is January 3, 2027. Allow the full
// UTC cleanup day. No earlier cleanup was owed under the new setting.
export function posthogCutoff(seconds) {
  const date = new Date(seconds * 1000);
  if (seconds < Date.UTC(2027, 0, 4) / 1000) return 0;
  const monthsBack = date.getUTCDate() <= 3 ? 4 : 3;
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - monthsBack, 1) / 1000;
}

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
  if (data?.error || data?.columns?.join(",") !== "past_cleanup,cutoff_utc,checked_at" ||
      data?.results?.length !== 1 || data.results[0]?.length !== 3) throw Error();
  const [count, cutoff, checked] = data.results[0];
  if (!Number.isSafeInteger(checked) || Math.abs(Date.now()/1000 - checked) > 180) throw Error();
  if (cutoff !== posthogCutoff(checked) || (cutoff === 0 && count !== 0)) throw Error();
  if (!Number.isSafeInteger(count) || count < 0) throw Error();
  return count;
}

export async function observe(env, request = fetch) {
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
      }
      if (row.sources_present !== true) issues.push("missing database source");
      if (row.exporter_recent !== true) issues.push("recovery exporter missing");
      if (row.scheduled !== true || row.recent !== true) issues.push("cleanup missing");
      if (row.partial_failure !== false || row.cron_failure !== false) issues.push("cleanup failed");
      return {issues, reports:row.reports, mail:row.mail, jobs:row.jobs};
    }),
    request(new URL("/retention-health",bridge), {
      redirect:"error",signal:AbortSignal.timeout(45000),headers:{Authorization:"Bearer "+env.RETENTION_HEALTH_TOKEN},
    }).then(async r => {
      const row = await r.json();
      if (typeof row.recoveryExpired !== "boolean" || !Array.isArray(row.missing) || typeof row.expired !== "boolean") throw Error();
      const issues = row.missing.filter(s => s !== "vercel").map(s => ["supabase","itemtraxx-edge-proxy","itemtraxx-sgw"].includes(s)
        ? "missing "+s : "missing source");
      if (row.recoveryExpired) issues.push("expired recovery copy");
      if (!Number.isSafeInteger(row.expiredBatches) || row.expiredBatches < 0 ||
          row.expired !== (row.expiredBatches > 0)) throw Error();
      if (typeof row.lifecycleLate !== "boolean" || (row.lifecycleLate && !row.expired)) throw Error();
      if (row.lifecycleLate) issues.push("archive lifecycle delayed");
      const healthy = !issues.length;
      if (r.status !== (healthy ? 200 : 503) || row.ok !== healthy) throw Error();
      return {issues, archive:row.expiredBatches};
    }),
    telemetryAge(env,request),
  ]);
  return {
    db:db.status === "fulfilled" ? db.value : null,
    bridge:archive.status === "fulfilled" ? archive.value : null,
    telemetry:telemetry.status === "fulfilled" ? {issues:[], pastCleanup:telemetry.value} : null,
  };
}

const sources = {
  db: {label:"database", counters:["reports","mail","jobs"]},
  bridge: {label:"archive", counters:["archive"]},
  telemetry: {label:"PostHog", counters:["pastCleanup"]},
};
const labels = {archive:"expired archive batches",pastCleanup:"PostHog events past monthly cleanup",
  reports:"reports overdue", mail:"mail overdue", jobs:"jobs overdue"};
const flags = new Set(["missing database source","recovery exporter missing","cleanup missing",
  "cleanup failed","missing supabase","missing itemtraxx-edge-proxy","missing itemtraxx-sgw",
  "missing source","expired recovery copy","archive lifecycle delayed"]);
export const initial = {
  db:{reports:0, mail:0, jobs:0, issues:[]},
  bridge:{archive:null, issues:[]},
  telemetry:{pastCleanup:0, issues:[]},
};

// Keep the last valid reading across outages. An unavailable check is its own
// incident and must never masquerade as zero or clear an existing fault.
export function compare(current, previous=initial) {
  const state = {}, pages = [], summary = [];
  for (const [key,{label,counters}] of Object.entries(sources)) {
    let last = previous[key];
    const next = current[key];
    // A v1 count of events older than 90 days says nothing about missed
    // cleanups. Preserve outage history and start this distinct alarm clear.
    if (key === "telemetry" && last && !("pastCleanup" in last) &&
        Number.isSafeInteger(last.posthog) && last.posthog >= 0) {
      last = {pastCleanup:0, issues:last.issues, unavailable:last.unavailable};
    }
    if (!last || !Array.isArray(last.issues) || last.issues.some(x=>!flags.has(x)) ||
        (previous !== initial && typeof last.unavailable !== "boolean")) throw Error();
    for (const field of counters) {
      if (field === "archive" && last[field] === null && (previous === initial || last.unavailable)) continue;
      if (!Number.isSafeInteger(last[field]) || last[field]<0) throw Error();
    }
    if (!next) {
      const message=label+" check unavailable";
      if (!last.unavailable) pages.push(message);
      summary.push(message);
      state[key]={...last,unavailable:true};
      continue;
    }
    state[key]={...next,unavailable:false};
    for (const field of counters) {
      const before=last[field], value=next[field];
      if (!Number.isSafeInteger(value) || value<0) throw Error();
      const message=labels[field]+" "+(before === null ? "initial " : before+" -> ")+value;
      summary.push(message);
      // Event-age counts move continuously. Only the independently measured
      // upload-age breach should page for the regular archive.
      if (key === "db" && value > before) pages.push(message);
      if (field === "pastCleanup" && before === 0 && value > 0) pages.push(message);
    }
    for (const issue of new Set(next.issues)) {
      if (!flags.has(issue)) throw Error();
      summary.push(issue);
      if (!last.issues.includes(issue)) pages.push(issue);
    }
  }
  return {state,pages,summary};
}

async function main() {
  const dir=process.env.RUNNER_TEMP;
  if (!dir || !process.env.GITHUB_OUTPUT) throw Error();
  const previous = process.env.RETENTION_BOOTSTRAP === "true" ? initial :
    JSON.parse(readFileSync(dir+"/prior/retention.json","utf8"));
  const {state,pages,summary}=compare(await observe(process.env),previous);
  console.log(summary.join(", "));
  console.log(pages.length ? "New findings: "+pages.join(", ") : "No new retention findings");
  writeFileSync(dir+"/retention.json",JSON.stringify(state),{mode:0o600});
  appendFileSync(process.env.GITHUB_OUTPUT,"page="+Boolean(pages.length)+"\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(()=>{console.error("Retention monitor configuration or state failed");process.exitCode=1;});
}
