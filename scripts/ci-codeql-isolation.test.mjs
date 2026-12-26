import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import * as yaml from "js-yaml";

const workflow = (path) => yaml.load(readFileSync(new URL(path, import.meta.url), "utf8"));
const ci = workflow("../.github/workflows/ci.yml");
const ciValidation = workflow("../.github/workflows/ci-validation.yml");
const codeql = workflow("../.github/workflows/codeql.yml");
const denoLockSync = workflow("../.github/workflows/dependabot-deno-lock-sync.yml");
const failureNotification = workflow("../.github/workflows/ci-failure-notify.yml");
const killSwitchPreflight = workflow("../.github/workflows/kill-switch-preflight.yml");

const oidcPreflightPermissions = {
  contents: "read",
  "id-token": "write",
};
const directStatusPreflights = readdirSync(
  new URL("../.github/workflows/", import.meta.url),
)
  .filter((file) => file.endsWith(".yml"))
  .flatMap((file) => {
    const parsed = workflow(`../.github/workflows/${file}`);
    return Object.entries(parsed.jobs ?? {})
      .filter(([, job]) =>
        job.uses === "./.github/workflows/kill-switch-preflight.yml" &&
        job.with?.status_source === "supabase"
      )
      .map(([jobName, job]) => ({ file, jobName, job }));
  });

const usesCodeQlAction = (step) =>
  typeof step.uses === "string" && step.uses.startsWith("github/codeql-action/");

