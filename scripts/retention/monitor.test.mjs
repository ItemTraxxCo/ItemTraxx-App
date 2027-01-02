import {test} from "node:test";
import assert from "node:assert/strict";
import {check} from "./monitor.mjs";

const env = {POSTHOG_RETENTION_PROJECT_ID:"123", POSTHOG_RETENTION_READ_TOKEN:"fixture",SUPABASE_PROJECT_REF:"a".repeat(20), SUPABASE_ACCESS_TOKEN:"fixture",
  RETENTION_HEALTH_TOKEN:"fixture",RETENTION_BRIDGE_ORIGIN:"https://bridge.invalid"};
const normal = {exporter_recent:true,sources_present:true,scheduled:true, recent:true, partial_failure:false, cron_failure:false, reports:0, mail:0, jobs:0};
const healthy = {recoveryExpired:false,ok:true,expired:false,missing:[]};
function run(db={},archive={},events=0,now=Math.floor(Date.now()/1000)) {
  return check(env, async (url,init)=>{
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
    return Response.json({...healthy,...archive});
  });
}
test("static host is intentionally excluded",async()=>assert.deepEqual(await run({}, {missing:["vercel"]}),[]));
test("healthy",async()=>assert.deepEqual(await run(),[]));
for(const name of Object.keys(normal)){
  test("alarms on "+name, async()=>{
    const issue = typeof normal[name]==="boolean" ? !normal[name] : 1;
    assert.equal((await run({[name]:issue})).length,1);
  });
}
test("alerts on missing, old and unavailable sources without echoing data",async()=>{
  assert.deepEqual(await run({}, {missing:["sgw-private-data","vercel","supabase"],expired:true}),
    ["missing source","missing supabase","expired archive partition"]);
  assert.deepEqual(await check(env,async()=>{throw Error("private")}),
    ["database check unavailable","archive check unavailable","PostHog check unavailable"]);
});

test("checks all PostHog telemetry and rejects invalid counts",async()=>{
  assert.deepEqual(await run({}, {}, 91),["PostHog events overdue 91"]);
  assert.deepEqual(await run({}, {}, 0, 12345),["PostHog check unavailable"]);
  assert.deepEqual(await run({}, {}, null),["PostHog check unavailable"]);
});
test("flags lingering temporary recovery copies",async()=>{
  assert.deepEqual(await run({}, {recoveryExpired:true}),["expired recovery copy"]);
});
