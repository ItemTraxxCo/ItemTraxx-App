import {test} from "node:test";
import assert from "node:assert/strict";
import {compare,observe,posthogCutoff} from "./monitor.mjs";

const env = {POSTHOG_RETENTION_PROJECT_ID:"123", POSTHOG_RETENTION_READ_TOKEN:"fixture",SUPABASE_PROJECT_REF:"a".repeat(20), SUPABASE_ACCESS_TOKEN:"fixture",
  RETENTION_HEALTH_TOKEN:"fixture",RETENTION_BRIDGE_ORIGIN:"https://bridge.invalid"};
const normal = {exporter_recent:true,sources_present:true,scheduled:true, recent:true, partial_failure:false, cron_failure:false, reports:0, mail:0, jobs:0};
const healthy = {lifecycleLate:false,recoveryExpired:false,ok:true,expired:false,expiredBatches:0,missing:[]};
async function sample(db={},archive={},events=0,now=Math.floor(Date.now()/1000),cutoff=posthogCutoff(now)) {
  return observe(env, async (url,init)=>{
    assert.equal(init.redirect,"error");
    if (new URL(url).origin === "https://us.posthog.com") {
      assert.equal(new URL(url).pathname,"/api/projects/123/endpoints/itemtraxx_retention_age/run");
      assert.deepEqual(JSON.parse(init.body),{refresh:"force"});
      return Response.json({columns:["past_cleanup","cutoff_utc","checked_at"],results:[[events,cutoff,now]]});
    }
    if (String(url).endsWith("/database/query")) {
      assert.equal(JSON.parse(init.body).read_only,true);
      return Response.json([{...normal,...db}]);
    }
    const ok=!(archive.missing?.some(s=>s!=="vercel") || archive.lifecycleLate || archive.recoveryExpired);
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
  assert.deepEqual(await run({}, {}, 0, undefined, -1),["PostHog check unavailable"]);
  assert.deepEqual(await run({}, {}, 0, 12345),["PostHog check unavailable"]);
  assert.deepEqual(await run({}, {}, null),["PostHog check unavailable"]);
});
test("flags lingering temporary recovery copies",async()=>{
  assert.deepEqual(await run({}, {recoveryExpired:true}),["expired recovery copy"]);
});

const snapshot = (n,p=0,missing=[])=>sample({}, {expired:n>0,expiredBatches:n,missing},p);
const seconds = iso => Date.parse(iso + "Z") / 1000;

test("first pass, full cleanup day, month boundaries, year rollover and leap year",()=>{
  for (const [now, before] of [
    ["2027-01-03T23:59:59",null], ["2027-01-04T00:00:00","2026-10-01"],
    ["2027-02-03T23:59:59","2026-10-01"], ["2027-02-04T00:00:00","2026-11-01"],
    ["2028-02-29T09:00:00","2027-11-01"], ["2028-05-04T00:00:00","2028-02-01"],
    ["2028-06-04T00:00:00","2028-03-01"],
  ]) assert.equal(posthogCutoff(seconds(now)),before ? seconds(before+"T00:00:00") : 0);
});

test("17,704 old events do not page before cleanup, but one survivor does",async t=>{
  const records = Array(16366).fill(seconds("2026-09-30T23:59:59"))
    .concat(Array(1338).fill(seconds("2026-10-01T00:00:00")));
  let now = seconds("2027-01-02T09:00:00");
  t.mock.method(Date,"now",()=>now*1000);
  assert.equal(records.filter(time=>time<now-2160*3600).length,17704);
  const previous = compare(await snapshot(10)).state;
  previous.telemetry={posthog:17703,issues:[],unavailable:false};
  const count = () => records.filter(time=>time<posthogCutoff(now)).length;
  const pending=compare(await snapshot(11,count()),previous);
  assert.deepEqual(pending.pages,[]);
  assert.deepEqual(await run({}, {}, 1),["PostHog check unavailable"]);
  now=seconds("2027-01-04T00:00:00");
  assert.equal(count(),16366);
  const legacy={...previous,telemetry:{...previous.telemetry,posthog:17704}};
  assert.equal(compare(await snapshot(12,1),legacy).pages.length,1);
  const missed=compare(await snapshot(12,1),pending.state);
  assert.deepEqual(missed.pages,["PostHog events past monthly cleanup 0 -> 1"]);
  assert.deepEqual(compare(await snapshot(13,count()),missed.state).pages,[]);
  const clear=compare(await snapshot(14),missed.state);
  assert.equal(compare(await snapshot(15,1),clear.state).pages.length,1);
});

test("a quiet PostHog reading cannot mask database or R2 expiry",async()=>{
  const state=compare(await snapshot(1795)).state;
  state.telemetry={posthog:17704,issues:[],unavailable:false};
  const result=compare(await sample({reports:1,mail:2,jobs:3},
    {expired:true,expiredBatches:1796,lifecycleLate:true}),state);
  assert.deepEqual(result.pages,["reports overdue 0 -> 1","mail overdue 0 -> 2",
    "jobs overdue 0 -> 3","archive lifecycle delayed"]);
});

test("new fault pages once, re-arms after recovery, other counters stay independent",async()=>{
  const missing=["itemtraxx-sgw"];
  const first=compare(await snapshot(100,0,missing));
  assert.deepEqual(first.pages,["missing itemtraxx-sgw"]);
  const second=compare(await snapshot(100,0,missing),first.state);
  assert.deepEqual(second.pages,[]);
  const third=compare(await snapshot(101,0,missing),second.state);
  assert.deepEqual(third.pages,[]);
  const fourth=compare(await snapshot(101),third.state);
  assert.deepEqual(compare(await snapshot(101,0,missing),fourth.state).pages,first.pages);
});
test("bad counts and outages cannot erase baselines or conceal increases",async t=>{
  t.mock.method(Date,"now",()=>Date.UTC(2027,1,4));
  const first=compare(await snapshot(10,30));
  const bad=await sample({},{expired:true,expiredBatches:null},-1);
  const outage=compare(bad,first.state);
  assert.deepEqual(outage.pages,["archive check unavailable","PostHog check unavailable"]);
  assert.deepEqual(compare(bad,outage.state).pages,[]);
  assert.equal(outage.state.telemetry.pastCleanup,30);
  assert.deepEqual(compare(await snapshot(11,31),outage.state).pages,[]);
  for(const n of [-1,0,1.5,null,undefined]){
    assert.deepEqual(await run({},{expired:true,expiredBatches:n}),["archive check unavailable"]);
  }
  assert.throws(()=>compare(bad,{}));
  assert.throws(()=>compare(bad,{...first.state,bridge:{...first.state.bridge,archive:-1}}));
});
test("an unavailable first reading cannot silently raise the PostHog threshold",async t=>{
  t.mock.method(Date,"now",()=>Date.UTC(2027,1,4));
  const unavailable=compare(await observe(env,async()=>{throw Error("private")}));
  assert.deepEqual(compare(await snapshot(999,1),unavailable.state).pages,["PostHog events past monthly cleanup 0 -> 1"]);
});

test("one page per upload-age breach, independently of raw R2 volume",async()=>{
  let state;
  for (const [count,late,page] of [[1770,false,false],[5000,false,false],[300,true,true],
    [500,true,false],[0,false,false],[1,true,true]]) {
    const next=await sample({},{expired:count>0,expiredBatches:count,lifecycleLate:late});
    const result=compare(next,state);
    assert.deepEqual(result.pages,page ? ["archive lifecycle delayed"] : []);
    assert.equal(result.state.bridge.archive,count);
    state=result.state;
  }
  assert.deepEqual(await run({}, {lifecycleLate:null}),["archive check unavailable"]);
  assert.deepEqual(await run({}, {lifecycleLate:true,expired:false}),["archive check unavailable"]);
});