test("PR validation and Dependabot follow-up stay in pull_request cache scope", () => {
  assert.deepEqual(ci.permissions, {
    actions: "read",
    contents: "read",
    "pull-requests": "read",
  });
  for (const [jobName, job] of Object.entries(ci.jobs ?? {})) {
    if (jobName === "kill-switch-preflight") {
      assert.deepEqual(job.permissions, oidcPreflightPermissions);
    } else {
      assert.equal(job.permissions, undefined, `${jobName} must inherit CI’s read-only permissions`);
    }
  }
  assert.ok(Object.hasOwn(ci.on ?? {}, "pull_request"));
  assert.equal(ci.jobs?.validate?.uses, "./.github/workflows/ci-validation.yml");
  assert.deepEqual(Object.keys(ciValidation.on ?? {}), ["workflow_call"]);
  const validationJobs = Object.entries(ciValidation.jobs ?? {});
  assert.ok(validationJobs.length > 0, "CI Validation must define at least one job");
  assert.equal(
    validationJobs.some(([, job]) => (job.steps ?? []).some(usesCodeQlAction)),
    false,
  );
  assert.equal(ci.on?.workflow_dispatch, undefined);
  assert.equal(ci.jobs?.["require-trusted-ref"], undefined);

  // Every parallel validation job must test the requested ref, read-only.
  for (const [jobName, job] of validationJobs) {
    assert.deepEqual(job.permissions, { contents: "read" }, `${jobName} must be read-only`);
    const checkout = job.steps?.find((step) => step.name === "Checkout");
    assert.equal(checkout?.with?.ref, "${{ inputs.ref }}", `${jobName} must check out inputs.ref`);
    assert.equal(checkout?.with?.["persist-credentials"], false, `${jobName} must not persist credentials`);
  }

  assert.ok(denoLockSync.on?.pull_request);
  assert.equal(denoLockSync.on?.workflow_dispatch, undefined);
  assert.equal(denoLockSync.jobs?.sync?.permissions?.actions, "read");
  assert.match(denoLockSync.jobs?.sync?.if ?? "", /github\.triggering_actor == 'dependabot\[bot\]'/);
  assert.match(denoLockSync.jobs?.sync?.if ?? "", /github\.run_attempt == 1/);
  assert.equal(denoLockSync.jobs?.sync?.outputs?.updated_head_sha, "${{ steps.updated-head.outputs.sha }}");
  const lockSyncSteps = denoLockSync.jobs?.sync?.steps ?? [];
  const lockSyncCheckout = lockSyncSteps.find((step) => step.name === "Checkout PR branch");
  assert.equal(lockSyncCheckout?.with?.ref, "${{ github.event.pull_request.head.sha }}");
  const denoInstallSteps = lockSyncSteps.filter((step) => /^deno install /.test(step.run ?? ""));
  assert.equal(denoInstallSteps.length, 3);
  for (const step of denoInstallSteps) {
    assert.match(step.run, /--min-dep-age=P1D/);
    assert.doesNotMatch(step.run, /--min-dep-age=0(?:\s|$)/);
  }
  const lockSyncPush = lockSyncSteps.find((step) => step.name === "Push signed lockfile update");
  assert.equal(lockSyncPush?.env?.EXPECTED_HEAD_SHA, "${{ github.event.pull_request.head.sha }}");
  assert.ok(lockSyncPush?.run?.includes('git fetch --no-tags origin "refs/heads/$SYNC_BRANCH:refs/remotes/origin/$SYNC_BRANCH"'));
  assert.ok(lockSyncPush?.run?.includes('git rev-parse "refs/remotes/origin/$SYNC_BRANCH"'));
  assert.ok(lockSyncPush?.run?.includes('git rev-parse HEAD^'));
  assert.ok(lockSyncPush?.run?.includes('"$remote_head" != "$EXPECTED_HEAD_SHA"'));
  assert.equal(lockSyncPush?.env?.EXPECTED_BASE_SHA, "${{ github.event.pull_request.base.sha }}");
  assert.ok(lockSyncPush?.run?.includes('git cat-file -e "$EXPECTED_BASE_SHA^{commit}"'));
  assert.ok(lockSyncPush?.run?.includes('git show "$EXPECTED_BASE_SHA:scripts/deno-lock-sync-pre-push.sh" > "$hook_dir/pre-push"'));
  assert.ok(lockSyncPush?.run?.includes('-c "core.hooksPath=$hook_dir"'));
  assert.ok(lockSyncPush?.run?.includes('push origin "HEAD:refs/heads/$SYNC_BRANCH"'));
  assert.doesNotMatch(lockSyncPush?.run ?? "", /git push[^\n]*--force/);
  assert.doesNotMatch(lockSyncPush?.run ?? "", /--no-verify/);
  const lockSyncCommit = lockSyncSteps.find((step) => step.name === "Commit signed npm and Deno lock sync");
  assert.ok(lockSyncCommit?.run?.includes('git -c "core.hooksPath=$commit_hooks" commit -S'));
  assert.equal(denoLockSync.jobs?.validate?.uses, "./.github/workflows/ci-validation.yml");
  assert.deepEqual(denoLockSync.jobs?.validate?.needs, ["sync", "kill-switch-preflight"]);
  assert.equal(denoLockSync.jobs?.validate?.with?.ref, "${{ needs.sync.outputs.updated_head_sha }}");
  assert.equal(denoLockSync.jobs?.validate?.with?.diff_head_sha, "${{ needs.sync.outputs.updated_head_sha }}");
  assert.equal(
    denoLockSync.jobs?.sync?.steps?.some((step) => /workflow_dispatch|actions\/workflows/.test(step.run ?? "")),
    false,
  );

  assert.ok(failureNotification.on?.workflow_run?.workflows?.includes("CodeQL"));
  assert.match(failureNotification.jobs?.notify?.if ?? "", /pull_request_target/);
});

