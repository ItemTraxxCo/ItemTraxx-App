// Standalone, disposable R2 simulation. Does not use any linked CF resources.
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strict as assert } from "node:assert";
import { exportBatch } from "./export.mjs";

const home=mkdtempSync(join(tmpdir(),"itx-recovery-"));
const sim = new Miniflare(convertV4MiniflareOptions({script:"export default {fetch(){return new Response()}}",modules:true,
  compatibilityDate:"2026-04-01",r2Buckets:["RECOVERY"]}));
try {
  process.env.GNUPGHOME=home;
  const gpg=(args,input)=>execFileSync("gpg",["--batch","--no-options","--homedir",home,...args],{
    input,stdio:["pipe","pipe","ignore"],env:{HOME:home,PATH:process.env.PATH}});
  gpg(["--passphrase","","--quick-generate-key","Disposable <fixture@example.invalid>","rsa2048","encr","1d"]);
  process.env.RETENTION_RECIPIENT=gpg(["--with-colons","--list-keys"]).toString().split("\n")
    .find(line=>line.startsWith("fpr:")).split(":")[9];
  const bucket=await sim.getR2Bucket("RECOVERY");
  const row={kind:"client_error_reports",row_id:"fixture",document:{id:"fixture",json:'{"message":"synthetic-canary"}'},
    fingerprint:"b".repeat(64)};
  let verified=false;
  await exportBatch([row],"1,0,0",{
    async request(path,bytes) {
      if(path==="lifecycle")return JSON.stringify({result:{rules:[{enabled:true,conditions:{prefix:"retention-recovery/v1/"},
        deleteObjectsTransition:{condition:{type:"Age",maxAge:86400}}}]}});
      if(bytes)return bucket.put(path,bytes);
      const encrypted=Buffer.from(await (await bucket.get(path)).arrayBuffer());
      assert.ok(!encrypted.includes("synthetic-canary"));
      assert.deepEqual(JSON.parse(gpg(["--decrypt"],encrypted).toString()),row);
      return encrypted;
    },
    async attest(){verified=true;},
  });
  assert.ok(verified);
  console.log("Disposable R2 ciphertext, read-back, decryption and receipt verified.");
} catch {
  console.error("Disposable recovery validation failed");
  process.exitCode=1;
} finally {
  await sim.dispose();
  try{execFileSync("gpgconf",["--homedir",home,"--kill","gpg-agent"],{stdio:"ignore"});} catch { /* disposable agent */ }
  rmSync(home,{force:true,recursive:true});
}
