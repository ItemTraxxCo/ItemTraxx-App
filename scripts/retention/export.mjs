// Run on a trusted backup host, never in Actions. Only ciphertext leaves
// this process. Require exact counts at cutover or a separately approved scheduled cap.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

const types = ["client_error_reports", "email_delivery_logs", "async_jobs"];
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const prefix = "retention-recovery/v1/";

function sql(statement) {
  const {status, stdout} = spawnSync("psql", ["-XqAt", "-v", "ON_ERROR_STOP=1"], {
    env: {PATH: process.env.PATH, PGSERVICE: process.env.PGSERVICE,
      PGSERVICEFILE: process.env.PGSERVICEFILE, PGPASSFILE: process.env.PGPASSFILE,
      PGSSLMODE: "verify-full", PGTZ: "UTC", HOME: process.env.HOME},
    input: statement, maxBuffer: 32 * 1024 * 1024, encoding: "utf8",
  });
  if (status !== 0) throw new Error("Database operation failed");
  return stdout.trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
}

export function encrypt(data, recipient) {
  if (!/^[a-f0-9]{40}$/i.test(recipient)) throw new Error("Missing pinned recovery recipient");
  const {status, stdout} = spawnSync("gpg", ["--no-options", "--batch", "--no-tty",
    "--no-auto-key-locate", "--trust-model", "always", "--recipient", recipient, "--encrypt"], {
    input: data, maxBuffer: 48 * 1024 * 1024,
    env: {PATH: process.env.PATH, HOME: process.env.HOME, GNUPGHOME: process.env.GNUPGHOME},
  });
  if (status !== 0 || !stdout.length) throw new Error("Encryption failed");
  return stdout;
}

async function r2(path, body) {
  const {CF_RETENTION_ACCOUNT: account, CF_RETENTION_TOKEN: token, CF_RETENTION_BUCKET: bucket} = process.env;
  if (!token || !/^[a-f0-9]{32}$/.test(account ?? "") || !/^[a-z0-9-]{3,63}$/.test(bucket ?? "")) {
    throw new Error("Missing archive configuration");
  }
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/r2/buckets/${bucket}/${path}`, {
    method: body ? "PUT" : "GET", redirect: "error", signal: AbortSignal.timeout(30000),
    headers: {Authorization: "Bearer " + token, "Content-Type": "application/octet-stream"}, body,
  });
  if (!res.ok) throw new Error("Archive unavailable");
  return Buffer.from(await res.arrayBuffer());
}

export async function exportBatch(rows, approved, {request = r2, seal = encrypt, attest = sql} = {}) {
  const counts = types.map(kind => rows.filter(r => r.kind === kind).length);
  if (approved !== counts.join(",") || rows.length !== counts.reduce((a,b)=>a+b,0) ||
      rows.some(r => !/^[0-9a-f]{64}$/.test(r.fingerprint) || !r.document || r.document.id !== r.row_id)) {
    throw new Error("Scope mismatch");
  }
  if (!rows.length) return counts;
  const {result} = JSON.parse(await request("lifecycle"));
  if (!result.rules.some(rule => rule.enabled && rule.conditions?.prefix === prefix &&
    rule.deleteObjectsTransition?.condition?.type === "Age" &&
    rule.deleteObjectsTransition.condition.maxAge === 86400)) throw new Error("Missing recovery lifecycle");
  const sealed = seal(Buffer.from(rows.map(r=>JSON.stringify(r)).join("\n")+"\n"), process.env.RETENTION_RECIPIENT);
  const hash = digest(sealed);
  const path = "objects/" + prefix + hash + ".jsonl.gpg";
  await request(path, sealed);
  if (digest(await request(path)) !== hash) throw new Error("Archive read-back mismatch");
  const values = rows.map(r => "('" + r.fingerprint + "','" + hash + "')").join(",");
  // Only validated hashes are interpolated. Never pass report contents to SQL.
  await attest("insert into retention_internal.receipts(fingerprint,object_digest) values " + values +
    " on conflict (fingerprint) do update set object_digest=excluded.object_digest, verified_at=now();");
  return counts;
}

async function main() {
  if (!process.env.PGSERVICE) throw new Error("Missing database service");
  if (process.argv[2] === "--counts") {
    console.log(sql("select json_build_object('kind',kind,'due',count(*)) from retention_internal.due() group by kind;"));
    return;
  }
  const scheduled = process.argv[2] === "--scheduled";
  if ((!scheduled && process.argv[2] !== "--export") || !process.argv[3]) throw new Error("Explicit export required");
  const rows = sql("select row_to_json(d) from retention_internal.due() d order by kind,row_id;");
  // Keep the serialized document intact, including numeric precision.
  for (const row of rows) row.document = {id: JSON.parse(row.document).id, json: row.document};
  let approved = process.argv[3];
  // Separate post-cutover permission. A backlog above the approved cap
  // requires a fresh review rather than an automatic bulk export.
  if (scheduled) {
    if (!/^[1-9][0-9]{0,3}$/.test(approved) || rows.length > Number(approved)) throw new Error("Batch too large");
    approved = types.map(kind => rows.filter(r => r.kind === kind).length).join(",");
  }
  console.log("Verified recovery counts", await exportBatch(rows, approved));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(()=>{console.error("Retention export failed. Check scope, lifecycle, encryption and access.");process.exitCode=1;});
}