test("CodeQL analyzes PR source without a privileged pull_request_target checkout", () => {
  assert.ok(codeql.on?.pull_request);
  assert.equal(codeql.on?.pull_request_target, undefined);
  assert.deepEqual(codeql.on?.push?.branches, ["main", "preview", "staging"]);
  assert.equal(codeql.on?.schedule?.[0]?.cron, "21 9 * * 1");

  assert.deepEqual(codeql.permissions, {
    actions: "read",
    contents: "read",
    "pull-requests": "read",
  });

  const preflight = codeql.jobs?.["kill-switch-preflight"];
  assert.equal(preflight?.uses, "./.github/workflows/kill-switch-preflight.yml");
  assert.equal(preflight?.with?.status_source, "supabase");
  assert.deepEqual(preflight?.permissions, oidcPreflightPermissions);

  const analyze = codeql.jobs?.analyze;
  assert.ok(analyze?.needs?.includes("kill-switch-preflight"));
  assert.match(analyze?.if ?? "", /needs\.kill-switch-preflight\.outputs\.active == 'false'/);
  assert.deepEqual(analyze?.permissions, {
    actions: "read",
    contents: "read",
    "pull-requests": "read",
    "security-events": "write",
  });
  for (const [jobName, job] of Object.entries(codeql.jobs ?? {})) {
    if (jobName !== "analyze" && jobName !== "kill-switch-preflight") {
      assert.equal(job.permissions, undefined, `${jobName} must not override the read-only workflow permissions`);
    }
  }
  assert.equal((analyze?.steps ?? []).some((step) => Object.hasOwn(step, "run")), false);
  assert.ok(codeql.jobs?.["slack-notify-start"]?.needs?.includes("kill-switch-preflight"));
  assert.equal(codeql.jobs?.["slack-notify-start"]?.if, "${{ github.event_name != 'pull_request' }}");
  assert.match(codeql.jobs?.["slack-notify-finish"]?.if ?? "", /github\.event_name != 'pull_request'/);
  assert.match(codeql.jobs?.["slack-notify-preflight-blocked"]?.if ?? "", /github\.event_name != 'pull_request'/);
  assert.ok(codeql.jobs?.["slack-notify-finish"]?.needs?.includes("analyze"));
  assert.ok(codeql.jobs?.["slack-notify-preflight-blocked"]?.needs?.includes("kill-switch-preflight"));

  const checkout = analyze.steps.find((step) => step.uses?.startsWith("actions/checkout@"));
  assert.equal(checkout?.with?.ref, "${{ github.sha }}");
  assert.equal(checkout?.with?.["persist-credentials"], false);
  assert.equal(checkout?.with?.["allow-unsafe-pr-checkout"], undefined);

  const init = analyze.steps.find((step) => step.uses?.startsWith("github/codeql-action/init@"));
  const upload = analyze.steps.find((step) => step.uses?.startsWith("github/codeql-action/analyze@"));
  assert.equal(init?.with?.["build-mode"], "none");
  assert.match(upload?.with?.ref ?? "", /refs\/pull\/\{0\}\/merge/);
  assert.equal(upload?.with?.sha, "${{ github.sha }}");
});

test("direct status preflights use a run-scoped GitHub OIDC identity", () => {
  // The edge-only caller must be able to use the same workflow without OIDC.
  assert.equal(killSwitchPreflight.permissions, undefined);
  assert.equal(killSwitchPreflight.jobs.check.permissions, undefined);
  const management = workflow("../.github/workflows/manage-kill-switch.yml");
  assert.deepEqual(management.jobs["kill-switch-preflight"].permissions, { contents: "read" });
  const statusStep = killSwitchPreflight.jobs?.check?.steps?.find(
    (step) => step.id === "kill-switch",
  );
  assert.match(
    statusStep?.run ?? "",
    /ACTIONS_ID_TOKEN_REQUEST_URL.*audience=itemtraxx-system-status/s,
  );
  assert.match(
    statusStep?.run ?? "",
    /x-itx-github-oidc: \$WORKFLOW_OIDC_TOKEN/,
  );
  assert.ok(directStatusPreflights.length > 0);
  for (const { file, jobName, job } of directStatusPreflights) {
    assert.deepEqual(
      job.permissions,
      oidcPreflightPermissions,
      `${file}:${jobName} must grant OIDC only to the direct status preflight`,
    );
  }
});
