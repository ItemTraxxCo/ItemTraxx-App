import {test} from "node:test";
import assert from "node:assert/strict";
import {compare,observe} from "./monitor.mjs";

const env = {POSTHOG_RETENTION_PROJECT_ID:"123", POSTHOG_RETENTION_READ_TOKEN:"fixture",SUPABASE_PROJECT_REF:"a".repeat(20), SUPABASE_ACCESS_TOKEN:"fixture",
  RETENTION_HEALTH_TOKEN:"fixture",RETENTION_BRIDGE_ORIGIN:"https://bridge.invalid"};
const normal = {exporter_recent:true,sources_present:true,scheduled:true, recent:true, partial_failure:false, cron_failure:false, reports:0, mail:0, jobs:0};
const healthy = {recoveryExpired:false,ok:true,expired:false,expiredBatches:0,missing:[]};
async function sample(db={},archive={},events=0,now=Math.floor(Date.now()/1000)) {
  return observe(env, async (url,init)=>{
    assert.equal(init.redirect,"error");
    if (new URL(url).origin === "https://us.posthog.com") {
      assert.equal(new URL(url).pathname,"/api/projects/123/endpoints/itemtraxx_retention_age/run");
      assert.deepEqual(JSON.parse(init.body),{refresh:"force"});
      return Response.json({columns:["overdue","checked_at"],results:[[events,now]]});
    }
    if (String(url).endsWith("/database/query")) {
      assert.equal(JSON.parse(init.body).read_only,true);
      return Response.json([{...normal,...db}]);
    }
    const ok=!(archive.missing?.some(s=>s!=="vercel") || archive.expired || archive.recoveryExpired);
    return Response.json({...healthy,ok,...archive},{status:ok?200:503});
  });
}
async function run(...args){return compare(await sample(...args)).pages;}
test("static host is intentionally excluded",async()=>assert.deepEqual(await run({}, {missing:["vercel"]}),[]));
test("healthy",async()=>assert.deepEqual(await run(),[]));
for(const name of Object.keys(normal)){
  test("alarms on "+name, async()=>{
    const issue = typeof normal[name]==="boolean" ? !normal[name] : 1;
    assert.equal((await run({[name]:issue})).length,1);
  });
}
test("alerts on missing, old and unavailable sources without echoing data",async()=>{
  assert.deepEqual(await run({}, {missing:["sgw-private-data","vercel","supabase"],expired:true,expiredBatches:4}),
    ["missing source","missing supabase"]);
  assert.deepEqual(compare(await observe(env,async()=>{throw Error("private")})).pages,
    ["database check unavailable","archive check unavailable","PostHog check unavailable"]);
});

test("checks all PostHog telemetry and rejects invalid counts",async()=>{
  assert.deepEqual(await run({}, {}, 17704),["PostHog events overdue 17703 -> 17704"]);
  assert.deepEqual(await run({}, {}, 0, 12345),["PostHog check unavailable"]);
  assert.deepEqual(await run({}, {}, null),["PostHog check unavailable"]);
});
test("flags lingering temporary recovery copies",async()=>{
  assert.deepEqual(await run({}, {recoveryExpired:true}),["expired recovery copy"]);
});

const snapshot = (n,p=17703,missing=[])=>sample({}, {expired:n>0,expiredBatches:n,missing},p);
test("seed R2 once and lower both thresholds on decreases, including to zero",async()=>{
  let previous;
  for(const [r2,ph,n] of [[1752,17703,0],[1752,17703,0],[120,63,0],[121,63,1],
    [121,63,0],[120,64,1],[122,65,2],[0,0,0],[1,1,2],[1,1,0]]) {
    const {pages,state}=compare(await snapshot(r2,ph),previous);
    assert.equal(pages.length,n);
    previous=JSON.parse(JSON.stringify(state));
  }
});
test("new fault pages once, re-arms after recovery, other counters stay independent",async()=>{
  const missing=["itemtraxx-sgw"];
  const first=compare(await snapshot(100,17703,missing));
  assert.deepEqual(first.pages,["missing itemtraxx-sgw"]);
  const second=compare(await snapshot(100,17703,missing),first.state);
  assert.deepEqual(second.pages,[]);
  const third=compare(await snapshot(101,17703,missing),second.state);
  assert.deepEqual(third.pages,["expired archive batches 100 -> 101"]);
  const fourth=compare(await snapshot(101),third.state);
  assert.deepEqual(compare(await snapshot(101,17703,missing),fourth.state).pages,first.pages);
});
test("bad counts and outages cannot erase baselines or conceal increases",async()=>{
  const first=compare(await snapshot(10,30));
  const bad=await sample({},{expired:true,expiredBatches:null},-1);
  const outage=compare(bad,first.state);
  assert.deepEqual(outage.pages,["archive check unavailable","PostHog check unavailable"]);
  assert.deepEqual(compare(bad,outage.state).pages,[]);
  assert.equal(compare(await snapshot(11,31),outage.state).pages.length,2);
  for(const n of [-1,0,1.5,null,undefined]){
    assert.deepEqual(await run({},{expired:true,expiredBatches:n}),["archive check unavailable"]);
  }
  assert.throws(()=>compare(bad,{}));
  assert.throws(()=>compare(bad,{...first.state,bridge:{...first.state.bridge,archive:-1}}));
});
test("an unavailable first reading cannot silently raise the PostHog threshold",async()=>{
  const unavailable=compare(await observe(env,async()=>{throw Error("private")}));
  assert.deepEqual(compare(await snapshot(999,17704),unavailable.state).pages,["PostHog events overdue 17703 -> 17704"]);
});
