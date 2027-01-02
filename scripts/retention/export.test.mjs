import test from "node:test";
import assert from "node:assert/strict";
import { exportBatch } from "./export.mjs";
const rows = [{kind:"async_jobs",row_id:"1",fingerprint:"a".repeat(64),document:{id:"1",json:"fixture"}}];
const lifecycle = JSON.stringify({result:{rules:[{enabled:true,conditions:{prefix:"retention-recovery/v1/"},
  deleteObjectsTransition:{condition:{type:"Age",maxAge:86400}}}]}});
for (const scenario of ["ok","wrong counts","no expiry","put failed","read corrupt","encryption failed"]) {
  test("recovery export: "+scenario, async()=>{
    const writes = new Map();
    let confirmed = false;
    const run = () => exportBatch(rows,scenario==="wrong counts"?"0,0,0":"0,0,1",{
      seal:()=>{if(scenario==="encryption failed")throw Error(); return Buffer.from("ciphertext");},
      async request(path,body){
        if(path==="lifecycle")return scenario==="no expiry"?"{}":lifecycle;
        assert.match(path,/^objects\/retention-recovery\/v1\/[a-f0-9]{64}\.jsonl\.gpg$/);
        if(body){
          if(scenario==="put failed")throw Error();
          assert.equal(body.toString(),"ciphertext");
          writes.set(path,body);
        }else return scenario==="read corrupt"?Buffer.from("wrong"):writes.get(path);
      },
      attest(statement){assert.ok(!statement.includes("fixture")); confirmed=true;},
    });
    if(scenario==="ok")await run();else await assert.rejects(run);
    assert.equal(confirmed,scenario==="ok");
  });
}
