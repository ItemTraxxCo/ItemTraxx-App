import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {load} from "js-yaml";

const workflow = name=>load(readFileSync(new URL("../../.github/workflows/"+name+".yml",import.meta.url),"utf8"));
const uploads = name=>Object.values(workflow(name).jobs).flatMap(job=>job.steps??[])
  .filter(step=>step.uses?.startsWith("actions/upload-artifact@")).map(step=>step.with);

test("CI report windows preserve the SBOM exception",()=>{
  const reports=uploads("ci-validation");
  assert.equal(reports.length,6);
  for(const report of reports)assert.equal(report["retention-days"],report.name.includes("sbom")?30:90);
});
test("Strix never uploads response files, headers, scanner output or unbounded directories",()=>{
  const [upload]=uploads("strix-security");
  assert.equal(upload["retention-days"],90);
  assert.deepEqual(upload.path.trim().split("\n").map(line=>line.split("/").pop()),["strix-diagnostics.json","strix-pr-comment.md"]);
  const steps=Object.values(workflow("strix-security").jobs).flatMap(j=>j.steps??[]);
  const tmp=mkdtempSync(join(tmpdir(),"itx-strix-"));
  try{
    writeFileSync(join(tmp,"nvidia-nim-preflight.log"),"http_status=502\nresponse=private\npolls=12\ncontrol_http_status=private\n");
    execFileSync("bash",["-eu","-c",steps.find(s=>s.name==="Select safe Strix diagnostics").run],{
      env:{PATH:process.env.PATH,RUNNER_TEMP:tmp,SCAN_EXIT:"1",COMPLETE:"false"}});
    const report=JSON.parse(readFileSync(join(tmp,"strix-diagnostics.json")));
    assert.deepEqual(report,{coverage_complete:false,scan_exit:1,http_status:502,polls:12});
  }finally{rmSync(tmp,{force:true,recursive:true});}
});
test("scheduled check and independent watchdog use existing incident path",()=>{
  const check=workflow("error-retention");
  assert.equal(check.on.schedule[0].cron,"21 * * * *");
  assert.match(check.jobs["error-retention"].if,/preflight.outputs.active == 'false'/);
  assert.match(check.jobs["incidentio-notify-failure"].uses,/incidentio-workflow-alert/);
  assert.match(JSON.stringify(workflow("schedule-watchdog")),/error-retention.yml/);
});

test("the VM timer checks each hourly slot and the dispatcher stays pinned to trusted main",()=>{
  const timer=readFileSync(new URL("itemtraxx-retention-dispatch.timer",import.meta.url),"utf8");
  const service=readFileSync(new URL("itemtraxx-retention-dispatch.service",import.meta.url),"utf8");
  assert.match(timer,/^OnCalendar=\*-\*-\* \*:06,16,26,36,46,56:00 UTC$/m);
  assert.match(timer,/^Persistent=true$/m);
  assert.match(service,/^LoadCredentialEncrypted=app:/m);
  assert.match(service,/^ExecStart=\/usr\/bin\/python3 -IB \/opt\/itemtraxx\/retention\/dispatch.py --scheduled$/m);
  execFileSync("python3",["-B","-m","unittest","test_dispatch"],{
    cwd:new URL("./",import.meta.url),stdio:"pipe",
  });
});

test("pages on a regression or a failed monitor and stores only the aggregate file",()=>{
  const w=workflow("error-retention");
  const job=w.jobs["error-retention"];
  assert.equal(w.concurrency["cancel-in-progress"],false);
  assert.equal(job.permissions.actions,"read");
  assert.equal(job.outputs.page,"${{ steps.check.outputs.page }}");
  assert.match(w.jobs["incidentio-notify-failure"].if,/outputs.page == 'true'/);
  assert.match(w.jobs["incidentio-notify-failure"].if,/result == 'failure'/);
  assert.deepEqual(uploads("error-retention").map(x=>x.path),["${{ runner.temp }}/retention.json"]);
});
